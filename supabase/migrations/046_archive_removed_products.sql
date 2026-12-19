-- ----------------------------------------------------------------
-- Trove – archive removed products instead of keeping them in products (#178)
-- Run in: Dashboard → SQL Editor → New query → Run  (after 044; 045 is
-- the separate brand-removal script)
-- ----------------------------------------------------------------

-- About 71k of products' 194k rows are status 'removed' (2026-12-19).
-- Every live query filters them out, but they still sit in the heap and
-- in every index, the vector indexes included. This moves them into
-- products_archive and removes them from products, so products holds
-- only active (and stale) rows.
--
-- Boards are unaffected: board_items keeps its own product_data snapshot
-- and has no foreign key to products. The app treats a saved product that
-- is no longer an active row as sold out (#178).
--
-- Three pieces:
--   1. products_archive: the same columns as products, plus archived_at.
--   2. archive_products(ids): moves the given rows. catalog-intake's
--      refresh calls it where it used to set status = 'removed'.
--   3. A trigger that, when a refresh brings an archived id back (the
--      store restocked it), takes the row out of the archive and keeps its
--      embedding, styles and history, so it doesn't need re-embedding.
--
-- The 71k existing rows are NOT moved by this file. A single statement
-- that big outlived the dashboard's connection and rolled back before
-- (042). Run `select * from public.archive_removed_products();` as its
-- own query afterwards, repeatedly, until `remaining` is 0. Each call
-- stops after about 15 seconds.

create table if not exists public.products_archive (
  like public.products including defaults including constraints
);
alter table public.products_archive
  add column if not exists archived_at timestamptz not null default now();
alter table public.products_archive drop constraint if exists products_archive_pkey;
alter table public.products_archive add constraint products_archive_pkey primary key (id);
create index if not exists products_archive_brand_id_idx on public.products_archive (brand_id);

-- Service role and the dashboard only. No policies: anon and
-- authenticated can't read it.
alter table public.products_archive enable row level security;

-- Moves the given products into the archive, marked removed. Ids that
-- aren't in products are ignored. Returns how many rows moved.
--
-- `select m.*, now()` relies on products_archive's columns being
-- products' columns in the same order, then archived_at. A migration that
-- adds a column to products must add it to products_archive too and give
-- this insert an explicit column list. Until then the insert fails loudly
-- (column count or type mismatch) instead of archiving the wrong data.
create or replace function public.archive_products(p_ids text[])
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  n int;
begin
  -- Shouldn't exist (a row is in one table or the other), but a stale
  -- copy must never block the move.
  delete from public.products_archive where id = any(p_ids);

  with moved as (
    delete from public.products p where p.id = any(p_ids) returning p.*
  )
  insert into public.products_archive
  select m.*, now() from moved m;
  get diagnostics n = row_count;

  update public.products_archive
  set status = 'removed', removed_at = coalesce(removed_at, now())
  where id = any(p_ids) and (status <> 'removed' or removed_at is null);

  return n;
end;
$$;

revoke all on function public.archive_products(text[]) from public, anon, authenticated;
grant execute on function public.archive_products(text[]) to service_role;

-- One-off backfill, in pieces. Moves removed rows p_batch at a time until
-- none are left or p_budget has passed, then reports what moved and what
-- is still waiting. Safe to stop and rerun at any point: each call is its
-- own transaction, and a rerun picks up whatever is still removed.
create or replace function public.archive_removed_products(
  p_batch  int      default 2000,
  p_budget interval default '15 seconds'
)
returns table (moved bigint, remaining bigint)
language plpgsql
security definer
set search_path = ''
as $$
declare
  started timestamptz := clock_timestamp();
  ids     text[];
  total   bigint := 0;
begin
  loop
    select array_agg(id) into ids
    from (select id from public.products where status = 'removed' limit p_batch) r;
    exit when ids is null;
    total := total + public.archive_products(ids);
    exit when clock_timestamp() - started > p_budget;
  end loop;

  moved := total;
  select count(*) into remaining from public.products where status = 'removed';
  return next;
end;
$$;

revoke all on function public.archive_removed_products(int, interval) from public, anon, authenticated;
grant execute on function public.archive_removed_products(int, interval) to service_role;

-- A product that comes back to its store gets re-inserted under the same
-- id by the next refresh. Take it out of the archive then, and keep what
-- the refresh doesn't send: the embedding (and its quantized copy, since
-- products_embedding_bq runs before this trigger), styles, search
-- keywords, price history, first-seen date, and the blurhash when the
-- image is unchanged.
create or replace function public.products_unarchive()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  a public.products_archive;
begin
  delete from public.products_archive where id = new.id returning * into a;
  if not found then
    return new;
  end if;
  if new.embedding is null and a.embedding is not null then
    new.embedding    := a.embedding;
    new.embedding_bq := a.embedding_bq;
  end if;
  if new.styles = '{}' then new.styles := a.styles; end if;
  if new.search_keywords = '{}' then new.search_keywords := a.search_keywords; end if;
  if new.price_history = '[]'::jsonb then new.price_history := a.price_history; end if;
  if new.blurhash is null and new.image = a.image then new.blurhash := a.blurhash; end if;
  new.first_seen_at := least(new.first_seen_at, a.first_seen_at);
  return new;
end;
$$;

drop trigger if exists products_unarchive on public.products;
create trigger products_unarchive
  before insert on public.products
  for each row execute function public.products_unarchive();
