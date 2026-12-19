-- ----------------------------------------------------------------
-- #170 diagnostic: browse_products 57014 timeouts, and whether
-- rank_products_for_user times out as well.
-- READ-ONLY. Run in: Dashboard → SQL Editor → New query → Run.
-- Each numbered block is its own query (the editor shows only the last
-- result), so select one block at a time and run it.
-- ----------------------------------------------------------------

-- 1. Size, dead rows, visibility map and vacuum history for products.
select c.relpages, c.relallvisible,
       round(100.0 * c.relallvisible / greatest(c.relpages, 1), 1) as pct_all_visible,
       pg_size_pretty(pg_relation_size(c.oid)) as heap,
       pg_size_pretty(pg_total_relation_size(c.oid)) as total,
       s.n_live_tup, s.n_dead_tup, s.n_mod_since_analyze,
       s.last_vacuum, s.last_autovacuum, s.last_analyze, s.last_autoanalyze
from pg_class c join pg_stat_user_tables s on s.relid = c.oid
where c.oid = 'public.products'::regclass;

-- 2. Rows by status, and role timeouts.
select status, count(*) from public.products group by status
union all
select 'role ' || rolname || ' ' || coalesce(array_to_string(rolconfig, ','), ''), null
from pg_roles where rolname in ('anon', 'authenticated');

-- 3. browse_products' body as anon (bernoulli 6% over the whole heap).
create or replace function pg_temp.explain_browse() returns setof text
language plpgsql as $b$
declare r text;
begin
  perform set_config('role', 'anon', true);
  for r in execute
    'explain (analyze, buffers)
     select s.id from (
       select ps.id, row_number() over (partition by ps.brand_id order by random()) as brand_rank
       from public.products ps tablesample bernoulli (6)
       where ps.status = ''active''
     ) s
     where s.brand_rank <= 8
     order by random()
     limit 600' loop
    return next r;
  end loop;
  perform set_config('role', 'postgres', true);
end $b$;
select * from pg_temp.explain_browse();

-- 4. rank_products_for_user as `authenticated`, the way the app calls it,
--    for the three users with the most taste signal (8000 ms is the limit).
create or replace function pg_temp.time_rank(uid uuid) returns int
language plpgsql as $b$
declare t0 timestamptz; n int;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', uid::text, true);
  perform set_config('role', 'authenticated', true);
  t0 := clock_timestamp();
  select count(*) into n from public.rank_products_for_user(uid);
  perform set_config('role', 'postgres', true);
  return round(extract(epoch from clock_timestamp() - t0) * 1000);
end $b$;

select s.user_id, s.signals, pg_temp.time_rank(s.user_id) as ms
from (
  select user_id, count(*) as signals from (
    select b.user_id from public.board_items bi join public.boards b on b.id = bi.board_id
    union all select user_id from public.brand_follows
    union all select user_id from public.product_views
  ) x group by user_id order by count(*) desc limit 3
) s;
