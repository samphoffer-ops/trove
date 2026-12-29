-- ----------------------------------------------------------------
-- Trove – Security lockdown from the pre-launch audit (#23)
-- Run in: Dashboard → SQL Editor → New query → Run
-- Apply after the app change in the same PR is live on the web: from here
-- on a client can't `select *` from profiles, and the app reads its own
-- row through my_profile().
-- ----------------------------------------------------------------

-- 1. Profiles: other people see only the public card.
--
-- profiles_read is `using (true)` for everyone, the signed-out anon key
-- included, and RLS can't hide columns. So anyone could list every user's
-- onboarding answers (taste_brands, taste_styles, taste_categories),
-- shop_for, country and onboarding_completed_at. Column privileges fix
-- that: anon and authenticated may read only the columns a profile card,
-- a Board byline or a DM header shows. The owner reads the rest through
-- my_profile(). Writes are unchanged: each person still updates only
-- their own row (profiles_update).
revoke select on public.profiles from anon, authenticated;
grant select (id, username, display_name, avatar_url, bio, created_at)
  on public.profiles to anon, authenticated;

create or replace function public.my_profile()
returns setof public.profiles
language sql
stable
security definer
set search_path = ''
as $$
  select * from public.profiles where id = auth.uid();
$$;

revoke all on function public.my_profile() from public, anon;
grant execute on function public.my_profile() to authenticated;

-- 2. Brand follows: signed-in people only, and not across a block.
--
-- brand_follows_read was `using (true)` for everyone, so the anon key could
-- list which brands each user follows. Profiles show a person's brands to
-- other signed-in people (app/user/[id].tsx), the same audience as follows.
drop policy if exists "brand_follows_read" on public.brand_follows;
create policy "brand_follows_read" on public.brand_follows for select to authenticated using (
  auth.uid() = user_id or public.no_block_with(user_id)
);

-- 3. A board keeps its owner.
--
-- boards_update lets an editor collaborator update the row, and its check
-- (the same expression) also passes when the editor writes their own id
-- into user_id: the board would become theirs. Nobody but the service role
-- may move a board to someone else.
create or replace function public.boards_keep_owner()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.user_id is distinct from old.user_id and auth.uid() is not null then
    raise exception 'A board can''t change owner' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists boards_keep_owner on public.boards;
create trigger boards_keep_owner
  before update of user_id on public.boards
  for each row execute function public.boards_keep_owner();

-- 4. Catalog and moderation tables: read-only to clients.
--
-- RLS already has no insert/update/delete policies on these, so client
-- writes fail today. Taking the privileges away as well means a future
-- permissive policy can't open them by accident. The catalog is written by
-- the service role (catalog-intake) and security-definer functions only;
-- reports go through report_user().
revoke insert, update, delete, truncate on
  public.products, public.products_archive, public.product_search,
  public.brands, public.fx_rates, public.content_filter_terms,
  public.reports, public.brand_coverage
  from anon, authenticated;

-- TRUNCATE skips RLS. PostgREST never issues it, but no client role needs it.
revoke truncate on all tables in schema public from anon, authenticated;
