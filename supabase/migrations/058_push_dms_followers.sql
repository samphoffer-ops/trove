-- ----------------------------------------------------------------
-- Trove – push for new DMs and new followers (#103)
-- Run in: Dashboard → SQL Editor → New query → Run
-- Query name: "058 push dms followers (#103)". Safe to re-run.
-- Needs 052_push_tokens.sql, 035_dm_threads.sql, 048_dm_report_block.sql
-- and 056_follows.sql first. Deploy send-push (with its drain action)
-- before running this.
-- ----------------------------------------------------------------

-- How a push gets out:
--
--   1. A trigger on shares (today's DMs), messages (the 035 thread tables
--      the app is moving to, #93) or follows adds a row to push_outbox,
--      unless the two people have a block between them.
--   2. The same trigger pokes send-push through pg_net (after the insert
--      commits) to drain the outbox. A pg_cron job drains every minute
--      as well, to retry anything a poke missed.
--   3. send-push claims rows with push_outbox_claim(), sends each through
--      push_recipients() (052: devices of that user with the type on),
--      and reports back with push_outbox_finish().
--
-- The pokes use the public anon key, like the catalog cron jobs: draining
-- only sends what the database itself queued, so it's safe for anyone to
-- trigger. Price drops (#104) use the same outbox.

do $$
begin
  if to_regclass('public.push_tokens') is null
     or to_regclass('public.messages') is null
     or to_regprocedure('public.is_blocked_between(uuid, uuid)') is null
     or to_regprocedure('public.no_block_with(uuid)') is null then
    raise exception 'Run 035, 048, 052 and 056 before 058_push_dms_followers.sql';
  end if;
end;
$$;

-- ----------------------------------------------------------------
-- Outbox
-- ----------------------------------------------------------------

create table if not exists public.push_outbox (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references auth.users(id) on delete cascade,
  -- Who caused it (the sender or follower). Null for system pushes such as
  -- price drops.
  actor_id    uuid references auth.users(id) on delete cascade,
  type        text not null check (type in ('messages', 'followers', 'price_drops')),
  title       text not null,
  body        text not null,
  url         text check (url like '/%'),
  data        jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now(),
  claimed_at  timestamptz,
  attempts    int not null default 0,
  sent_at     timestamptz,
  error       text
);

create index if not exists push_outbox_pending_idx on public.push_outbox (id) where sent_at is null;
create index if not exists push_outbox_recent_idx  on public.push_outbox (user_id, type, actor_id, created_at desc);

alter table public.push_outbox enable row level security;
revoke all on public.push_outbox from anon, authenticated;

-- Pokes send-push to drain. Does nothing where pg_net isn't installed
-- (supabase/tests/run.sh), so the triggers work on a plain Postgres too.
create or replace function public.push_outbox_kick()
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
      url := 'https://xxyserlkigllpmtxzlsa.supabase.co/functions/v1/send-push',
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

-- Queue one push. Skips pushes to yourself and across a block (either
-- direction). p_kick = false lets a caller queue many and poke once.
create or replace function public.push_enqueue(
  p_user_id  uuid,
  p_actor_id uuid,
  p_type     text,
  p_title    text,
  p_body     text,
  p_url      text default null,
  p_data     jsonb default '{}'::jsonb,
  p_kick     boolean default true
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_user_id is null or p_user_id = p_actor_id then
    return false;
  end if;
  if p_actor_id is not null and public.is_blocked_between(p_user_id, p_actor_id) then
    return false;
  end if;

  insert into public.push_outbox (user_id, actor_id, type, title, body, url, data)
  values (p_user_id, p_actor_id, p_type, left(p_title, 120), left(p_body, 180), p_url, coalesce(p_data, '{}'::jsonb));

  if p_kick then
    perform public.push_outbox_kick();
  end if;
  return true;
end;
$$;

-- Hand out up to p_limit unsent rows (send-push only). A row claimed more
-- than 2 minutes ago without a report is handed out again, up to 3 tries.
-- Rows whose people have blocked each other since are dropped here, so
-- nothing is sent from a blocked user even if it was queued just before.
create or replace function public.push_outbox_claim(p_limit int default 50)
returns setof public.push_outbox
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.push_outbox
     set sent_at = now(), error = 'skipped: blocked'
   where sent_at is null
     and actor_id is not null
     and public.is_blocked_between(user_id, actor_id);

  -- Housekeeping: keep two weeks of history.
  delete from public.push_outbox where created_at < now() - interval '14 days';

  return query
    update public.push_outbox o
       set claimed_at = now(), attempts = o.attempts + 1
     where o.id in (
       select id from public.push_outbox
        where sent_at is null
          and attempts < 3
          and (claimed_at is null or claimed_at < now() - interval '2 minutes')
        order by id
        limit p_limit
        for update skip locked)
    returning o.*;
end;
$$;

-- Report on claimed rows: sent (p_error null) or failed (kept for retry
-- until the third attempt).
create or replace function public.push_outbox_finish(p_ids bigint[], p_error text default null)
returns void
language sql
security definer
set search_path = public
as $$
  update public.push_outbox
     set sent_at = case when p_error is null then now() end,
         error   = p_error
   where id = any(p_ids);
$$;

revoke execute on function public.push_outbox_kick()                                          from public, anon, authenticated;
revoke execute on function public.push_enqueue(uuid, uuid, text, text, text, text, jsonb, boolean) from public, anon, authenticated;
revoke execute on function public.push_outbox_claim(int)                                      from public, anon, authenticated;
revoke execute on function public.push_outbox_finish(bigint[], text)                          from public, anon, authenticated;
grant  execute on function public.push_enqueue(uuid, uuid, text, text, text, text, jsonb, boolean) to service_role;
grant  execute on function public.push_outbox_claim(int)                                      to service_role;
grant  execute on function public.push_outbox_finish(bigint[], text)                          to service_role;

-- ----------------------------------------------------------------
-- What triggers a push
-- ----------------------------------------------------------------

create or replace function public.push_display_name(p_user_id uuid)
returns text
language sql
security definer
set search_path = public
stable
as $$
  select coalesce(nullif(btrim(display_name), ''), username, 'Someone')
  from public.profiles where id = p_user_id;
$$;
revoke execute on function public.push_display_name(uuid) from public, anon, authenticated;

-- The text of a DM: its note, or the piece it shares.
create or replace function public.push_dm_body(p_body text, p_product jsonb)
returns text
language sql
immutable
as $$
  select coalesce(
    nullif(btrim(p_body), ''),
    'Sent you ' || coalesce(nullif(btrim(p_product->>'name'), ''), 'a piece'));
$$;

-- DMs as the app sends them today (shares).
create or replace function public.push_on_share()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.push_enqueue(
    new.recipient_id, new.sender_id, 'messages',
    coalesce(public.push_display_name(new.sender_id), 'Someone'),
    public.push_dm_body(new.message, new.product_data),
    '/inbox/' || new.sender_id,
    jsonb_build_object('sender_id', new.sender_id, 'share_id', new.id));
  return null;
exception when others then
  -- A push problem must never stop the message itself.
  raise warning 'push_on_share: %', sqlerrm;
  return null;
end;
$$;

drop trigger if exists push_on_share on public.shares;
create trigger push_on_share
  after insert on public.shares
  for each row execute function public.push_on_share();

-- DMs in the 035 thread tables (#93), to everyone else in the thread.
create or replace function public.push_on_message()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text := coalesce(public.push_display_name(new.sender_id), 'Someone');
  v_body text := public.push_dm_body(new.body, new.product_data);
  r record;
begin
  for r in
    select user_id from public.thread_participants
     where thread_id = new.thread_id and user_id <> new.sender_id
  loop
    perform public.push_enqueue(
      r.user_id, new.sender_id, 'messages', v_name, v_body,
      '/inbox/' || new.sender_id,
      jsonb_build_object('sender_id', new.sender_id, 'thread_id', new.thread_id, 'message_id', new.id));
  end loop;
  return null;
exception when others then
  raise warning 'push_on_message: %', sqlerrm;
  return null;
end;
$$;

drop trigger if exists push_on_message on public.messages;
create trigger push_on_message
  after insert on public.messages
  for each row execute function public.push_on_message();

-- New followers. Following, unfollowing and following again sends one
-- push a day, not one per tap.
create or replace function public.push_on_follow()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (
    select 1 from public.push_outbox
     where user_id = new.following_id and actor_id = new.follower_id
       and type = 'followers' and created_at > now() - interval '24 hours'
  ) then
    return null;
  end if;

  perform public.push_enqueue(
    new.following_id, new.follower_id, 'followers',
    coalesce(public.push_display_name(new.follower_id), 'Someone'),
    'Started following you',
    '/user/' || new.follower_id,
    jsonb_build_object('follower_id', new.follower_id));
  return null;
exception when others then
  raise warning 'push_on_follow: %', sqlerrm;
  return null;
end;
$$;

drop trigger if exists push_on_follow on public.follows;
create trigger push_on_follow
  after insert on public.follows
  for each row execute function public.push_on_follow();

revoke execute on function public.push_on_share()   from public, anon, authenticated;
revoke execute on function public.push_on_message() from public, anon, authenticated;
revoke execute on function public.push_on_follow()  from public, anon, authenticated;

-- ----------------------------------------------------------------
-- Retry every minute. Skipped without pg_cron (supabase/tests/run.sh).
-- ----------------------------------------------------------------

do $$
begin
  if not exists (select 1 from pg_available_extensions where name = 'pg_cron')
     or not exists (select 1 from pg_available_extensions where name = 'pg_net') then
    raise notice 'pg_cron/pg_net not available: push-outbox-drain not scheduled';
    return;
  end if;

  create extension if not exists pg_cron;
  create extension if not exists pg_net;

  -- Only pokes when something is waiting, so an idle minute costs nothing.
  perform cron.schedule('push-outbox-drain', '* * * * *',
    $cmd$select public.push_outbox_kick()
         where exists (select 1 from public.push_outbox
                        where sent_at is null and attempts < 3
                          and (claimed_at is null or claimed_at < now() - interval '2 minutes'))$cmd$);
end $$;
