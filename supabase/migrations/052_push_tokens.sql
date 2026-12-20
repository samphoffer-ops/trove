-- ----------------------------------------------------------------
-- Trove – push notification infrastructure (#102)
-- Run in: Dashboard → SQL Editor → New query → Run
-- Query name: "052 push tokens (#102)". Safe to re-run.
-- ----------------------------------------------------------------

-- Three pieces:
--
--   * push_tokens: one row per device. The token is the key, not the user,
--     because a phone that signs out and back in as someone else must stop
--     getting the first person's notifications. The app writes only through
--     register_push_token() / unregister_push_token().
--   * notification_preferences: the per-type switches in Settings →
--     Notifications. No row means everything is on.
--   * push_recipients(): what the send-push Edge Function asks before it
--     sends: the tokens of the given users who have that type switched on.
--     Service role only.
--
-- Types: 'messages' (DMs, #103), 'followers' (#103), 'price_drops' (#104).
-- A new type needs a column here, a case in push_recipients() and a row in
-- Settings → Notifications.

-- ----------------------------------------------------------------
-- Device tokens
-- ----------------------------------------------------------------

create table if not exists public.push_tokens (
  token        text primary key,
  user_id      uuid not null references auth.users(id) on delete cascade,
  platform     text not null check (platform in ('ios', 'android')),
  created_at   timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

create index if not exists push_tokens_user_id_idx on public.push_tokens (user_id);

alter table public.push_tokens enable row level security;

drop policy if exists "push_tokens: read own" on public.push_tokens;
create policy "push_tokens: read own" on public.push_tokens
  for select using (user_id = auth.uid());

-- No direct writes: a client could otherwise claim someone else's token.
revoke insert, update, delete on public.push_tokens from anon, authenticated;

-- Store this device's Expo push token for the caller. If the device last
-- belonged to someone else, it moves to the caller.
create or replace function public.register_push_token(p_token text, p_platform text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Not signed in';
  end if;
  if p_token is null or p_token !~ '^Expo(nent)?PushToken\[[A-Za-z0-9_-]+\]$' then
    raise exception 'Not an Expo push token';
  end if;
  if p_platform not in ('ios', 'android') then
    raise exception 'Unknown platform %', p_platform;
  end if;

  insert into public.push_tokens (token, user_id, platform)
  values (p_token, auth.uid(), p_platform)
  on conflict (token) do update
    set user_id      = excluded.user_id,
        platform     = excluded.platform,
        last_seen_at = now();
end;
$$;

-- Forget this device for the caller (sign out). Only removes the caller's
-- own row.
create or replace function public.unregister_push_token(p_token text)
returns void
language sql
security definer
set search_path = public
as $$
  delete from public.push_tokens where token = p_token and user_id = auth.uid();
$$;

revoke execute on function public.register_push_token(text, text) from public, anon;
revoke execute on function public.unregister_push_token(text)     from public, anon;
grant  execute on function public.register_push_token(text, text) to authenticated;
grant  execute on function public.unregister_push_token(text)     to authenticated;

-- ----------------------------------------------------------------
-- Per-type preferences
-- ----------------------------------------------------------------

create table if not exists public.notification_preferences (
  user_id     uuid primary key references auth.users(id) on delete cascade,
  messages    boolean not null default true,
  followers   boolean not null default true,
  price_drops boolean not null default true,
  updated_at  timestamptz not null default now()
);

alter table public.notification_preferences enable row level security;

drop policy if exists "notification_preferences: read own"   on public.notification_preferences;
drop policy if exists "notification_preferences: insert own" on public.notification_preferences;
drop policy if exists "notification_preferences: update own" on public.notification_preferences;
create policy "notification_preferences: read own" on public.notification_preferences
  for select using (user_id = auth.uid());
create policy "notification_preferences: insert own" on public.notification_preferences
  for insert with check (user_id = auth.uid());
create policy "notification_preferences: update own" on public.notification_preferences
  for update using (user_id = auth.uid()) with check (user_id = auth.uid());

revoke all on public.notification_preferences from anon;
revoke delete on public.notification_preferences from authenticated;

-- ----------------------------------------------------------------
-- Who to send to
-- ----------------------------------------------------------------

-- Tokens for the given users who have p_type switched on. Users with no
-- preferences row have everything on.
create or replace function public.push_recipients(p_user_ids uuid[], p_type text)
returns table (user_id uuid, token text)
language plpgsql
security definer
set search_path = public
stable
as $$
begin
  if p_type not in ('messages', 'followers', 'price_drops') then
    raise exception 'Unknown notification type %', p_type;
  end if;

  return query
    select t.user_id, t.token
    from public.push_tokens t
    left join public.notification_preferences p on p.user_id = t.user_id
    where t.user_id = any(p_user_ids)
      and case p_type
            when 'messages'    then coalesce(p.messages, true)
            when 'followers'   then coalesce(p.followers, true)
            when 'price_drops' then coalesce(p.price_drops, true)
          end;
end;
$$;

revoke execute on function public.push_recipients(uuid[], text) from public, anon, authenticated;
grant  execute on function public.push_recipients(uuid[], text) to service_role;
