-- ----------------------------------------------------------------
-- Trove – scheduled catalog refresh (#34)
-- Run in: Dashboard → SQL Editor → New query → Run  (after 046)
-- ----------------------------------------------------------------

-- Until now the daily refresh was a GitHub Action (refresh-products.yml)
-- that called catalog-intake once per brand, by offset. In practice:
--   * GitHub started the "06:00 UTC" schedule 5 to 18 hours late.
--   * The whole catalog ran inside one 4-hour job, and nothing recorded
--     how far it got. A cancelled or killed job meant starting over.
--   * Past the last brand, every call came back 400 rather than with an
--     empty list, so each run spent another hour on ~770 empty calls.
--
-- This moves the schedule into the database:
--   * catalog_refresh_runs: one row per run (started, finished, totals).
--   * catalog_refresh_brands: one row per brand per run, snapshotted when
--     the run starts. Its status (pending → running → done / failed /
--     timed_out / skipped) is how a run resumes: a worker claims the next
--     pending brand, so nothing depends on a client remembering an offset.
--   * pg_cron starts a run daily at 06:00 UTC, and every minute calls
--     catalog-intake's refresh_next (through pg_net) while the open run
--     still has brands left. Each call refreshes one brand, which keeps it
--     well inside the Edge Function's time and CPU limits.
--   * A claim that never finishes (the function was killed) is retried
--     after 10 minutes, once. A second miss marks the brand timed_out so
--     one slow store can't hold up the run.
--
-- Only the service role can call these functions; catalog-intake uses it.

create table if not exists public.catalog_refresh_runs (
  id            bigint generated always as identity primary key,
  started_at    timestamptz not null default now(),
  finished_at   timestamptz,
  status        text not null default 'running'
                check (status in ('running', 'done', 'incomplete')),
  trigger       text not null default 'schedule',
  brands_total  int not null default 0
);
-- At most one open run.
create unique index if not exists catalog_refresh_runs_one_open
  on public.catalog_refresh_runs ((true)) where status = 'running';

create table if not exists public.catalog_refresh_brands (
  run_id       bigint not null references public.catalog_refresh_runs (id) on delete cascade,
  brand_id     uuid not null references public.brands (id) on delete cascade,
  domain       text not null,
  status       text not null default 'pending'
               check (status in ('pending', 'running', 'done', 'failed', 'timed_out', 'skipped')),
  attempts     int not null default 0,
  claimed_at   timestamptz,
  finished_at  timestamptz,
  found        int,
  written      int,
  removed      int,
  error        text,
  primary key (run_id, brand_id)
);
create index if not exists catalog_refresh_brands_open
  on public.catalog_refresh_brands (run_id, status) where status in ('pending', 'running');

-- Service role and the dashboard only.
alter table public.catalog_refresh_runs   enable row level security;
alter table public.catalog_refresh_brands enable row level security;
revoke all on public.catalog_refresh_runs, public.catalog_refresh_brands from anon, authenticated;

-- A run at a glance, newest first.
create or replace view public.catalog_refresh_summary with (security_invoker = true) as
select
  r.id, r.started_at, r.finished_at, r.status, r.trigger, r.brands_total,
  count(*) filter (where b.status = 'done')      as done,
  count(*) filter (where b.status = 'failed')    as failed,
  count(*) filter (where b.status = 'timed_out') as timed_out,
  count(*) filter (where b.status = 'skipped')   as skipped,
  count(*) filter (where b.status in ('pending', 'running')) as remaining,
  coalesce(sum(b.written), 0) as products_written,
  coalesce(sum(b.removed), 0) as products_removed,
  r.finished_at - r.started_at as duration
from public.catalog_refresh_runs r
left join public.catalog_refresh_brands b on b.run_id = r.id
group by r.id
order by r.id desc;
revoke all on public.catalog_refresh_summary from anon, authenticated;

-- Starts a run over every approved brand. A run still open from before is
-- closed as 'incomplete' first (it had a whole day). Also drops per-brand
-- rows older than 90 days; the run rows themselves are kept.
create or replace function public.catalog_refresh_start(p_trigger text default 'schedule')
returns bigint
language plpgsql security definer set search_path = public as $$
declare v_run bigint;
begin
  update catalog_refresh_runs set status = 'incomplete', finished_at = now()
  where status = 'running';

  insert into catalog_refresh_runs (trigger) values (coalesce(p_trigger, 'schedule'))
  returning id into v_run;

  insert into catalog_refresh_brands (run_id, brand_id, domain)
  select v_run, id, domain from brands where status = 'approved';

  update catalog_refresh_runs
  set brands_total = (select count(*) from catalog_refresh_brands where run_id = v_run)
  where id = v_run;

  delete from catalog_refresh_brands b
  using catalog_refresh_runs r
  where b.run_id = r.id and r.started_at < now() - interval '90 days';

  return v_run;
end $$;

-- Closes the open run once no brand is left pending or running.
create or replace function public.catalog_refresh_close_if_done(p_run bigint)
returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from catalog_refresh_brands
             where run_id = p_run and status in ('pending', 'running')) then
    return false;
  end if;
  update catalog_refresh_runs set status = 'done', finished_at = now()
  where id = p_run and status = 'running';
  return true;
