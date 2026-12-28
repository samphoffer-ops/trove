-- Behavior tests for 061_link_check_queue. Run with supabase/tests/run.sh.
\set ON_ERROR_STOP 1
begin;

do $$ begin create schema tb; exception when duplicate_schema then null; end $$;
create or replace function tb.ok(name text, cond boolean) returns void language plpgsql as $$
begin
  raise notice '% %', case when cond then 'PASS' else 'FAIL' end, name;
end $$;

update public.brands set status = 'rejected' where status = 'approved';
insert into public.brands (name, domain, status) values ('Queue A', 'a.queue.test', 'approved');

do $$
declare b uuid := (select id from public.brands where domain = 'a.queue.test');
declare ids text[];
begin
  insert into public.products (id, brand_id, brand, name, price, image, url, status) values
    ('q1', b, 'Queue A', 'One',   10, 'https://img.test/q1', 'https://a.queue.test/products/1', 'active'),
    ('q2', b, 'Queue A', 'Two',   10, 'https://img.test/q2', 'https://a.queue.test/products/2', 'active'),
    ('q3', b, 'Queue A', 'Three', 10, 'https://img.test/q3', 'https://a.queue.test/products/3', 'stale');

  perform tb.ok('a new active product is queued with its brand, due now',
    (select brand_id = b and next_check_at <= now() and checked_at is null
       from public.product_link_checks where product_id = 'q1'));
  perform tb.ok('a product inserted as non-active is not queued',
    not exists (select 1 from public.product_link_checks where product_id = 'q3'));

  -- q1 checked ok (due in a week), q2 dead (due tomorrow).
  perform public.link_check_report(jsonb_build_array(
    jsonb_build_object('id', 'q1', 'verdict', 'ok', 'page_status', 200, 'image_status', 200),
    jsonb_build_object('id', 'q2', 'verdict', 'dead', 'page_status', 404, 'image_status', 200, 'reason', 'page 404')));
  perform tb.ok('not due: nothing to claim', not exists (select 1 from public.link_check_claim(15, 5)));

  update public.products set price = 12 where id = 'q1';
  perform tb.ok('an update that leaves the links alone keeps the schedule',
    (select next_check_at > now() + interval '6 days' from public.product_link_checks where product_id = 'q1'));

  update public.products set url = 'https://a.queue.test/products/1-new' where id = 'q1';
  perform tb.ok('a changed page URL is due at once',
    (select next_check_at <= now() from public.product_link_checks where product_id = 'q1'));
  select array_agg(id || ' ' || url) into ids from public.link_check_claim(15, 5);
  perform tb.ok('and is claimed with its new URL', ids = array['q1 https://a.queue.test/products/1-new']);

  -- A stale product made active again (the refresh found a new image) is rechecked.
  update public.products set status = 'active' where id = 'q3';
  perform tb.ok('a product that becomes active is queued',
    exists (select 1 from public.product_link_checks where product_id = 'q3' and next_check_at <= now()));

  -- Dead rows due at -infinity come before ordinary due rechecks.
  update public.product_link_checks set next_check_at = now() - interval '1 day', claimed_at = null where product_id in ('q1', 'q3');
  update public.product_link_checks set next_check_at = '-infinity' where product_id = 'q2';
  perform tb.ok('the most overdue row is claimed first',
    (select array_agg(id) from public.link_check_claim(15, 1)) = array['q2']);

  perform tb.ok('the per-brand view counts only checked rows',
    (select checked from public.link_check_by_brand where domain = 'a.queue.test') = 2);
end $$;

do $$
begin
  perform tb.ok('anon cannot call the enqueue trigger function',
    not has_function_privilege('anon', 'public.link_check_enqueue()', 'execute'));
end $$;

rollback;
