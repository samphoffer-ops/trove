-- ----------------------------------------------------------------
-- Trove – finish the embedding backfill; rank unembedded products lower (#216)
-- Run in: Dashboard → SQL Editor → New query → Run  (after 061)
-- Then the backfill-embeddings workflow (catalog-intake, deployed from
-- main) fills in the missing embeddings.
-- ----------------------------------------------------------------

-- On 2026-12-28 only 27,362 of 118,994 active products had an embedding.
-- The every-20-minutes backfill ran on Voyage's free tier (3 requests and
-- 10k tokens a minute): most of its 20-text calls came back 429, it gave up
-- after 40 failures, and it embedded a few dozen products a run while
-- full-catalog intake added thousands. A card is now on file with Voyage,
-- so a call can carry up to 1,000 texts / 120k tokens.

-- 1. The backfill's queue: active products without an embedding. Partial,
--    so it starts at ~92k entries and shrinks as rows are written. Before
--    this, every call scanned products for `embedding is null`, including
--    the archived rows. Built in a few seconds on Small; writes to
--    products wait for that long.
create index if not exists products_embedding_todo_idx
  on public.products (id) where embedding is null and status = 'active';

-- 2. Bulk write: parallel arrays of product ids and vector literals
--    ('[0.1,0.2,...]'), one statement per chunk of ~50 rows instead of
--    one request per row. Each written row goes into both HNSW indexes
--    (products_embedding_half_idx, products_embedding_bq_idx via the
--    embedding_bq trigger), so the edge function keeps chunks small.
--    Only fills rows that are still empty, so it can't overwrite anything.
--    Service role only.
create or replace function public.set_product_embeddings(p_ids text[], p_vectors text[])
returns int
language sql
as $$
  with updated as (
    update public.products p set embedding = u.v::vector(1024)
    from unnest(p_ids, p_vectors) as u(id, v)
    where p.id = u.id and p.embedding is null
    returning 1
  )
  select count(*)::int from updated;
$$;

revoke execute on function public.set_product_embeddings(text[], text[]) from public, anon, authenticated;
grant execute on function public.set_product_embeddings(text[], text[]) to service_role;

-- 3. rank_products_for_user: a candidate without an embedding scored 0 on
--    closeness, slightly better than any real match (whose score is minus
--    its distance). It now scores -1, the distance of an unrelated
--    (orthogonal) product, so it ranks below products that can be matched
--    (docs/ranking-plan.md step 0.0). Only when the user has a taste
--    vector; with none, every candidate still scores 0. Body is 040's,
--    unchanged apart from that; same signature, so no drop.
--    browse_products (044) has no taste score, so it's unchanged.
create or replace function public.rank_products_for_user(p_user_id uuid, p_limit int default 500)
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
language plpgsql
volatile  -- random(); was mislabelled stable
as $$
declare
  taste_vector          vector(1024);
  v_taste_bq            bit(1024);
  v_shop_for            text[];
  v_taste_categories    text[];
  v_taste_brands        text[];
  v_taste_styles        text[];
  v_ni_brands           text[];
  v_excluded_brand_ids  uuid[];
  v_nearest             text[];
  -- Fixed, so per-call work doesn't grow with the catalog (see top of file).
  c_sample_size constant int := 2000;