end $$;

-- Hands the next brand of the open run to a worker, or nothing when the
-- run is finished (or there is no open run).
--   * Pending brands go first, stalest last_scrape_at first.
--   * A brand claimed more than p_lease ago whose worker never reported
--     back is claimed again, up to p_max_attempts in all; after that it
--     is marked timed_out.
--   * A brand that is no longer approved is marked skipped.
-- SKIP LOCKED lets several workers claim at once without taking the same
-- brand.
create or replace function public.catalog_refresh_claim(
  p_lease interval default '10 minutes',
  p_max_attempts int default 2
)
returns table (run_id bigint, brand_id uuid, domain text, attempt int)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  v_run bigint;
  v_row record;
begin
  select id into v_run from catalog_refresh_runs where status = 'running';
  if v_run is null then return; end if;

  update catalog_refresh_brands c
  set status = 'timed_out', finished_at = now(),
      error = 'no result after ' || c.attempts || ' attempt(s)'
  where c.run_id = v_run and c.status = 'running'
    and c.claimed_at < now() - p_lease and c.attempts >= p_max_attempts;

  loop
    select c.brand_id, c.domain, c.attempts, b.status as brand_status
    into v_row
    from catalog_refresh_brands c
    left join brands b on b.id = c.brand_id
    where c.run_id = v_run
      and (c.status = 'pending' or (c.status = 'running' and c.claimed_at < now() - p_lease))
    order by (c.status = 'pending') desc, b.last_scrape_at asc nulls first, c.domain
    limit 1
    for update of c skip locked;

    if not found then
      perform catalog_refresh_close_if_done(v_run);
      return;
    end if;

    if v_row.brand_status is distinct from 'approved' then
      update catalog_refresh_brands c
      set status = 'skipped', finished_at = now(), error = 'brand no longer approved'
      where c.run_id = v_run and c.brand_id = v_row.brand_id;
      continue;
    end if;

    update catalog_refresh_brands c
    set status = 'running', attempts = c.attempts + 1, claimed_at = now()
    where c.run_id = v_run and c.brand_id = v_row.brand_id;

    run_id := v_run; brand_id := v_row.brand_id; domain := v_row.domain; attempt := v_row.attempts + 1;
    return next;
    return;
  end loop;
end $$;

-- A worker's result for one brand. p_status is 'done' or 'failed'.
-- A late result for a brand already marked timed_out still counts; one
-- for a brand that already has a result is ignored, so the first stands.
create or replace function public.catalog_refresh_finish(
  p_run bigint, p_brand uuid, p_status text,
  p_found int default null, p_written int default null, p_removed int default null,
  p_error text default null
)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_status not in ('done', 'failed') then
    raise exception 'catalog_refresh_finish: status must be done or failed, got %', p_status;
  end if;
  update catalog_refresh_brands
  set status = p_status, finished_at = now(), found = p_found, written = p_written,
      removed = p_removed, error = left(p_error, 1000)
  where run_id = p_run and brand_id = p_brand and status in ('running', 'timed_out');
  perform catalog_refresh_close_if_done(p_run);
