-- ----------------------------------------------------------------
-- Trove – browse_products: fixed work per call (#170)
-- Run in: Dashboard → SQL Editor → New query → Run  (after 043)
-- ----------------------------------------------------------------

-- Symptom (2026-12-19): browse_products fails with 57014 (statement
-- timeout) on every call. Reproduced over the REST API as anon: HTTP 500
-- after 3.2s, three calls out of three (anon's limit is 3s). It is the
-- unranked feed for signed-out visitors and the fallback for signed-in
-- users whenever rank_products_for_user fails, so both paths end up on
-- the "newest products" query.
--
-- Cause: `tablesample bernoulli (6)` picks rows one by one but still
-- reads every page of the products heap. 030 measured it at 53ms when
-- the catalog was 46k products. Measured in production on 2026-12-19
-- (EXPLAIN ANALYZE, as anon): the sample alone read all 27,086 heap pages
-- (212MB; 19,388 from disk) and took 2.37s, before fetching the 600 full
-- rows. The heap holds 194k rows, of which 123k are active and 71k are
-- removed (the duplicate cleanup marks rows removed; it doesn't delete
-- them), and every one of them is read. Vacuum is current (92% all-visible,
-- 1.3k dead rows), so this isn't bloat. The heap no longer stays in cache,
-- and a full read of it doesn't fit in anon's 3s. This is the same thing
-- 037/038 fixed for rank_products_for_user's own sample.
-- rank_products_for_user itself is fine: 1.1-1.5s for the users with the
-- most signal, and no 57014s from it in the last 24h of Postgres logs.
--
-- Fix: draw the candidates from sample_active_products (038), the same
-- fixed-size sample ranking uses. It reads a run of consecutive entries
-- of products_sample_cover_idx in hash(id) order from a random start, an
-- index-only read whose cost doesn't depend on catalog size. Hash order is
-- unrelated to brand or intake order, so the sample is spread across
-- brands like bernoulli. The rest is unchanged: at most p_per_brand per
-- brand, random order, p_limit rows, full rows fetched for those only.
--
-- 6,000 candidates is close to what bernoulli(6) gives today (~7,300 of
-- ~123k active). The size matters for brand balance: a brand reaches
-- the 8-per-brand cap once its expected share of the sample is 8, so
-- with 6,000 that's any brand over ~160 active products, as now.
--
-- Measured in production with this body, before applying: 0.67-1.15s
-- cold, 3.4k buffers instead of 27k. Most of that is the 600 full-row
-- reads, which bernoulli did too. Brand spread is unchanged: 204-210
-- brands per 600 rows, against 204-207 for the bernoulli version.
--
-- SECURITY DEFINER because sample_active_products isn't executable by
-- anon (038), and under RLS Postgres won't use its hashtext() index
-- condition anyway. The function returns only active products, the same
-- rows policy products_read exposes to everyone.

create or replace function public.browse_products(p_limit int default 600, p_per_brand int default 8)
returns table (
  id              text,
  brand_id        uuid,
  brand           text,
  name            text,
  price           numeric(10, 2),
  image           text,
  ratio           numeric(5, 3),
  url             text,
  category        text,
  styles          text[],
  description     text,
  source          text,
  external_handle text,
  status          text,
  first_seen_at   timestamptz,
  last_seen_at    timestamptz,
  price_history   jsonb,
  removed_at      timestamptz,
  created_at      timestamptz,
  search_keywords text[],
  images          text[],
  prices          jsonb,
  blurhash        text
)
language sql
volatile  -- random(); must not be treated as cacheable
security definer
set search_path = ''
as $$
  with picked as (
    select s.id from (
      select c.id, row_number() over (partition by c.brand_id order by random()) as brand_rank
      from public.sample_active_products(6000) c
    ) s
    where s.brand_rank <= p_per_brand
    order by random()
    limit p_limit
  )
  select
    pr.id, pr.brand_id, pr.brand, pr.name, pr.price, pr.image, pr.ratio, pr.url,
    pr.category, pr.styles, pr.description, pr.source, pr.external_handle, pr.status,
    pr.first_seen_at, pr.last_seen_at, pr.price_history, pr.removed_at, pr.created_at,
    pr.search_keywords, pr.images, pr.prices, pr.blurhash
  from picked
  join public.products pr on pr.id = picked.id
  where pr.status = 'active';
$$;

grant execute on function public.browse_products(int, int) to anon, authenticated, service_role;

notify pgrst, 'reload schema';

-- Benchmark: three calls as anon (limit 3000 ms), with the row and brand
-- counts each returns. Expect ~600 rows and well under 3000 ms.
create or replace function pg_temp.time_browse() returns table (ms int, products int, brands int)
language plpgsql as $b$
declare t0 timestamptz;
begin
  perform set_config('role', 'anon', true);
  t0 := clock_timestamp();
  select count(*), count(distinct b.brand_id) into products, brands from public.browse_products() b;
  ms := round(extract(epoch from clock_timestamp() - t0) * 1000);
  perform set_config('role', 'postgres', true);
  return next;
end $b$;

select * from pg_temp.time_browse()
union all select * from pg_temp.time_browse()
union all select * from pg_temp.time_browse();
