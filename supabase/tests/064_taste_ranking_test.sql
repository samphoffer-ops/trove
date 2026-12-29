-- Behaviour tests for 064_taste_ranking. Run with supabase/tests/run.sh.
\set ON_ERROR_STOP 1

create schema tr;
grant usage on schema tr to anon, authenticated;
create function tr.ok(name text, cond boolean) returns void language plpgsql as $$
begin
  raise notice '% %', case when coalesce(cond, false) then 'PASS' else 'FAIL' end, name;
end $$;
grant execute on all functions in schema tr to anon, authenticated;

-- A 1024-d vector in one of two "styles": style 1 is positive on the first
-- half and negative on the second, style 2 the reverse, plus noise.
create function tr.vec(style int) returns vector language sql volatile as $$
  select ('[' || string_agg(
    ((case when (i <= 512) = (style = 1) then 1 else -1 end) + (random() - 0.5) * 3)::text, ',') || ']')::vector
  from generate_series(1, 1024) i
$$;

-- 35 brands: 1-20 men's, 21-30 women's, 31-35 unisex. Brand 1 is big
-- (600 products), the rest have 40. Odd products are style 1, even style 2,
-- and every 10th has no embedding. Brand 21-30 products are all style 1,
-- so a style-1 men's shopper would see them if the audience filter leaked.
insert into public.brands (name, domain, status, audience)
select 'Trb ' || b, 'tr' || b || '.test', 'approved',
       case when b <= 20 then 'mens' when b <= 30 then 'womens' else 'unisex' end
from generate_series(1, 35) b;

insert into public.products (id, brand_id, brand, name, price, image, url, status, category, embedding)
select 'tr' || br.n || '-' || i, br.id, br.name, 'Item ' || i, 10, 'https://img.test/' || i, 'https://shop.test/' || i,
       'active', case when i % 7 = 0 then 'home' else 'clothing' end,
       case when i % 10 = 0 then null
            when br.n between 21 and 30 or i % 2 = 1 then tr.vec(1)
            else tr.vec(2) end
from (select id, name, substring(name from 5)::int as n from public.brands where domain like 'tr%.test') br
cross join lateral generate_series(1, case when br.n = 1 then 600 else 40 end) i;

analyze public.products;

-- Users: a men's shopper who saved style-1 products, a second user, and a
-- new user whose only signal is onboarding answers.
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'a@test'),
  ('00000000-0000-0000-0000-0000000000a2', 'b@test'),
  ('00000000-0000-0000-0000-0000000000a3', 'c@test');
insert into public.profiles (id, username, shop_for) values
  ('00000000-0000-0000-0000-0000000000a1', 'tr_a', '{mens}'),
  ('00000000-0000-0000-0000-0000000000a2', 'tr_b', '{}'),
  ('00000000-0000-0000-0000-0000000000a3', 'tr_c', '{womens}')
on conflict (id) do update set shop_for = excluded.shop_for;

insert into public.boards (id, user_id, name)
values ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000a1', 'Saves');
insert into public.board_items (board_id, product_id, product_data)
select '00000000-0000-0000-0000-0000000000b1', 'tr' || b || '-' || i, '{}'
from generate_series(2, 6) b, generate_series(1, 9, 2) i;

-- User a: brand 7 dismissed twice (hard filter), brand 8 once (soft),
-- never-show "home".
insert into public.not_interested (user_id, product_id, brand) values
  ('00000000-0000-0000-0000-0000000000a1', 'tr7-1', 'Trb 7'),
  ('00000000-0000-0000-0000-0000000000a1', 'tr7-2', 'Trb 7'),
  ('00000000-0000-0000-0000-0000000000a1', 'tr8-2', 'Trb 8');
insert into public.taste_answers (user_id, never_show_categories)
values ('00000000-0000-0000-0000-0000000000a1', '{home}');

-- User c: onboarding only. Yes to style-1 picks, no to style-2 picks.
insert into public.taste_answers (user_id, onboarding_yes, onboarding_no) values
  ('00000000-0000-0000-0000-0000000000a3', '{tr21-1,tr22-3,tr23-5}', '{tr31-2,tr32-4}');

create function tr.as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function tr.reset() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '{}', true);
end $$;

create temp table feed_a as select * from public.rank_products_for_user('00000000-0000-0000-0000-0000000000a1') limit 0;
grant all on feed_a to authenticated;

do $$
declare n int; womens int; brand7 int; home int; ni int; style1 int; maxbrand int; brand1 int; noemb int;
begin
  perform tr.as_user('00000000-0000-0000-0000-0000000000a1');
  insert into feed_a select * from public.rank_products_for_user('00000000-0000-0000-0000-0000000000a1');
  perform tr.reset();
  select count(*) into n from feed_a;
  select count(*) into womens from feed_a f join public.brands b on b.id = f.brand_id where b.audience = 'womens';
  select count(*) into brand7 from feed_a where brand = 'Trb 7';
  select count(*) into home from feed_a where category = 'home';
  select count(*) into ni from feed_a where id in ('tr7-1', 'tr7-2', 'tr8-2');
  select count(*) into noemb from (select f.id from feed_a f join public.products p on p.id = f.id where p.embedding is null) x;
  select count(*) filter (where substring(id from '-(\d+)$')::int % 2 = 1) into style1
    from (select id from feed_a limit 100) top;
  select max(c) into maxbrand from (select count(*) c from (select brand from feed_a limit 100) t group by brand) x;
  select count(*) into brand1 from (select brand from feed_a limit 100) t where brand = 'Trb 1';
  perform tr.ok('returns 500 rows (' || n || ')', n = 500);
  perform tr.ok('no women''s brands for a men''s shopper (' || womens || ')', womens = 0);
  perform tr.ok('brand dismissed twice is gone (' || brand7 || ')', brand7 = 0);
  perform tr.ok('never-show category is gone (' || home || ')', home = 0);
  perform tr.ok('not-for-me products are gone (' || ni || ')', ni = 0);
  perform tr.ok('top 100 mostly matches taste (' || style1 || '/100 style 1)', style1 >= 75);
  select count(*) into noemb from (select f.id from (select id from feed_a limit 50) f
    join public.products p on p.id = f.id where p.embedding is null) x;
  perform tr.ok('few unembedded products near the top (' || noemb || '/50)', noemb <= 8);
  perform tr.ok('big brand does not flood the top 100 (' || brand1 || ')', brand1 <= 15);
  perform tr.ok('no brand over 15 of the top 100 (' || maxbrand || ')', maxbrand <= 15);
