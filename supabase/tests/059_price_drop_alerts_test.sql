-- Behavior tests for 059_price_drop_alerts. Run with supabase/tests/run.sh.
\set ON_ERROR_STOP 1

create schema p59;
grant usage on schema p59 to anon, authenticated, service_role;
create function p59.as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', coalesce(json_build_object('sub', uid)::text, ''), true);
  perform set_config('role', case when uid is null then 'anon' else 'authenticated' end, true);
end $$;
create function p59.as_service() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
  perform set_config('role', 'service_role', true);
end $$;
create function p59.as_admin() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
end $$;
create function p59.ok(name text, cond boolean) returns void language plpgsql as $$
begin
  raise notice '% %', case when coalesce(cond, false) then 'PASS' else 'FAIL' end, name;
end $$;
create function p59.fails(name text, stmt text) returns void language plpgsql as $$
begin
  execute stmt;
  raise notice 'FAIL % (no error)', name;
exception when others then
  raise notice 'PASS % (%)', name, sqlerrm;
end $$;
create function p59.u(c text) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-0000000059' || c)::uuid
$$;
grant execute on all functions in schema p59 to anon, authenticated, service_role;

-- Fixtures: Ada saved the coat, the shirt and the scarf; Ben saved the coat
-- twice (two boards); Cy saved nothing. The scarf is from a UK store.
insert into auth.users (id, email) values
  (p59.u('a1'), 'ada@pd59.test'), (p59.u('b2'), 'ben@pd59.test'), (p59.u('c3'), 'cy@pd59.test');
insert into public.profiles (id, username) values
  (p59.u('a1'), 'ada59'), (p59.u('b2'), 'ben59'), (p59.u('c3'), 'cy59')
on conflict (id) do update set username = excluded.username;

insert into public.brands (name, domain, status) values ('PD Brand', 'pd59.test', 'approved');
insert into public.products (id, brand_id, brand, name, price, prices, image, url, status, styles)
select v.id, b.id, b.name, v.name, v.price, v.prices::jsonb, 'https://img.test/' || v.id, 'https://shop.test/' || v.id, 'active', '{minimal}'
from public.brands b,
     (values ('pd-coat',  'Chore Coat', 200.00, '{"USD":200}'),
             ('pd-shirt', 'Oxford',     100.00, '{"USD":100}'),
             ('pd-scarf', 'Scarf',       63.00, '{"USD":63,"GBP":50}'),
             ('pd-hat',   'Cap',         40.00, '{"USD":40}')) v(id, name, price, prices)
where b.domain = 'pd59.test';

do $$
declare ba uuid; bb1 uuid; bb2 uuid;
begin
  insert into boards (user_id, name) values (p59.u('a1'), 'Ada board') returning id into ba;
  insert into boards (user_id, name) values (p59.u('b2'), 'Ben one') returning id into bb1;
  insert into boards (user_id, name) values (p59.u('b2'), 'Ben two') returning id into bb2;
  insert into board_items (board_id, product_id, product_data) values
    (ba, 'pd-coat', '{}'), (ba, 'pd-shirt', '{}'), (ba, 'pd-scarf', '{}'),
    (bb1, 'pd-coat', '{}'), (bb2, 'pd-coat', '{}');
end $$;

-- ---------------------------------------------------------------- detecting
do $$ begin
  update products set price = 140, prices = '{"USD":140}' where id = 'pd-coat';   -- 30% off
  update products set price = 98,  prices = '{"USD":98}'  where id = 'pd-shirt';  -- 2%: noise
  update products set price = 61,  prices = '{"USD":61,"GBP":50}' where id = 'pd-scarf'; -- FX only
  update products set price = 20,  prices = '{"USD":20}'  where id = 'pd-hat';    -- nobody saved it
  perform p59.ok('detect: a 30% drop is noted', exists (select 1 from price_drops where product_id = 'pd-coat'));
  perform p59.ok('detect: a 2% drop is not', not exists (select 1 from price_drops where product_id = 'pd-shirt'));
  perform p59.ok('detect: an exchange-rate change is not',
    not exists (select 1 from price_drops where product_id = 'pd-scarf'));
  perform p59.ok('detect: unsaved products are noted too (cheap; nobody is told)',
    exists (select 1 from price_drops where product_id = 'pd-hat'));
  update products set name = 'Chore Coat' where id = 'pd-coat';
  perform p59.ok('detect: other edits add nothing', (select count(*) from price_drops where product_id = 'pd-coat') = 1);
end $$;

-- ---------------------------------------------------------------- access
do $$ begin
  perform p59.as_user(p59.u('a1'));
  perform p59.fails('access: users cannot read drops', 'select count(*) from price_drops');
  perform p59.fails('access: users cannot run the notifier', 'select * from price_drop_notifications()');
end $$;

-- ---------------------------------------------------------------- notifying
do $$
declare r record; n int;
begin
  perform p59.as_service();
  create temp table got on commit drop as select * from price_drop_notifications();
  perform p59.ok('notify: one line per person (Ada, Ben)', (select count(*) from got) = 2);
  select * into r from got where user_id = p59.u('b2');
  perform p59.ok('notify: Ben once, though he saved it twice', r.products = 1 and r.product_id = 'pd-coat');
  perform p59.ok('notify: percent off', r.percent_off = 30);
  perform p59.ok('notify: names the piece and brand', r.product_name = 'Chore Coat' and r.brand = 'PD Brand');
  perform p59.ok('notify: Cy is not told', not exists (select 1 from got where user_id = p59.u('c3')));
  select count(*) into n from price_drop_notifications();
  perform p59.ok('notify: running again tells nobody again', n = 0);
end $$;

-- A bounce: back up, then down to the same price. Nobody hears twice.
do $$
declare n int;
begin
  perform p59.as_admin();
  update products set price = 200, prices = '{"USD":200}' where id = 'pd-coat';
  update products set price = 140, prices = '{"USD":140}' where id = 'pd-coat';
  perform p59.as_service();
  select count(*) into n from price_drop_notifications();
  perform p59.ok('bounce: the same low again is not news', n = 0);

  perform p59.as_admin();
  update products set price = 100, prices = '{"USD":100}' where id = 'pd-coat';
  update products set price = 80,  prices = '{"USD":80}'  where id = 'pd-shirt';
  perform p59.as_service();
  create temp table again on commit drop as select * from price_drop_notifications();
  perform p59.ok('new low: both savers hear about it', (select count(*) from again) = 2);
  perform p59.ok('several drops: Ada gets one line counting two pieces',
    (select products from again where user_id = p59.u('a1')) = 2);
  -- Coat: 140 → 100 since the last run (29%); shirt: 98 → 80 (18%).
  perform p59.ok('several drops: the biggest drop is named',
    (select product_id || ' ' || percent_off from again where user_id = p59.u('a1')) = 'pd-coat 29');
end $$;

-- Back up before the daily run: no alert.
do $$
declare n int;
begin
  perform p59.as_admin();
  update products set price = 30, prices = '{"USD":30}' where id = 'pd-hat';
  update products set price = 50, prices = '{"USD":50,"GBP":40}' where id = 'pd-scarf';
  update products set price = 63, prices = '{"USD":63,"GBP":50}' where id = 'pd-scarf';
  perform p59.as_service();
  select count(*) into n from price_drop_notifications();
  perform p59.ok('recovered: a drop undone before the run tells nobody', n = 0);
  perform p59.as_admin();
  perform p59.ok('gbp: a drop in the store''s own currency is noted',
    exists (select 1 from price_drops where product_id = 'pd-scarf' and currency = 'GBP'));
end $$;
