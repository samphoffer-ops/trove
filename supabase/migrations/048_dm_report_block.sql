-- ----------------------------------------------------------------
-- Trove – DMs: report and block (#96)
-- Run in: Dashboard → SQL Editor → New query → Run
-- Needs 035_dm_threads.sql first (user_blocks, threads, messages).
-- ----------------------------------------------------------------

-- App Review guideline 1.2: anyone who can be messaged must be able to
-- report a message or a user, and block a user. 035 added user_blocks
-- and kept blocked users out of the new threads/messages tables, but the
-- app still sends and reads DMs through `shares` until #92/#93 move it
-- over. So this migration does both:
--
--   * Blocks: enforced on `shares` (no sending across a block; the
--     blocker no longer sees what the blocked user sent) and on the 035
--     tables (blocked senders are hidden from messages, the inbox and the
--     unread badge). Blocking also removes follows in both directions, so
--     neither person shows up in the other's share picker.
--   * Reports: a `reports` table that clients can only write to through
--     report_user(), which checks the reporter really received the message
--     and snapshots it, so the report survives the message being deleted.
--     Sam reviews them in the `moderation_queue` view (docs/moderation.md).

do $$
begin
  if to_regclass('public.user_blocks') is null or to_regclass('public.messages') is null then
    raise exception 'Run 035_dm_threads.sql before 048_dm_report_block.sql';
  end if;
end;
$$;

-- ----------------------------------------------------------------
-- Blocks
-- ----------------------------------------------------------------

-- Whether the caller may message another user: false when either has
-- blocked the other. Clients can ask this only about themselves, unlike
-- is_blocked_between(), which stays internal.
create or replace function public.can_message_user(other_user_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select auth.uid() is not null
     and not public.is_blocked_between(auth.uid(), other_user_id);
$$;

revoke execute on function public.can_message_user(uuid) from public, anon;
grant  execute on function public.can_message_user(uuid) to authenticated;

-- Block a user: add the block and drop follows both ways. SECURITY
-- DEFINER because the caller can't delete the other person's follow row.
create or replace function public.block_user(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if p_user_id is null or p_user_id = me then
    raise exception 'invalid user' using errcode = '22023';
  end if;

  insert into public.user_blocks (blocker_id, blocked_id)
  values (me, p_user_id)
  on conflict do nothing;

  -- `follows` predates the migrations folder, so only touch it if present.
  if to_regclass('public.follows') is not null then
    execute 'delete from public.follows
              where (follower_id = $1 and following_id = $2)
                 or (follower_id = $2 and following_id = $1)'
      using me, p_user_id;
  end if;
end;
$$;

revoke execute on function public.block_user(uuid) from public, anon;
grant  execute on function public.block_user(uuid) to authenticated;
-- Unblocking is a plain delete on user_blocks (policy user_blocks_delete in 035).

-- shares (the DMs the app uses today): no sending across a block, and a
-- recipient doesn't see what someone they blocked sent. Their own sent
-- rows stay visible to them.
drop policy if exists "shares_insert" on public.shares;
create policy "shares_insert" on public.shares for insert with check (
  auth.uid() = sender_id and public.can_message_user(recipient_id)
);

drop policy if exists "shares_read" on public.shares;
create policy "shares_read" on public.shares for select using (
  auth.uid() = sender_id
  or (
    auth.uid() = recipient_id
    and not exists (
      select 1 from public.user_blocks b
      where b.blocker_id = auth.uid() and b.blocked_id = shares.sender_id
    )
  )
);

-- messages (035): same rule. Realtime applies this policy too.
drop policy if exists "messages_read" on public.messages;
create policy "messages_read" on public.messages for select using (
  public.is_thread_participant(thread_id)
  and (
    sender_id = auth.uid()
    or not exists (
      select 1 from public.user_blocks b
      where b.blocker_id = auth.uid() and b.blocked_id = messages.sender_id
    )
  )
);

-- Inbox (035) without threads whose other person the caller blocked.
-- Same signature and columns as 035, so blocked_by_me is now always false;
-- it stays so the client contract doesn't change.
create or replace function public.inbox_threads(p_limit int default 50, p_before timestamptz default null)
returns table (
  thread_id              uuid,
  other_user_id          uuid,
  other_username         text,
  other_display_name     text,
  other_avatar_url       text,
  last_message_at        timestamptz,
  last_message_sender_id uuid,
  last_message_body      text,
  last_message_product   jsonb,
  unread_count           int,
  blocked_by_me          boolean
)
language sql
security definer
set search_path = public
stable
as $$
  select t.id,
         o.user_id,
         pr.username,
         pr.display_name,
         pr.avatar_url,
         t.last_message_at,
         lm.sender_id,
         lm.body,
         case when lm.product_data is not null then jsonb_build_object(
           'id', lm.product_id, 'name', lm.product_data->'name', 'brand', lm.product_data->'brand'
         ) end,
         (select count(*)::int from public.messages m
           where m.thread_id = t.id
             and m.sender_id <> me.user_id
             and m.created_at > coalesce(me.last_read_at, '-infinity')),
         false
  from public.thread_participants me
  join public.threads t on t.id = me.thread_id
  left join lateral (
    select p.user_id from public.thread_participants p
    where p.thread_id = t.id and p.user_id <> me.user_id
    limit 1
  ) o on true
  left join public.profiles pr on pr.id = o.user_id
  left join lateral (
    select m.sender_id, m.body, m.product_id, m.product_data
    from public.messages m
    where m.thread_id = t.id
    order by m.created_at desc
    limit 1
  ) lm on true
  where me.user_id = auth.uid()
    and t.last_message_at is not null
    and (p_before is null or t.last_message_at < p_before)
    and not exists (
      select 1 from public.user_blocks b
      where b.blocker_id = me.user_id and b.blocked_id = o.user_id
    )
  order by t.last_message_at desc
  limit least(greatest(coalesce(p_limit, 50), 1), 100);
$$;

-- Unread badge (035) without messages from blocked users.
create or replace function public.dm_unread_total()
returns int
language sql
security definer
set search_path = public
stable
as $$
  select count(*)::int
  from public.thread_participants me
  join public.messages m on m.thread_id = me.thread_id
  where me.user_id = auth.uid()
    and m.sender_id <> me.user_id
    and m.created_at > coalesce(me.last_read_at, '-infinity')
    and not exists (
      select 1 from public.user_blocks b
      where b.blocker_id = me.user_id and b.blocked_id = m.sender_id
    );
$$;

-- ----------------------------------------------------------------
-- Reports
-- ----------------------------------------------------------------

create table public.reports (
  id                uuid primary key default gen_random_uuid(),
  -- set null, not cascade: a report outlives either account so Sam can
  -- still see what happened. The usernames are snapshotted for the same
  -- reason.
  reporter_id       uuid references public.profiles(id) on delete set null,
  reporter_username text,
  reported_user_id  uuid references public.profiles(id) on delete set null,
  reported_username text,
  -- At most one of these: a message reported from a thread. Neither means
  -- the user as a whole was reported.
  share_id          uuid references public.shares(id) on delete set null,
  message_id        uuid references public.messages(id) on delete set null,
  -- What the message said when reported: {body, product, sent_at}.
  content           jsonb,
  reason            text not null check (reason in ('spam', 'harassment', 'inappropriate', 'other')),
  details           text check (char_length(details) <= 1000),
  status            text not null default 'open' check (status in ('open', 'actioned', 'dismissed')),
  -- What Sam did: removed the message, deleted the account, no action...
  action_note       text,
  reviewed_at       timestamptz,
  created_at        timestamptz not null default now(),
  check (share_id is null or message_id is null)
);

-- The queue: open reports, oldest first.
create index on public.reports(created_at) where status = 'open';
create index on public.reports(reported_user_id);
create index on public.reports(reporter_id, created_at desc);

-- No client policies: nobody can read reports through the API, and the
-- only way in is report_user() below. Sam reads them as the dashboard's
-- postgres role, which bypasses RLS.
alter table public.reports enable row level security;

-- File a report about a user, optionally about one message they sent the
-- caller (a share today, a 035 message after #93). Returns the report id.
-- Reporting the same thing twice while it's still open returns the first
-- report instead of adding another.
create or replace function public.report_user(
  p_reported_user_id uuid,
  p_reason           text,
  p_details          text default null,
  p_share_id         uuid default null,
  p_message_id       uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  me       uuid := auth.uid();
  snapshot jsonb;
  rid      uuid;
begin
  if me is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if p_reported_user_id is null or p_reported_user_id = me then
    raise exception 'invalid user' using errcode = '22023';
  end if;
  if p_share_id is not null and p_message_id is not null then
    raise exception 'report one message at a time' using errcode = '22023';
  end if;
  if not exists (select 1 from public.profiles where id = p_reported_user_id) then
    raise exception 'user not found' using errcode = 'P0002';
  end if;

  -- Only messages the reported user sent to the caller can be reported,
  -- and the snapshot comes from the database, not the client.
  if p_share_id is not null then
    select jsonb_build_object(
             'body', s.message,
             'product', case when s.product_data is not null then jsonb_build_object(
               'id', s.product_id, 'name', s.product_data->'name', 'brand', s.product_data->'brand',
               'image', s.product_data->'image') end,
             'sent_at', s.created_at)
      into snapshot
      from public.shares s
     where s.id = p_share_id and s.sender_id = p_reported_user_id and s.recipient_id = me;
    if snapshot is null then
      raise exception 'message not found' using errcode = 'P0002';
    end if;
  elsif p_message_id is not null then
    select jsonb_build_object(
             'body', m.body,
             'product', case when m.product_data is not null then jsonb_build_object(
               'id', m.product_id, 'name', m.product_data->'name', 'brand', m.product_data->'brand',
               'image', m.product_data->'image') end,
             'sent_at', m.created_at)
      into snapshot
      from public.messages m
      join public.thread_participants p on p.thread_id = m.thread_id and p.user_id = me
     where m.id = p_message_id and m.sender_id = p_reported_user_id;
    if snapshot is null then
      raise exception 'message not found' using errcode = 'P0002';
    end if;
  end if;

  select r.id into rid
    from public.reports r
   where r.reporter_id = me
     and r.reported_user_id = p_reported_user_id
     and r.status = 'open'
     and r.share_id   is not distinct from p_share_id
     and r.message_id is not distinct from p_message_id
   limit 1;
  if rid is not null then
    return rid;
  end if;

  -- Keeps one account from flooding the queue.
  if (select count(*) from public.reports
       where reporter_id = me and created_at > now() - interval '1 day') >= 30 then
    raise exception 'too many reports today' using errcode = '54000';
  end if;

  insert into public.reports (
    reporter_id, reporter_username, reported_user_id, reported_username,
    share_id, message_id, content, reason, details
  )
  values (
    me,
    (select username from public.profiles where id = me),
    p_reported_user_id,
    (select username from public.profiles where id = p_reported_user_id),
    p_share_id, p_message_id, snapshot, p_reason,
    nullif(btrim(left(p_details, 1000)), '')
  )
  returning id into rid;

  return rid;
end;
$$;

revoke execute on function public.report_user(uuid, text, text, uuid, uuid) from public, anon;
grant  execute on function public.report_user(uuid, text, text, uuid, uuid) to authenticated;

-- Sam's review queue: open reports, oldest first, with how many open
-- reports the same account has. Open it from Table Editor → Views, or
-- `select * from moderation_queue;` in the SQL editor. Not exposed to the
-- app: security_invoker plus the reports RLS above, and no grants.
create or replace view public.moderation_queue
with (security_invoker = true) as
select r.id,
       r.created_at,
       now() - r.created_at as waiting,
       r.reason,
       r.details,
       r.reported_username,
       r.reported_user_id,
       (select count(*) from public.reports x
         where x.reported_user_id = r.reported_user_id and x.status = 'open') as open_reports_on_user,
       r.content->>'body'             as message_body,
       r.content->'product'->>'name'  as message_product,
       r.content->>'sent_at'          as message_sent_at,
       r.reporter_username,
       r.reporter_id,
       r.share_id,
       r.message_id
from public.reports r
where r.status = 'open'
order by r.created_at;

revoke all on public.moderation_queue from public, anon, authenticated;
