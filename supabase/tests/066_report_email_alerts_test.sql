-- Behavior tests for 066_report_email_alerts. Run with supabase/tests/run.sh.
\set ON_ERROR_STOP 1

create schema r66;
grant usage on schema r66 to anon, authenticated, service_role;
create function r66.as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', coalesce(json_build_object('sub', uid)::text, ''), true);
  perform set_config('role', case when uid is null then 'anon' else 'authenticated' end, true);
end $$;
create function r66.as_service() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
  perform set_config('role', 'service_role', true);
end $$;
create function r66.as_admin() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
end $$;
create function r66.ok(name text, cond boolean) returns void language plpgsql as $$
begin
  raise notice '% %', case when coalesce(cond, false) then 'PASS' else 'FAIL' end, name;
end $$;
create function r66.fails(name text, stmt text) returns void language plpgsql as $$
begin
  execute stmt;
  raise notice 'FAIL % (no error)', name;
exception when others then
  raise notice 'PASS % (%)', name, sqlerrm;
end $$;
create function r66.u(c text) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-0000000066' || c)::uuid
$$;
grant execute on all functions in schema r66 to anon, authenticated, service_role;

-- Fixtures: Ada reports Ben twice (a message, then the account).
insert into auth.users (id, email) values (r66.u('a1'), 'ada@r66.test'), (r66.u('b2'), 'ben@r66.test');
insert into public.profiles (id, username) values (r66.u('a1'), 'ada66'), (r66.u('b2'), 'ben66')
on conflict (id) do update set username = excluded.username;

-- Reports from other tests (or from before 066) aren't part of these checks.
update public.reports set alert_sent_at = coalesce(alert_sent_at, now());

do $$ begin
  perform r66.as_admin();
  insert into shares (id, sender_id, recipient_id, message)
  values (r66.u('51'), r66.u('b2'), r66.u('a1'), 'rude message');
end $$;

-- ---------------------------------------------------------------- filing
do $$
declare rid uuid;
begin
  perform r66.as_user(r66.u('a1'));
  rid := report_user(r66.u('b2'), 'harassment', 'not ok', r66.u('51'), null);
  perform r66.as_admin();
  perform r66.ok('insert: a new report is waiting for its email',
    (select alert_sent_at is null and alert_attempts = 0 from reports where id = rid));
end $$;

-- The email must never fail the report: break the kick and file another.
create or replace function public.report_alert_kick() returns void language plpgsql
security definer set search_path = public as $$
begin
  raise exception 'pg_net is down';
end $$;

do $$
declare rid uuid;
begin
  perform r66.as_user(r66.u('a1'));
  rid := report_user(r66.u('b2'), 'spam');
  perform r66.as_admin();
  perform r66.ok('insert: a failing kick still files the report', rid is not null and exists (select 1 from reports where id = rid));
end $$;

-- Put the real (no pg_net: does nothing) kick back.
create or replace function public.report_alert_kick() returns void language plpgsql
security definer set search_path = public as $$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_net') then return; end if;
end $$;

-- ---------------------------------------------------------------- access
do $$ begin
  perform r66.as_user(r66.u('a1'));
  perform r66.fails('access: users cannot claim', 'select * from report_alert_claim(10)');
  perform r66.fails('access: users cannot finish', format('select report_alert_finish(array[%L]::uuid[])', r66.u('00')));
  perform r66.fails('access: users cannot kick', 'select report_alert_kick()');
  perform r66.as_user(null);
  perform r66.fails('access: anon cannot claim', 'select * from report_alert_claim(10)');
end $$;

-- ---------------------------------------------------------------- claim / finish
do $$
declare
  r record;
  ids uuid[];
  n int;
begin
  perform r66.as_service();
  select array_agg(id order by created_at) into ids from report_alert_claim(10);
  perform r66.ok('claim: hands out both waiting reports', cardinality(ids) = 2);

  select * into r from report_alert_claim(10) limit 1;
  perform r66.ok('claim: a claimed report is not handed out again right away', r.id is null);

  perform r66.as_admin();
  select * into r from reports where id = ids[1];
  perform r66.ok('claim: counts the attempt', r.alert_attempts = 1 and r.alert_claimed_at is not null);

  -- What the email needs comes back from the claim.
  update reports set alert_claimed_at = now() - interval '3 minutes' where id = ids[1];
  perform r66.as_service();
  select * into r from report_alert_claim(10);
  perform r66.ok('claim: a stale claim is handed out again', r.id = ids[1] and r.attempts = 2);
  perform r66.ok('claim: carries reason, usernames and the snapshot',
    r.reason = 'harassment' and r.details = 'not ok'
    and r.reported_username = 'ben66' and r.reporter_username = 'ada66'
    and r.content->>'body' = 'rude message' and r.share_id = r66.u('51'));
  perform r66.ok('claim: counts open reports on the user', r.open_reports_on_user = 2);

  perform report_alert_finish(array[ids[1]], 'Resend 500');
  perform r66.as_admin();
  perform r66.ok('finish: a failure is kept for retry',
    (select alert_sent_at is null and alert_error = 'Resend 500' from reports where id = ids[1]));

  perform r66.as_service();
  perform report_alert_finish(ids, null);
  perform r66.as_admin();
  perform r66.ok('finish: sent reports are marked',
    (select count(*) from reports where id = any(ids) and alert_sent_at is not null and alert_error is null) = 2);

  update reports set alert_claimed_at = now() - interval '1 hour' where id = any(ids);
  perform r66.as_service();
  select count(*) into n from report_alert_claim(10);
  perform r66.ok('claim: sent reports are never handed out again', n = 0);

  -- Gives up after 30 tries.
  perform r66.as_admin();
  update reports set alert_sent_at = null, alert_attempts = 30, alert_claimed_at = null where id = ids[1];
  perform r66.as_service();
  select count(*) into n from report_alert_claim(10);
  perform r66.ok('claim: stops after 30 tries', n = 0);
end $$;

-- ---------------------------------------------------------------- re-run
\ir ../migrations/066_report_email_alerts.sql
do $$ begin
  perform r66.as_admin();
  perform r66.ok('re-run: leaves a waiting report waiting',
    (select alert_sent_at is null from reports where reporter_id = r66.u('a1') and alert_attempts = 30));
end $$;
