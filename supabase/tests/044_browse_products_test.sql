-- Behavior tests for 044_browse_products_fixed_cost. Run with supabase/tests/run.sh.
\set ON_ERROR_STOP 1

create schema tb;
grant usage on schema tb to anon, authenticated;
create function tb.ok(name text, cond boolean) returns void language plpgsql as $$
begin
  raise notice '% %', case when cond then 'PASS' else 'FAIL' end, name;
end $$;
grant execute on all functions in schema tb to anon, authenticated;

-- 30 brands: brand 1 has 3,000 active products, brands 2-30 have 40 each,
-- and every brand has 20 removed products.
insert into public.brands (name, domain, status)
select 'Brand ' || b, 'brand' || b || '.test', 'approved' from generate_series(1, 30) b;

insert into public.products (id, brand_id, brand, name, price, image, url, status)
select 'p' || br.n || '-' || i, br.id, br.name, 'Item ' || i, 10, 'https://img.test/' || i, 'https://shop.test/' || i,
       case when i <= case when br.n = 1 then 3000 else 40 end then 'active' else 'removed' end
from (select id, name, substring(name from 7)::int as n from public.brands where domain like 'brand%.test') br
cross join lateral generate_series(1, case when br.n = 1 then 3020 else 60 end) i;

analyze public.products;

do $$
declare n int; nb int; maxper int; inactive int;
begin
  perform set_config('role', 'anon', true);
  select count(*), count(distinct brand_id) into n, nb from public.browse_products();
  select max(c) into maxper from (select count(*) c from public.browse_products() group by brand_id) x;
  select count(*) into inactive from public.browse_products() where status <> 'active';
  perform set_config('role', 'postgres', true);
  -- Few brands × 8 cap stays below the 600 limit, so the cap decides the count.
  perform tb.ok('anon can call browse_products and gets rows (' || n || ')', n > 0);
  perform tb.ok('at most 8 per brand (max ' || maxper || ')', maxper <= 8);
  perform tb.ok('only active products', inactive = 0);
  perform tb.ok('spread across brands (' || nb || ' brands)', nb >= 25);
end $$;

do $$
declare n int;
begin
  perform set_config('role', 'anon', true);
  select count(*) into n from public.browse_products(50, 2);
  perform set_config('role', 'postgres', true);
  perform tb.ok('p_limit is respected (' || n || ')', n = 50);
end $$;

do $$
begin
  perform set_config('role', 'anon', true);
  perform public.sample_active_products(10);
  perform set_config('role', 'postgres', true);
  raise notice 'FAIL anon still cannot call sample_active_products directly';
exception when insufficient_privilege then
  perform set_config('role', 'postgres', true);
  raise notice 'PASS anon still cannot call sample_active_products directly';
end $$;
