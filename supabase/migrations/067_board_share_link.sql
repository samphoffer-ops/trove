-- ----------------------------------------------------------------
-- Trove – Public web link to a Board (#230)
-- Run in: Dashboard → SQL Editor → New query → Run
-- Needs 060_board_privacy.sql and 065_security_lockdown.sql.
-- ----------------------------------------------------------------

-- A Board gets a link only when its owner taps Share. The link is
-- shoptrove.app/b/<share_slug>: a short random slug, never the board's id.
--
-- Why a table and not a column on boards: boards_read lets anyone, the
-- signed-out anon key included, read every public board, and RLS can't
-- hide a column. A share_slug column would let anyone list every shared
-- link. Column privileges could hide it, but the app reads boards with
-- `select *`, which then fails outright. So the slug lives in its own
-- table that only the owner can read, and the page reads the Board through
-- one security-definer function, shared_board(slug), that returns only what
-- the page shows.
--
--   * share_board(board): owner only. Makes a private Board public (the app
--     asks first) and returns its slug, creating one the first time.
--   * stop_sharing_board(board): owner only. Deletes the slug; the link
--     stops working at once. Sharing again makes a new slug.
--   * Making a Board private deletes its slug too (trigger below), and
--     deleting the Board cascades.
--   * shared_board(slug): anyone. The Board's name, the owner's display
--     name, the cover photo and, per piece, image, brand, name, price,
--     order and sold-out state. No ids of people, no totals, no purchased
--     marks, no collaborators. Stopped, private and unknown links all
--     return null, so the page can't tell them apart.
--   * shared_board_id(slug): anyone. For the app's universal link, which
--     opens the Board screen (public boards are already readable).
--   * log_board_link_event(slug, kind): anyone. Counts page opens and
--     "Get Trove" taps against the Board's owner, with nothing about the
--     visitor. Piece taps are click_outs logged by the go function.
--
-- Nothing here loosens 065: no grants on existing tables change, and
-- profiles are read only inside shared_board.

do $$
begin
  if to_regprocedure('public.boards_guard_privacy()') is null then
    raise exception 'Run 060_board_privacy.sql before 067_board_share_link.sql';
  end if;
  if to_regprocedure('public.my_profile()') is null then
    raise exception 'Run 065_security_lockdown.sql before 067_board_share_link.sql';
  end if;
end;
$$;

-- 1. The slugs.
create table if not exists public.board_shares (
  board_id    uuid primary key references public.boards(id) on delete cascade,
  -- 12 characters from a 32-letter alphabet (no 0/o/1/l): 60 random bits.
  share_slug  text not null unique check (share_slug ~ '^[a-km-np-z2-9]{12}$'),
  created_at  timestamptz not null default now()
);

alter table public.board_shares enable row level security;

-- The owner can see their own Board's slug (to show "Stop sharing" and to
-- re-share the same link). All writes go through the functions below.
drop policy if exists "board_shares_read_own" on public.board_shares;
create policy "board_shares_read_own" on public.board_shares for select to authenticated using (
  exists (select 1 from public.boards b where b.id = board_id and b.user_id = auth.uid())
);

revoke all on public.board_shares from anon;
revoke insert, update, delete, truncate, references, trigger on public.board_shares from authenticated;
grant select on public.board_shares to authenticated;

create or replace function public.new_share_slug()
returns text
language sql
volatile
set search_path = ''
as $$
  select string_agg(
    substr('abcdefghijkmnpqrstuvwxyz23456789', (get_byte(b, i) % 32) + 1, 1), '' order by i)
  from (select decode(md5(gen_random_uuid()::text || clock_timestamp()::text), 'hex') as b) r,
       generate_series(0, 11) as i;
$$;

revoke all on function public.new_share_slug() from public, anon, authenticated;