end $$;

-- Pools: about 80/10/10 in the first 500.
do $$
declare t int; a int; w int; maxtaste int; i record;
begin
  select * into i from public.rank_inputs_for_user('00000000-0000-0000-0000-0000000000a1');
  create temp table core_a as
  select f.*, p.brand_id from public.rank_feed_core(i.taste, i.negative, i.excluded_brand_ids, i.soft_brands, i.never_categories,
    i.never_styles, i.excluded_ids, i.tag_categories, i.tag_styles, i.tag_brands, 500) f
  join public.products p on p.id = f.id;
  select count(*) filter (where pool = 'taste'), count(*) filter (where pool = 'adjacent'), count(*) filter (where pool = 'wildcard')
    into t, a, w from core_a;
  select max(n) into maxtaste from (select count(*) n from core_a where pool = 'taste' group by brand_id) x;
  -- Only ~18 eligible brands here, so 12 each can't fill the taste pool:
  -- it tops up round-robin (each brand's 13th, 14th...) instead of
  -- handing the slots to wildcards, and still no brand dominates.
  perform tr.ok('pool shares ~80/10/10 (' || t || '/' || a || '/' || w || ')',
    t between 370 and 430 and a between 30 and 70 and w between 30 and 70);
  perform tr.ok('taste pool spread across brands (max ' || maxtaste || ' of one brand)', maxtaste <= 40);
  perform tr.ok('unembedded products only come in as wildcards',
    not exists (select 1 from core_a c join public.products p on p.id = c.id
                where p.embedding is null and c.pool <> 'wildcard'));
  perform tr.ok('twice-dismissed brand is excluded at brand level',
    (select id from public.brands where name = 'Trb 7') = any(i.excluded_brand_ids));
  perform tr.ok('once-dismissed brand is soft', i.soft_brands = '{Trb 8}');
end $$;

-- "Show me everything" lets women's brands back in.
update public.taste_answers set show_all_audiences = true where user_id = '00000000-0000-0000-0000-0000000000a1';
do $$
declare womens int;
begin
  perform tr.as_user('00000000-0000-0000-0000-0000000000a1');
  select count(*) into womens from public.rank_products_for_user('00000000-0000-0000-0000-0000000000a1') f
    join public.brands b on b.id = f.brand_id where b.audience = 'womens';
  perform tr.reset();
  perform tr.ok('show me everything brings women''s brands back (' || womens || ')', womens > 0);
end $$;

-- Onboarding-only user: yes picks seed the taste, so the top is style 1.
do $$
declare style1 int; mens int;
begin
  perform tr.as_user('00000000-0000-0000-0000-0000000000a3');
  select count(*) filter (where substring(f.id from '^tr(\d+)-')::int between 21 and 30
                             or substring(f.id from '-(\d+)$')::int % 2 = 1),
         count(*) filter (where b.audience = 'mens')
    into style1, mens
  from (select * from public.rank_products_for_user('00000000-0000-0000-0000-0000000000a3') limit 100) f
  join public.brands b on b.id = f.brand_id;
  perform tr.reset();
  perform tr.ok('onboarding yes picks seed the taste (' || style1 || '/100 style 1)', style1 >= 75);
  perform tr.ok('women''s shopper sees no men''s brands (' || mens || ')', mens = 0);
end $$;

-- No signals at all: still a full feed, from the sample.
do $$
declare n int;
begin
  perform tr.as_user('00000000-0000-0000-0000-0000000000a2');
  select count(*) into n from public.rank_products_for_user('00000000-0000-0000-0000-0000000000a2');
  perform tr.reset();
  perform tr.ok('user with no signals still gets a feed (' || n || ')', n >= 400);
end $$;

-- Someone else's feed is refused; internals aren't callable by clients.
do $$
begin
  perform tr.as_user('00000000-0000-0000-0000-0000000000a2');
  perform public.rank_products_for_user('00000000-0000-0000-0000-0000000000a1');
  perform tr.reset();
  raise notice 'FAIL another user''s feed is refused';
exception when insufficient_privilege then
  perform tr.reset();
  raise notice 'PASS another user''s feed is refused';
end $$;

do $$
begin
  perform tr.as_user('00000000-0000-0000-0000-0000000000a1');
  perform public.rank_inputs_for_user('00000000-0000-0000-0000-0000000000a1');
  perform tr.reset();
  raise notice 'FAIL clients cannot call rank_inputs_for_user';
exception when insufficient_privilege then
  perform tr.reset();
  raise notice 'PASS clients cannot call rank_inputs_for_user';
end $$;

do $$
begin
  perform tr.as_user('00000000-0000-0000-0000-0000000000a1');
  perform * from public.taste_answers where user_id = '00000000-0000-0000-0000-0000000000a3';
  perform tr.ok('taste answers are private', not found);
  perform tr.reset();
end $$;
