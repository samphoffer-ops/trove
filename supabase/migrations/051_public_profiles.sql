-- ----------------------------------------------------------------
-- Trove – Public user profiles (#99)
-- Run in: Dashboard → SQL Editor → New query → Run
-- Needs 035_dm_threads.sql (user_blocks) and 048_dm_report_block.sql.
-- ----------------------------------------------------------------

-- One call that returns everything the public profile screen shows: the
-- person, their counts and their public boards with up to four cover
-- images each. It replaces three client queries and fixes two gaps:
--
--   * Blocks. user_blocks RLS only shows the caller their own rows, so a
--     client can't tell it has been blocked, and boards RLS lets anyone
--     read public boards. Here, when either person has blocked the other,
--     the boards come back empty, and `unavailable` tells the app to show
--     the profile as unavailable (never "you've been blocked").
--   * Payload. The old screen pulled every board_items row with its full
--     product_data. This sends only the covers and a count.
--
-- Follower and following counts are returned now so #100 (follow) needs
-- no second migration; the app doesn't show them until then.

do $$
begin
  if to_regclass('public.user_blocks') is null
     or to_regprocedure('public.can_message_user(uuid)') is null then
    raise exception 'Run 035_dm_threads.sql and 048_dm_report_block.sql before 051_public_profiles.sql';
  end if;
end;
$$;

create or replace function public.public_profile(p_user_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  me     uuid := auth.uid();
  p      public.profiles;
  i_blocked    boolean := false;
  blocked_me   boolean := false;
  hide_boards  boolean;
begin
  select * into p from public.profiles where id = p_user_id;
  if not found then
    return null;
  end if;

  if me is not null and me <> p_user_id then
    i_blocked  := exists (select 1 from public.user_blocks where blocker_id = me and blocked_id = p_user_id);
    blocked_me := exists (select 1 from public.user_blocks where blocker_id = p_user_id and blocked_id = me);
  end if;
  hide_boards := i_blocked or blocked_me;

  return jsonb_build_object(
    'profile', jsonb_build_object(
      'id',           p.id,
      'username',     p.username,
      'display_name', p.display_name,
      'avatar_url',   p.avatar_url,
      'bio',          p.bio,
      'created_at',   p.created_at
    ),
    'is_self',         coalesce(me = p_user_id, false),
    'blocked_by_me',   i_blocked,
    'unavailable',     blocked_me,
    'can_message',     me is not null and me <> p_user_id and not hide_boards,
    'follower_count',  case when hide_boards then 0 else
                         (select count(*) from public.follows where following_id = p_user_id) end,
    'following_count', case when hide_boards then 0 else
                         (select count(*) from public.follows where follower_id = p_user_id) end,
    'board_count',     case when hide_boards then 0 else
                         (select count(*) from public.boards where user_id = p_user_id and is_public) end,
    'saved_count',     case when hide_boards then 0 else
                         (select count(*) from public.board_items bi
                            join public.boards b on b.id = bi.board_id
                           where b.user_id = p_user_id and b.is_public) end,
    'boards', case when hide_boards then '[]'::jsonb else coalesce((
      select jsonb_agg(
               jsonb_build_object(
                 'id',               b.id,
                 'name',             b.name,
                 'cover_product_id', b.cover_product_id,
                 'cover_image_url',  b.cover_image_url,
                 'created_at',       b.created_at,
                 'item_count',       (select count(*) from public.board_items where board_id = b.id),
                 'covers',           coalesce((
                   -- The chosen cover product first, then save order; four at most.
                   select jsonb_agg(jsonb_build_object(
                            'product_id', c.product_id,
                            'image',      c.product_data->>'image',
                            'blurhash',   c.product_data->>'blurhash',
                            'ratio',      c.product_data->'ratio',
                            'name',       c.product_data->>'name'
                          ) order by c.is_cover desc, c.created_at)
                     from (
                       select bi.product_id, bi.product_data, bi.created_at,
                              bi.product_id = b.cover_product_id as is_cover
                         from public.board_items bi
                        where bi.board_id = b.id
                          and coalesce(bi.product_data->>'image', '') <> ''
                        order by (bi.product_id = b.cover_product_id) desc, bi.created_at
                        limit 4
                     ) c
                 ), '[]'::jsonb)
               )
               order by b.created_at desc
             )
        from public.boards b
       where b.user_id = p_user_id and b.is_public
    ), '[]'::jsonb) end
  );
end;
$$;

revoke execute on function public.public_profile(uuid) from public, anon;
grant  execute on function public.public_profile(uuid) to authenticated;
