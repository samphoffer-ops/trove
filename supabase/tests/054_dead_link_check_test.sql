-- Behavior tests for 054_dead_link_check. Run with supabase/tests/run.sh.
\set ON_ERROR_STOP 1
-- One transaction, rolled back at the end, so other tests' data is untouched.
begin;

do $$ begin create schema tb; exception when duplicate_schema then null; end $$;
create or replace function tb.ok(name text, cond boolean) returns void language plpgsql as $$
begin
  raise notice '% %', case when cond then 'PASS' else 'FAIL' end, name;
end $$;

-- Only this test's brands count.
update public.brands set status = 'rejected' where status = 'approved';
insert into public.brands (name, domain, status) values
  ('Link A', 'a.link.test', 'approved'),
  ('Link B', 'b.link.test', 'approved'),
  ('Link C', 'c.link.test', 'pending_review');
insert into public.products (id, brand_id, brand, name, price, image, url, status)
select b.domain || '-' || i, b.id, b.name, 'Item ' || i, 10,
       'https://img.test/' || b.domain || i, 'https://' || b.domain || '/products/' || i, 'active'
from public.brands b cross join generate_series(1, 3) i
where b.domain like '%.link.test';

do $$
declare ids text[]; ids2 text[]; r record; n int;
begin
  select array_agg(id order by id) into ids from public.link_check_claim(15, 1);
  perform tb.ok('one never-checked product per approved brand (' || coalesce(array_length(ids, 1), 0) || ')',
    array_length(ids, 1) = 2
    and (select count(distinct brand_id) from public.products where id = any(ids)) = 2
    and not exists (select 1 from public.products p join public.brands b on b.id = p.brand_id
                    where p.id = any(ids) and b.status <> 'approved'));

  select array_agg(id order by id) into ids2 from public.link_check_claim(15, 1);
  perform tb.ok('a second call gets different products', not (ids2 && ids) and array_length(ids2, 1) = 2);

  select array_agg(id) into ids2 from public.link_check_claim(15, 2);
  perform tb.ok('per-brand cap of 2 gives the rest (2)', array_length(ids2, 1) = 2);
  perform tb.ok('nothing left to claim',
    not exists (select 1 from public.link_check_claim(15, 5)));

  -- Report: ids[1] dead, ids[2] ok.
  select * into r from public.link_check_report(jsonb_build_array(
    jsonb_build_object('id', ids[1], 'verdict', 'dead', 'page_status', 404, 'image_status', 200, 'reason', 'page 404'),
    jsonb_build_object('id', ids[2], 'verdict', 'ok', 'page_status', 200, 'image_status', 200)));
  perform tb.ok('report hid 1, restored 0', r.hidden = 1 and r.restored = 0);
  perform tb.ok('dead product is stale', (select status from public.products where id = ids[1]) = 'stale');
  perform tb.ok('dead is rechecked in a day, ok in a week',
    (select next_check_at between now() + interval '23 hours' and now() + interval '25 hours'
       from public.product_link_checks where product_id = ids[1])
    and (select next_check_at > now() + interval '6 days' from public.product_link_checks where product_id = ids[2]));
  perform tb.ok('dead_since set', (select dead_since is not null from public.product_link_checks where product_id = ids[1]));

  -- Unknown changes nothing.
  select * into r from public.link_check_report(jsonb_build_array(
    jsonb_build_object('id', ids[1], 'verdict', 'unknown', 'page_status', 429, 'reason', 'page 429')));
  perform tb.ok('unknown leaves it hidden', r.hidden = 0 and r.restored = 0
    and (select status from public.products where id = ids[1]) = 'stale');

  -- Due again: the stale product is claimed for a recheck and comes back.
  update public.product_link_checks set next_check_at = now() - interval '1 minute' where product_id = ids[1];
  perform tb.ok('stale product is rechecked when due',
    exists (select 1 from public.link_check_claim(15, 1) where id = ids[1]));
  select * into r from public.link_check_report(jsonb_build_array(
    jsonb_build_object('id', ids[1], 'verdict', 'ok', 'page_status', 200, 'image_status', 200)));
  perform tb.ok('working again: restored', r.restored = 1
    and (select status from public.products where id = ids[1]) = 'active'
    and (select dead_since is null from public.product_link_checks where product_id = ids[1]));

  -- Junk in the report is ignored.
  select * into r from public.link_check_report('[{"id":"nope","verdict":"dead"},{"id":"x","verdict":"bogus"}]');
  perform tb.ok('unknown ids and bad verdicts are ignored', r.hidden = 0);

  -- Archiving a product drops its check row (046 deletes from products).
  if to_regproc('public.archive_products') is not null then
    perform public.archive_products(array[ids[2]]);
    perform tb.ok('archived product loses its check row',
      not exists (select 1 from public.product_link_checks where product_id = ids[2]));
  end if;

  select count(*) into n from public.link_check_by_brand where domain like '%.link.test';
  perform tb.ok('per-brand view lists the 2 approved brands', n = 2);
end $$;

do $$
begin
  perform tb.ok('anon cannot claim', not has_function_privilege('anon', 'public.link_check_claim(int, int)', 'execute'));
  perform tb.ok('authenticated cannot report', not has_function_privilege('authenticated', 'public.link_check_report(jsonb)', 'execute'));
  perform tb.ok('anon cannot read checks', not has_table_privilege('anon', 'public.product_link_checks', 'select'));
  perform tb.ok('service_role can claim', has_function_privilege('service_role', 'public.link_check_claim(int, int)', 'execute'));
end $$;

rollback;
