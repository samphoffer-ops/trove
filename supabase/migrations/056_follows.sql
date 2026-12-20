-- ----------------------------------------------------------------
-- Trove – Follow and unfollow (#100)
-- Run in: Dashboard → SQL Editor → New query → Run
-- Needs 035_dm_threads.sql (user_blocks, is_blocked_between) and
-- 048_dm_report_block.sql (block_user drops follows both ways).
-- ----------------------------------------------------------------

-- `follows` has existed since schema.sql with policies that let anyone,
-- signed in or not, read every follow, and let a user follow someone they
-- have blocked or who has blocked them. This migration:
--
--   * Reads: signed-in users only, and never a row involving someone the
--     caller has a block with (either direction). Follow lists then leave
--     blocked people out without the app filtering anything.
--   * Writes: no following across a block. Unfollowing stays a plain
--     delete of your own row.
--   * follow_list(): one person's followers or following, newest first,
--     with whether the caller follows each of them, for the lists on a
--     profile. Paged by followed_at.

do $$
begin
  if to_regclass('public.follows') is null
     or to_regprocedure('public.is_blocked_between(uuid, uuid)') is null then
    raise exception 'Run schema.sql, 035_dm_threads.sql and 048_dm_report_block.sql before 056_follows.sql';
  end if;
end;
$$;

-- Lists page by created_at per person.
create index if not exists follows_following_created_idx on public.follows (following_id, created_at desc);
create index if not exists follows_follower_created_idx  on public.follows (follower_id,  created_at desc);

-- Whether the caller and another user have no block either way. Answers
-- only about the caller (is_blocked_between stays internal), so it can't be
-- used to find out who has blocked whom.
create or replace function public.no_block_with(other_user_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select auth.uid() is not null
     and not public.is_blocked_between(auth.uid(), other_user_id);
$$;

revoke execute on function public.no_block_with(uuid) from public, anon;
grant  execute on function public.no_block_with(uuid) to authenticated;

drop policy if exists "follows_read" on public.follows;
create policy "follows_read" on public.follows for select to authenticated using (
  public.no_block_with(follower_id) and public.no_block_with(following_id)
);

drop policy if exists "follows_insert" on public.follows;
create policy "follows_insert" on public.follows for insert to authenticated with check (
  auth.uid() = follower_id and public.no_block_with(following_id)
);

drop policy if exists "follows_delete" on public.follows;
create policy "follows_delete" on public.follows for delete to authenticated using (
  auth.uid() = follower_id
);

-- p_kind: 'followers' (people who follow p_user_id) or 'following' (people
-- p_user_id follows). Runs as the caller, so the read policy above applies:
-- nothing comes back across a block, and nothing at all when the caller and
-- p_user_id have one.
create or replace function public.follow_list(
  p_user_id uuid,
  p_kind    text,
  p_limit   int default 50,
  p_before  timestamptz default null
)
returns table (
  id           uuid,
  username     text,
  display_name text,
  avatar_url   text,
  followed_at  timestamptz,
  i_follow     boolean
)
language sql
stable
set search_path = public
as $$
  select pr.id, pr.username, pr.display_name, pr.avatar_url, f.created_at,
         exists (select 1 from public.follows m
                  where m.follower_id = auth.uid() and m.following_id = pr.id)
    from public.follows f
    join public.profiles pr
      on pr.id = case when p_kind = 'followers' then f.follower_id else f.following_id end
   where p_kind in ('followers', 'following')
     and (case when p_kind = 'followers' then f.following_id else f.follower_id end) = p_user_id
     and public.no_block_with(p_user_id)
     and (p_before is null or f.created_at < p_before)
   order by f.created_at desc
   limit least(greatest(coalesce(p_limit, 50), 1), 100);
$$;

revoke execute on function public.follow_list(uuid, text, int, timestamptz) from public, anon;
grant  execute on function public.follow_list(uuid, text, int, timestamptz) to authenticated;