end $$;

-- Called by pg_cron every minute. While the open run has brands left,
-- fires up to p_workers calls to catalog-intake's refresh_next, keeping
-- at most p_max_running brands in flight. Returns how many it fired.
-- Does nothing (and costs nothing) between runs.
create or replace function public.catalog_refresh_kick(
  p_url text, p_key text, p_workers int default 2, p_max_running int default 4
)
returns int
language plpgsql security definer set search_path = public as $$
declare
  v_run bigint;
  v_claimable int;
  v_running int;
  v_fire int;
begin
  select id into v_run from catalog_refresh_runs where status = 'running';
  if v_run is null then return 0; end if;

  select count(*) filter (where status = 'pending' or (status = 'running' and claimed_at < now() - interval '10 minutes')),
         count(*) filter (where status = 'running' and claimed_at >= now() - interval '10 minutes')
  into v_claimable, v_running
  from catalog_refresh_brands where run_id = v_run;

  if v_claimable = 0 then
    -- Nothing to hand out. Close the run if the last brand reported in.
    perform catalog_refresh_close_if_done(v_run);
    return 0;
  end if;

  v_fire := least(p_workers, v_claimable, greatest(p_max_running - v_running, 0));
  for i in 1..v_fire loop
    perform net.http_post(
      url := p_url,
      body := jsonb_build_object('action', 'refresh_next'),
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'apikey', p_key,
        'Authorization', 'Bearer ' || p_key),
      timeout_milliseconds := 30000
    );
  end loop;
  return v_fire;
end $$;

revoke all on function public.catalog_refresh_start(text)                    from public, anon, authenticated;
revoke all on function public.catalog_refresh_close_if_done(bigint)          from public, anon, authenticated;
revoke all on function public.catalog_refresh_claim(interval, int)           from public, anon, authenticated;
revoke all on function public.catalog_refresh_finish(bigint, uuid, text, int, int, int, text) from public, anon, authenticated;
revoke all on function public.catalog_refresh_kick(text, text, int, int)     from public, anon, authenticated;
grant execute on function public.catalog_refresh_start(text)                 to service_role;
grant execute on function public.catalog_refresh_claim(interval, int)        to service_role;
grant execute on function public.catalog_refresh_finish(bigint, uuid, text, int, int, int, text) to service_role;

-- The schedule. pg_cron and pg_net come with Supabase; a plain Postgres
-- (supabase/tests/run.sh) doesn't have them, so this part is skipped there.
-- The URL and anon key are the public ones the app and the GitHub
-- workflows already use; catalog-intake does its work with its own
-- service-role key.
do $$
begin
  if not exists (select 1 from pg_available_extensions where name = 'pg_cron')
     or not exists (select 1 from pg_available_extensions where name = 'pg_net') then
    raise notice 'pg_cron/pg_net not available: schedule not created';
    return;
  end if;

  create extension if not exists pg_cron;
  create extension if not exists pg_net;

  perform cron.schedule('catalog-refresh-start', '0 6 * * *',
    $cmd$select public.catalog_refresh_start('schedule')$cmd$);

  perform cron.schedule('catalog-refresh-kick', '* * * * *',
    $cmd$select public.catalog_refresh_kick(
      'https://xxyserlkigllpmtxzlsa.supabase.co/functions/v1/catalog-intake',
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inh4eXNlcmxraWdsbHBtdHh6bHNhIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODE2MjQ2NzEsImV4cCI6MjA5NzIwMDY3MX0.69xsoMopJi39sCbHmQZC3I-AeZiP-aKg9KQns4CS6uk'
    )$cmd$);
end $$;
