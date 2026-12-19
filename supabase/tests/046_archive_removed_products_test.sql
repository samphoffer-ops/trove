-- Behavior tests for 046_archive_removed_products. Run with supabase/tests/run.sh.
\set ON_ERROR_STOP 1

do $$ begin create schema tb; exception when duplicate_schema then null; end $$;
create or replace function tb.ok(name text, cond boolean) returns void language plpgsql as $$
begin
  raise notice '% %', case when cond then 'PASS' else 'FAIL' end, name;
end $$;

insert into public.brands (name, domain, status) values ('Archive Brand', 'archive.test', 'approved');

-- 5,000 removed rows (more than one batch) and 10 active ones.
insert into public.products (id, brand_id, brand, name, price, image, url, status, styles, removed_at)
select 'arch-' || i, b.id, b.name, 'Item ' || i, 10, 'https://img.test/a' || i, 'https://shop.test/a' || i,
       case when i <= 10 then 'active' else 'removed' end,
       '{minimal}', case when i > 10 then now() - interval '1 day' end
from public.brands b cross join generate_series(1, 5010) i
where b.domain = 'archive.test';

update public.products set embedding = array_fill(0.5, array[1024])::vector, blurhash = 'LKO2?U%2Tw=w'
where id = 'arch-11';

do $$
declare r record; active_before bigint; active_after bigint;
begin
  select count(*) into active_before from public.products where status = 'active';
  select * into r from public.archive_removed_products(1000, '1 hour');
  select count(*) into active_after from public.products where status = 'active';
  perform tb.ok('backfill reports nothing remaining (' || r.remaining || ')', r.remaining = 0);
  perform tb.ok('backfill moved at least the 5,000 test rows (' || r.moved || ')', r.moved >= 5000);
  perform tb.ok('no removed rows left in products',
    not exists (select 1 from public.products where status = 'removed'));
  perform tb.ok('active rows untouched', active_before = active_after);
  perform tb.ok('archived rows are in the archive, marked removed',
    (select count(*) from public.products_archive where id like 'arch-%' and status = 'removed') = 5000);
  perform tb.ok('archived row keeps its embedding',
    (select embedding is not null and embedding_bq is not null from public.products_archive where id = 'arch-11'));
end $$;

do $$
declare n int;
begin
  n := public.archive_products(array['arch-1', 'arch-2', 'not-a-product']);
  perform tb.ok('archive_products moves only existing ids (' || n || ')', n = 2);
  perform tb.ok('archive_products marks moved rows removed with a date',
    (select bool_and(status = 'removed' and removed_at is not null) from public.products_archive
     where id in ('arch-1', 'arch-2')));
  perform tb.ok('rerunning archive_products is a no-op', public.archive_products(array['arch-1']) = 0);
end $$;

-- A restocked product comes back through the refresh's upsert, which
-- sends no embedding, styles or blurhash.
insert into public.products (id, brand_id, brand, name, price, image, url, status, removed_at, blurhash)
select 'arch-11', b.id, b.name, 'Item 11', 12, 'https://img.test/a11', 'https://shop.test/a11', 'active', null, null
from public.brands b where b.domain = 'archive.test'
on conflict (id) do update set price = excluded.price, status = excluded.status;

do $$
declare p record;
begin
  select * into p from public.products where id = 'arch-11';
  perform tb.ok('restocked product is active again', p.status = 'active');
  perform tb.ok('restocked product left the archive',
    not exists (select 1 from public.products_archive where id = 'arch-11'));
  perform tb.ok('restocked product keeps its embedding', p.embedding is not null and p.embedding_bq is not null);
  perform tb.ok('restocked product keeps its styles', p.styles = '{minimal}');
  perform tb.ok('restocked product keeps its blurhash (same image)', p.blurhash = 'LKO2?U%2Tw=w');
  perform tb.ok('restocked product takes the new price', p.price = 12);
end $$;

do $$
begin
  perform set_config('role', 'anon', true);
  perform public.archive_products(array['arch-3']);
  perform set_config('role', 'postgres', true);
  raise notice 'FAIL anon cannot call archive_products';
exception when insufficient_privilege then
  perform set_config('role', 'postgres', true);
  raise notice 'PASS anon cannot call archive_products';
end $$;

do $$
declare n bigint;
begin
  perform set_config('role', 'authenticated', true);
  select count(*) into n from public.products_archive;
  perform set_config('role', 'postgres', true);
  perform tb.ok('authenticated sees no archived rows (' || n || ')', n = 0);
exception when insufficient_privilege then
  perform set_config('role', 'postgres', true);
  raise notice 'PASS authenticated cannot read products_archive';
end $$;
