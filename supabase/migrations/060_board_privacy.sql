-- ----------------------------------------------------------------
-- Trove – Boards: private option (#201)
-- Run in: Dashboard → SQL Editor → New query → Run
-- Needs 051_public_profiles.sql (public_profile already lists public
-- boards only).
-- ----------------------------------------------------------------

-- boards.is_public has existed since schema.sql (default true), and RLS
-- already hides a private board and its items from everyone but the owner
-- and the board's collaborators (003). The app just never let anyone turn
-- it off. This migration makes the rule hold up once it can:
--
--   * Only the owner can change is_public. RLS lets editor collaborators
--     update a board (cover image), and an update can touch any column,
--     so a trigger stops anyone else flipping a private board public.
--   * is_public can't be null (a null would read as private in RLS but
--     as "not public" inconsistently in the app).
--   * Existing boards stay public, and new ones default to public, as
--     today. Nothing is backfilled.
--
-- Where private boards stay out, by design: public_profile() (051: public
-- boards and their counts only), the social feed (#101, migration 057,
-- built on this), and direct reads (boards_read / board_items_read RLS).

do $$
begin
  if to_regprocedure('public.public_profile(uuid)') is null then
    raise exception 'Run 051_public_profiles.sql before 060_board_privacy.sql';
  end if;
end;
$$;

update public.boards set is_public = true where is_public is null;
alter table public.boards alter column is_public set default true;
alter table public.boards alter column is_public set not null;

create or replace function public.boards_guard_privacy()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  -- auth.uid() is null for the service role and SQL editor: allowed.
  if new.is_public is distinct from old.is_public
     and auth.uid() is not null
     and auth.uid() <> old.user_id then
    raise exception 'Only the board''s owner can change who sees it'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists boards_guard_privacy on public.boards;
create trigger boards_guard_privacy
  before update of is_public on public.boards
  for each row execute function public.boards_guard_privacy();

-- Lists of public boards per person (public_profile, the social feed).
create index if not exists boards_user_public_idx on public.boards (user_id, created_at desc) where is_public;
