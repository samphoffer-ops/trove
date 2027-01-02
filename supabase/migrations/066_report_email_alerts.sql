-- ----------------------------------------------------------------
-- Trove – email Sam when a DM report comes in (#192)
-- Run in: Dashboard → SQL Editor → New query → Run
-- Query name: "066 report email alerts (#192)". Safe to re-run.
-- Needs 048_dm_report_block.sql first. Deploy report-alert and set its
-- RESEND_API_KEY secret before running this (docs/moderation.md).
-- ----------------------------------------------------------------

-- App Review guideline 1.2 expects reports to be acted on within 24 hours.
-- This sends an email for each new report so Sam doesn't have to check the
-- dashboard to find out one arrived.
--
--   1. An after-insert trigger on reports pokes the report-alert edge
--      function through pg_net. pg_net only queues the request, and it is
--      sent after the insert commits, so the email can never fail or slow
--      down the report itself. Any error in the trigger is swallowed too.
--   2. report-alert claims unsent reports with report_alert_claim(),
--      emails each one, and reports back with report_alert_finish().
--   3. A pg_cron job pokes every minute while a report is still unsent,
--      to retry anything a poke missed (the function was down, the email
--      API failed, the key isn't set yet).
--
-- The pokes use the public anon key, like push_outbox_kick() (058): the
-- function only emails reports that are really in the table and not yet
-- sent, so anyone poking it can't send anything or send twice.

do $$
begin
  if to_regclass('public.reports') is null then
    raise exception 'Run 048_dm_report_block.sql before 066_report_email_alerts.sql';
  end if;
end;
$$;

-- ----------------------------------------------------------------
-- Alert state on each report
-- ----------------------------------------------------------------

-- Reports filed before this migration were already seen in the dashboard:
-- they're marked as sent so they aren't all emailed at once. Only on the
-- first run, when the columns are new.
do $$
begin
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'reports' and column_name = 'alert_sent_at') then
    return;
  end if;
  alter table public.reports
    add column alert_sent_at    timestamptz,
    add column alert_claimed_at timestamptz,
    add column alert_attempts   int not null default 0,
    add column alert_error      text;
  update public.reports set alert_sent_at = created_at, alert_error = 'before 066: not emailed';
end;
$$;

create index if not exists reports_alert_pending_idx
  on public.reports (created_at) where alert_sent_at is null;

-- ----------------------------------------------------------------
-- Poke, claim, finish
-- ----------------------------------------------------------------

-- Pokes report-alert. Does nothing where pg_net isn't installed
-- (supabase/tests/run.sh).
create or replace function public.report_alert_kick()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_net') then
    return;
  end if;
  execute $sql$
    select net.http_post(
      url := 'https://xxyserlkigllpmtxzlsa.supabase.co/functions/v1/report-alert',
      body := '{"action":"drain"}'::jsonb,
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'apikey', 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inh4eXNlcmxraWdsbHBtdHh6bHNhIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODE2MjQ2NzEsImV4cCI6MjA5NzIwMDY3MX0.69xsoMopJi39sCbHmQZC3I-AeZiP-aKg9KQns4CS6uk',
        'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inh4eXNlcmxraWdsbHBtdHh6bHNhIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODE2MjQ2NzEsImV4cCI6MjA5NzIwMDY3MX0.69xsoMopJi39sCbHmQZC3I-AeZiP-aKg9KQns4CS6uk'),
      timeout_milliseconds := 30000
    )
  $sql$;
end;
$$;

-- Hand out up to p_limit reports not yet emailed (report-alert only), with
-- what the email needs. A report claimed more than 2 minutes ago without a
-- finish is handed out again. After 30 tries (about half an hour of
-- retries) it stops, and alert_error says why; the report is still in
-- moderation_queue.
create or replace function public.report_alert_claim(p_limit int default 20)
returns table (
  id                   uuid,
  created_at           timestamptz,
  reason               text,
  details              text,
  reported_user_id     uuid,
  reported_username    text,
  reporter_username    text,
  share_id             uuid,
  message_id           uuid,
  content              jsonb,
  open_reports_on_user bigint,
  attempts             int
)
language plpgsql
security definer
set search_path = public
as $$
begin
  return query
    with claimed as (
      update public.reports r
         set alert_claimed_at = now(), alert_attempts = r.alert_attempts + 1
       where r.id in (
         select x.id from public.reports x
          where x.alert_sent_at is null
            and x.alert_attempts < 30
            and (x.alert_claimed_at is null or x.alert_claimed_at < now() - interval '2 minutes')
          order by x.created_at
          limit greatest(p_limit, 0)
          for update skip locked)
      returning r.*
    )
    select c.id, c.created_at, c.reason, c.details,
           c.reported_user_id, c.reported_username, c.reporter_username,
           c.share_id, c.message_id, c.content,
           (select count(*) from public.reports o
             where o.reported_user_id = c.reported_user_id and o.status = 'open'),
           c.alert_attempts
      from claimed c
     order by c.created_at;
end;
$$;

-- Report on claimed reports: emailed (p_error null) or failed (handed out
-- again after 2 minutes, until the 30th try).
create or replace function public.report_alert_finish(p_ids uuid[], p_error text default null)
returns void
language sql
security definer
set search_path = public
as $$
  update public.reports
     set alert_sent_at = case when p_error is null then now() end,
         alert_error   = left(p_error, 500)
   where id = any(p_ids) and alert_sent_at is null;
$$;

revoke execute on function public.report_alert_kick()                  from public, anon, authenticated;
revoke execute on function public.report_alert_claim(int)              from public, anon, authenticated;
revoke execute on function public.report_alert_finish(uuid[], text)    from public, anon, authenticated;
grant  execute on function public.report_alert_claim(int)              to service_role;
grant  execute on function public.report_alert_finish(uuid[], text)    to service_role;

-- ----------------------------------------------------------------
-- Trigger
-- ----------------------------------------------------------------

create or replace function public.report_alert_on_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.report_alert_kick();
  return null;
exception when others then
  -- An alert problem must never stop the report. The cron job retries.
  raise warning 'report_alert_on_insert: %', sqlerrm;
  return null;
end;
$$;

revoke execute on function public.report_alert_on_insert() from public, anon, authenticated;

drop trigger if exists report_alert_on_insert on public.reports;
create trigger report_alert_on_insert
  after insert on public.reports
  for each row execute function public.report_alert_on_insert();

-- ----------------------------------------------------------------
-- Retry every minute. Skipped without pg_cron (supabase/tests/run.sh).
-- ----------------------------------------------------------------

do $$
begin
  if not exists (select 1 from pg_available_extensions where name = 'pg_cron')
     or not exists (select 1 from pg_available_extensions where name = 'pg_net') then
    raise notice 'pg_cron/pg_net not available: report-alert-retry not scheduled';
    return;
  end if;

  create extension if not exists pg_cron;
  create extension if not exists pg_net;

  -- Only pokes when a report is waiting, so an idle minute costs nothing.
  perform cron.schedule('report-alert-retry', '* * * * *',
    $cmd$select public.report_alert_kick()
         where exists (select 1 from public.reports
                        where alert_sent_at is null and alert_attempts < 30
                          and (alert_claimed_at is null or alert_claimed_at < now() - interval '2 minutes'))$cmd$);
end $$;