-- 2. Share and stop sharing (owner only).
create or replace function public.share_board(p_board_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid;
  v_slug  text;
begin
  select user_id into v_owner from public.boards where id = p_board_id;
  if v_owner is null or auth.uid() is null or v_owner <> auth.uid() then
    raise exception 'Only the board''s owner can share it' using errcode = '42501';
  end if;

  -- Sharing makes it public. The app has already asked.
  update public.boards set is_public = true where id = p_board_id and not is_public;

  select share_slug into v_slug from public.board_shares where board_id = p_board_id;
  while v_slug is null loop
    begin
      insert into public.board_shares (board_id, share_slug)
      values (p_board_id, public.new_share_slug())
      returning share_slug into v_slug;
    exception when unique_violation then
      -- A slug collision (vanishingly rare) or a concurrent share of the
      -- same Board: read what's there and try again if it's still empty.
      select share_slug into v_slug from public.board_shares where board_id = p_board_id;
    end;
  end loop;
  return v_slug;
end;
$$;

create or replace function public.stop_sharing_board(p_board_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.boards where id = p_board_id and user_id = auth.uid()) then
    raise exception 'Only the board''s owner can stop sharing it' using errcode = '42501';
  end if;
  delete from public.board_shares where board_id = p_board_id;
end;
$$;

revoke all on function public.share_board(uuid)        from public, anon;
revoke all on function public.stop_sharing_board(uuid) from public, anon;
grant execute on function public.share_board(uuid)        to authenticated;
grant execute on function public.stop_sharing_board(uuid) to authenticated;

-- 3. Making a Board private kills its link.
create or replace function public.boards_unshare_when_private()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.board_shares where board_id = new.id;
  return new;
end;
$$;

revoke all on function public.boards_unshare_when_private() from public, anon, authenticated;

drop trigger if exists boards_unshare_when_private on public.boards;
create trigger boards_unshare_when_private
  after update of is_public on public.boards
  for each row when (old.is_public and not new.is_public)
  execute function public.boards_unshare_when_private();

-- 4. The page's one read.
--
-- Sold out matches the app's rule (useBoardStore.getSoldOutIds): the
-- product is no longer in products (archived, #178). Pieces come newest
-- first, like the Board in the app; the lead is the cover piece, or the
-- newest when there's no cover or it has gone. product_id is a catalog id,
-- not a person's, and the page needs it for go links.
create or replace function public.shared_board(p_slug text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'name',            b.name,
    'owner_name',      coalesce(nullif(btrim(p.display_name), ''), p.username),
    'cover_image_url', b.cover_image_url,
    'lead_product_id', b.cover_product_id,
    'pieces', coalesce((
      select jsonb_agg(jsonb_build_object(
          'product_id', bi.product_id,
          'image',      bi.product_data->>'image',
          'brand',      bi.product_data->>'brand',
          'name',       bi.product_data->>'name',
          'price',      bi.product_data->'price',
          'prices',     bi.product_data->'prices',
          'ratio',      bi.product_data->'ratio',
          'blurhash',   bi.product_data->>'blurhash',
          'sold_out',   not exists (select 1 from public.products pr where pr.id = bi.product_id)
        ) order by bi.created_at desc, bi.id)
      from public.board_items bi
      where bi.board_id = b.id
    ), '[]'::jsonb)
  )
  from public.board_shares s
  join public.boards b on b.id = s.board_id
  left join public.profiles p on p.id = b.user_id
  where s.share_slug = p_slug
    and b.is_public;
$$;

revoke all on function public.shared_board(text) from public;
grant execute on function public.shared_board(text) to anon, authenticated;

-- For the app: a tapped link (universal link) opens the Board screen itself.
-- The Board's id is no secret (anyone can already read public boards), and
-- the screen reads it through the usual RLS.
create or replace function public.shared_board_id(p_slug text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select b.id
  from public.board_shares s
  join public.boards b on b.id = s.board_id
  where s.share_slug = p_slug and b.is_public;
$$;

revoke all on function public.shared_board_id(text) from public;
grant execute on function public.shared_board_id(text) to anon, authenticated;

-- 5. Measurement without personal data.
--
-- board_share: the owner shared the link (the app logs it as itself).
-- board_link_open / board_link_get_app: someone opened the page or tapped
-- "Get Trove". Logged against the Board's owner, since events.user_id is
-- required, with nothing about the visitor. The go function logs piece taps
-- as click_out with via = board_link.
alter table public.events drop constraint events_type_check;
alter table public.events add constraint events_type_check
  check (type in ('save', 'product_open', 'click_out', 'not_for_me', 'dwell',
                  'board_share', 'board_link_open', 'board_link_get_app'));

create or replace function public.log_board_link_event(p_slug text, p_kind text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_kind not in ('board_link_open', 'board_link_get_app') then
    raise exception 'Unknown event' using errcode = '22023';
  end if;
  insert into public.events (user_id, type, board_id, properties)
  select b.user_id, p_kind, b.id, '{"source":"web"}'::jsonb
  from public.board_shares s
  join public.boards b on b.id = s.board_id
  where s.share_slug = p_slug and b.is_public;
end;
$$;

revoke all on function public.log_board_link_event(text, text) from public;
grant execute on function public.log_board_link_event(text, text) to anon, authenticated;

-- 6. For the go function (service role only): who a piece tap on a shared
-- Board is credited to. Null unless the slug is live and the product is on
-- that Board, so a slug can't be used to credit arbitrary products.
create or replace function public.board_link_credit(p_slug text, p_product_id text)
returns table (user_id uuid, board_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select b.user_id, b.id
  from public.board_shares s
  join public.boards b on b.id = s.board_id
  where s.share_slug = p_slug
    and b.is_public
    and exists (select 1 from public.board_items bi where bi.board_id = b.id and bi.product_id = p_product_id);
$$;

revoke all on function public.board_link_credit(text, text) from public, anon, authenticated;
grant execute on function public.board_link_credit(text, text) to service_role;
