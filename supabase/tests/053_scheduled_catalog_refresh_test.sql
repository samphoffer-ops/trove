-- Behavior tests for 053_scheduled_catalog_refresh. Run with supabase/tests/run.sh.
\set ON_ERROR_STOP 1
-- One transaction, rolled back at the end, so other tests' data is untouched.
begin;

do $$ begin create schema tb; exception when duplicate_schema then null; end $$;
create or replace function tb.ok(name text, cond boolean) returns void language plpgsql as $$
begin
  raise notice '% %', case when cond then 'PASS' else 'FAIL' end, name;
end $$;

-- pg_net stand-in: records each call instead of sending it.
create schema if not exists net;
create table if not exists net.calls (url text, body jsonb, headers jsonb);
create or replace function net.http_post(url text, body jsonb, headers jsonb, timeout_milliseconds int)
returns bigint language sql as $$
  insert into net.calls values (url, body, headers) returning 1::bigint
$$;

-- Earlier tests' brands aren't part of this.
update public.brands set status = 'rejected' where status = 'approved';
insert into public.brands (name, domain, status, last_scrape_at) values
  ('Refresh A', 'a.refresh.test', 'approved', now() - interval '3 days'),
  ('Refresh B', 'b.refresh.test', 'approved', null),
  ('Refresh C', 'c.refresh.test', 'approved', now() - interval '1 day'),
  ('Refresh D', 'd.refresh.test', 'pending_review', null);

do $$
declare
  v_run bigint; v_run2 bigint; c record; c2 record; n int; s record;
begin
  perform tb.ok('kick does nothing with no open run',
    public.catalog_refresh_kick('https://fn.test', 'key') = 0 and (select count(*) from net.calls) = 0);
  select * into c from public.catalog_refresh_claim();
  perform tb.ok('claim returns nothing with no open run', c.brand_id is null);

  v_run := public.catalog_refresh_start('schedule');
  perform tb.ok('run snapshots the 3 approved brands',
    (select brands_total from public.catalog_refresh_runs where id = v_run) = 3);

  n := public.catalog_refresh_kick('https://fn.test', 'key', 2, 4);
  perform tb.ok('kick fires 2 workers (' || n || ')', n = 2 and (select count(*) from net.calls) = 2);
  perform tb.ok('kick posts refresh_next with the key',
    (select bool_and(body->>'action' = 'refresh_next' and headers->>'Authorization' = 'Bearer key') from net.calls));

  -- Stalest first: B (never scraped), then A, then C.
  select * into c from public.catalog_refresh_claim();
  perform tb.ok('first claim is the never-scraped brand', c.domain = 'b.refresh.test' and c.attempt = 1 and c.run_id = v_run);
  select * into c2 from public.catalog_refresh_claim();
  perform tb.ok('second claim is the next stalest', c2.domain = 'a.refresh.test');

  perform tb.ok('kick respects max running (2 in flight, max 2)',
    public.catalog_refresh_kick('https://fn.test', 'key', 2, 2) = 0);

  perform public.catalog_refresh_finish(v_run, c.brand_id, 'done', 10, 2, 1, null);
  perform public.catalog_refresh_finish(v_run, c.brand_id, 'failed', null, null, null, 'late');
  perform tb.ok('first result stands',
    (select status = 'done' and written = 2 from public.catalog_refresh_brands where run_id = v_run and brand_id = c.brand_id));

  -- A brand rejected mid-run is skipped, and the run isn't done while A is out.
  update public.brands set status = 'rejected' where domain = 'c.refresh.test';
  select * into c from public.catalog_refresh_claim();
  perform tb.ok('rejected brand is skipped, nothing else to claim', c.brand_id is null and
    (select status from public.catalog_refresh_brands where run_id = v_run and domain = 'c.refresh.test') = 'skipped');
  perform tb.ok('run still open while A is running',
    (select status from public.catalog_refresh_runs where id = v_run) = 'running');

  -- A's worker died: after the lease, A is claimed again (attempt 2).
  update public.catalog_refresh_brands set claimed_at = now() - interval '11 minutes'
  where run_id = v_run and brand_id = c2.brand_id;
  perform tb.ok('kick sees the stale claim', public.catalog_refresh_kick('https://fn.test', 'key', 2, 4) = 1);
  select * into c from public.catalog_refresh_claim();
  perform tb.ok('stale claim is retried as attempt 2', c.brand_id = c2.brand_id and c.attempt = 2);

  -- Died again: the next claim marks it timed_out and closes the run.
  update public.catalog_refresh_brands set claimed_at = now() - interval '11 minutes'
  where run_id = v_run and brand_id = c2.brand_id;
  select * into c from public.catalog_refresh_claim();
  perform tb.ok('second miss is timed_out', c.brand_id is null and
    (select status from public.catalog_refresh_brands where run_id = v_run and brand_id = c2.brand_id) = 'timed_out');
  perform tb.ok('run closes as done',
    (select status = 'done' and finished_at is not null from public.catalog_refresh_runs where id = v_run));

  select * into s from public.catalog_refresh_summary where id = v_run;
  perform tb.ok('summary counts', s.done = 1 and s.timed_out = 1 and s.skipped = 1 and s.remaining = 0 and s.products_written = 2);

  -- A late result for a timed-out brand still counts.
  perform public.catalog_refresh_finish(v_run, c2.brand_id, 'done', 5, 0, 0, null);
  perform tb.ok('late result replaces timed_out',
    (select status from public.catalog_refresh_brands where run_id = v_run and brand_id = c2.brand_id) = 'done');

  -- A new run closes an open one as incomplete.
  v_run := public.catalog_refresh_start('manual');
  v_run2 := public.catalog_refresh_start('schedule');
  perform tb.ok('an open run is closed as incomplete by the next start',
    (select status from public.catalog_refresh_runs where id = v_run) = 'incomplete'
    and (select count(*) from public.catalog_refresh_runs where status = 'running') = 1);

  begin
    insert into public.catalog_refresh_runs (status) values ('running');
    perform tb.ok('only one open run allowed', false);
  exception when unique_violation then
    perform tb.ok('only one open run allowed', true);
  end;
end $$;

-- Locked down to the service role.
do $$
begin
  perform tb.ok('anon cannot claim', not has_function_privilege('anon', 'public.catalog_refresh_claim(interval, int)', 'execute'));
  perform tb.ok('authenticated cannot start', not has_function_privilege('authenticated', 'public.catalog_refresh_start(text)', 'execute'));
  perform tb.ok('anon cannot kick', not has_function_privilege('anon', 'public.catalog_refresh_kick(text, text, int, int)', 'execute'));
  perform tb.ok('anon cannot read runs', not has_table_privilege('anon', 'public.catalog_refresh_runs', 'select'));
  perform tb.ok('service_role can claim', has_function_privilege('service_role', 'public.catalog_refresh_claim(interval, int)', 'execute'));
end $$;

rollback;
