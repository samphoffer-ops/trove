-- ----------------------------------------------------------------
-- Trove – finish the embedding backfill (#216)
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

notify pgrst, 'reload schema';

-- Read-only check: the queue index and the write function exist, and
-- coverage of the active catalog.
select
  (select count(*) from pg_indexes where indexname = 'products_embedding_todo_idx') as todo_index,
  (select count(*) from pg_proc where proname = 'set_product_embeddings') as write_fn,
  count(*) filter (where embedding is not null) as embedded,
  count(*) as active,
  round(100.0 * count(*) filter (where embedding is not null) / nullif(count(*), 0), 1) as pct
from public.products where status = 'active';
