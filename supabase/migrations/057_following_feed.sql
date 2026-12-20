-- ----------------------------------------------------------------
-- Trove – Social feed: Following (#101)
-- Run in: Dashboard → SQL Editor → New query → Run
-- Needs 056_follows.sql (no_block_with, follows RLS). Run 060 (board
-- privacy) too; this function already leaves private boards out.
-- ----------------------------------------------------------------

-- following_feed(): what the people you follow have been doing, newest
-- first. Two kinds of event:
--
--   'save'   a product saved to one of their public boards
--   'board'  one of their public boards, dated when it was made, with up to
--            four cover images; only once it has something with an image in it
--
-- Rules, enforced here rather than in the app:
--   * Only people the caller follows, and never anyone the caller has a
--     block with (either direction).
--   * Only public boards (#201). Making a board private removes its saves
--     from everyone's feed at once; making it public again brings them back.
--   * Paged by time: pass the last row's `at` as p_before for the next page.
--
-- SECURITY DEFINER so it can read board_items without running the per-row
-- RLS checks; the filters above are the access rule, and the SQL tests
-- check them.

do $$
begin
  if to_regprocedure('public.no_block_with(uuid)') is null then
    raise exception 'Run 056_follows.sql before 057_following_feed.sql';
  end if;
end;
$$;

-- Newest saves per board, for the feed's per-board scan.
create index if not exists board_items_board_created_idx on public.board_items (board_id, created_at desc);

create or replace function public.following_feed(
  p_limit  int default 30,
  p_before timestamptz default null
)
returns table (
  kind               text,
  at                 timestamptz,
  actor_id           uuid,
  actor_username     text,
  actor_display_name text,
  actor_avatar_url   text,
  board_id           uuid,
  board_name         text,
  product_id         text,
  product            jsonb,
  covers             jsonb,
  item_count         int
)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  me  uuid := auth.uid();
  lim int  := least(greatest(coalesce(p_limit, 30), 1), 60);
begin
  if me is null then
    return;
  end if;

  return query
  with followed as (
    select f.following_id as id
      from public.follows f
     where f.follower_id = me
       and not public.is_blocked_between(me, f.following_id)
  ),
  boards_in as (
    select b.id, b.user_id, b.name, b.created_at, b.cover_product_id
      from public.boards b
     where b.is_public
       and b.user_id in (select id from followed)
  ),
  saves as (
    select 'save'::text as kind, bi.created_at as at, b.user_id as actor,
           b.id as board_id, b.name as board_name, bi.product_id,
           bi.product_data as product, null::jsonb as covers, null::int as item_count
      from boards_in b
      join public.board_items bi on bi.board_id = b.id
     where coalesce(bi.product_data->>'image', '') <> ''
       and (p_before is null or bi.created_at < p_before)
     order by bi.created_at desc
     limit lim
  ),
  new_boards as (
    select 'board'::text, b.created_at, b.user_id, b.id, b.name, null::text, null::jsonb,
           (select jsonb_agg(jsonb_build_object(
                     'product_id', c.product_id,
                     'image',      c.product_data->>'image',
                     'blurhash',   c.product_data->>'blurhash',
                     'ratio',      c.product_data->'ratio',
                     'name',       c.product_data->>'name'
                   ) order by c.is_cover desc, c.created_at)
              from (select bi.product_id, bi.product_data, bi.created_at,
                           bi.product_id = b.cover_product_id as is_cover
                      from public.board_items bi
                     where bi.board_id = b.id and coalesce(bi.product_data->>'image', '') <> ''
                     order by (bi.product_id = b.cover_product_id) desc, bi.created_at
                     limit 4) c),
           (select count(*)::int from public.board_items bi where bi.board_id = b.id)
      from boards_in b
     where (p_before is null or b.created_at < p_before)
       and exists (select 1 from public.board_items bi
                    where bi.board_id = b.id and coalesce(bi.product_data->>'image', '') <> '')
     order by b.created_at desc
     limit lim
  )
  select e.kind, e.at, pr.id, pr.username, pr.display_name, pr.avatar_url,
         e.board_id, e.board_name, e.product_id, e.product, e.covers, e.item_count
    from (select * from saves union all select * from new_boards) e
    join public.profiles pr on pr.id = e.actor
   order by e.at desc, e.kind
   limit lim;
end;
$$;

revoke execute on function public.following_feed(int, timestamptz) from public, anon;
grant  execute on function public.following_feed(int, timestamptz) to authenticated;