begin
  -- `prof.` qualification is required, not stylistic: RETURNS TABLE makes
  -- each output column (id, brand, name, ...) an implicit PL/pgSQL variable
  -- in scope for the whole function body, so a bare `id` here is ambiguous
  -- between that variable and profiles.id.
  select prof.shop_for, prof.taste_categories, prof.taste_brands, prof.taste_styles
    into v_shop_for, v_taste_categories, v_taste_brands, v_taste_styles
  from public.profiles prof where prof.id = p_user_id;

  select array_agg(ni.brand) into v_ni_brands
  from public.not_interested ni where ni.user_id = p_user_id;

  if v_shop_for is not null and array_length(v_shop_for, 1) > 0 then
    select array_agg(b2.id) into v_excluded_brand_ids
    from public.brands b2
    where b2.audience is not null and b2.audience <> 'unisex'
      and not (b2.audience = any(v_shop_for));
  end if;

  -- Unchanged from 030: the taste vector is averaged at full precision
  -- (~400 embeddings at most), then quantized once.
  with weighted_signals as (
    select bi.product_id
    from public.board_items bi
    join public.boards b on b.id = bi.board_id
    cross join generate_series(1, 6)
    where b.user_id = p_user_id and bi.purchased_at is not null
    union all
    select bi.product_id
    from public.board_items bi
    join public.boards b on b.id = bi.board_id
    cross join generate_series(1, 2)
    where b.user_id = p_user_id and bi.purchased_at is null
    union all
    -- A followed brand contributes its 25 newest products, not its whole
    -- catalog: with full catalogs one follow can mean 1,000+ embeddings
    -- to average (Drake's is 1,380), which is what made this time out.
    select pr.id
    from public.brand_follows bf
    cross join lateral (
      select p2.id from public.products p2
      where p2.brand_id = bf.brand_id and p2.status = 'active' and p2.embedding is not null
      order by p2.created_at desc
      limit 25
    ) pr
    cross join generate_series(1, 3)
    where bf.user_id = p_user_id
    union all
    -- Most recent 300 views — plenty of signal, bounded cost.
    select pv.product_id
    from (
      select product_id from public.product_views
      where user_id = p_user_id
      order by viewed_at desc nulls last
      limit 300
    ) pv
  )
  select avg(p.embedding) into taste_vector
  from weighted_signals ws
  join public.products p on p.id = ws.product_id
  where p.embedding is not null;


  -- Nearest 150 via products_embedding_bq_idx. ef_search is set at runtime,
  -- transaction-local: Supabase refuses it as a function SET clause. If
  -- it's refused here too, carry on with the default (40 candidates).
  if taste_vector is not null then
    v_taste_bq := binary_quantize(taste_vector)::bit(1024);
    begin
      perform set_config('hnsw.ef_search', '150', true);
    exception when others then
      null;
    end;
    select array_agg(nn.id) into v_nearest
    from (
      select pn.id from public.products pn
      where pn.status = 'active'
      order by pn.embedding_bq <~> v_taste_bq
      limit 150
    ) nn;
  end if;

  return query
  with candidates as (
    -- The 150 nearest (their heap pages were just read by the HNSW scan)
    -- plus the 2,000-product sample (index-only), deduplicated by id.
    select distinct on (c.id) c.*
    from (
      select pr.id, pr.brand_id, pr.brand, pr.category, pr.styles, pr.embedding_bq
      from public.products pr
      where pr.id = any(coalesce(v_nearest, '{}'::text[])) and pr.status = 'active'
      union all
      select s.id, s.brand_id, s.brand, s.category, s.styles, s.embedding_bq
      from public.sample_active_products(c_sample_size) s
    ) c
  ),
  picked as (
    select
      cand.id,
      -ln(random()) / greatest(exp((
        -- Hamming distance on the cosine-distance scale (see 032). No
        -- embedding: -1, below real matches (062).
        case
          when v_taste_bq is null then 0
          when cand.embedding_bq is null then -1
          else -(1 - cos(pi() * (cand.embedding_bq <~> v_taste_bq) / 1024))
        end
        + case when
            cand.category = any(v_taste_categories)
            or lower(regexp_replace(cand.brand, '[^a-zA-Z0-9]+', '-', 'g')) = any(v_taste_brands)
            or cand.styles && v_taste_styles
          then 1 else 0 end
        + case when cand.brand_id = any(v_excluded_brand_ids) then -2 else 0 end
        + case when cand.brand = any(v_ni_brands) then -3 else 0 end
      ) / 4.0), 0.001) as sort_key
    from candidates cand
    where cand.id not in (select product_id from public.not_interested where user_id = p_user_id)
    order by sort_key asc
    limit p_limit
  )
  -- Full rows for the final p_limit only, kept in ranked order.
  select
    pr.id, pr.brand_id, pr.brand, pr.name, pr.price, pr.image, pr.ratio, pr.url,
    pr.category, pr.styles, pr.description, pr.source, pr.external_handle, pr.status,
    pr.first_seen_at, pr.last_seen_at, pr.price_history, pr.removed_at, pr.created_at,
    pr.search_keywords, pr.images, pr.prices, pr.blurhash
  from picked
  join public.products pr on pr.id = picked.id
  order by picked.sort_key asc;
end;
$$;

notify pgrst, 'reload schema';

-- Read-only check: the queue index and the write function exist, the
-- ranking change is live, and coverage of the active catalog.
select
  (select count(*) from pg_indexes where indexname = 'products_embedding_todo_idx') as todo_index,
  (select count(*) from pg_proc where proname = 'set_product_embeddings') as write_fn,
  (select position('when cand.embedding_bq is null then -1' in prosrc) > 0
     from pg_proc where proname = 'rank_products_for_user') as rank_penalty,
  count(*) filter (where embedding is not null) as embedded,
  count(*) as active,
  round(100.0 * count(*) filter (where embedding is not null) / nullif(count(*), 0), 1) as pct
from public.products where status = 'active';
