-- Tests for 065_security_lockdown. Run with supabase/tests/run.sh.
\set ON_ERROR_STOP 1

create schema sl;
grant usage on schema sl to anon, authenticated;
create function sl.as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', coalesce(json_build_object('sub', uid)::text, ''), true);
  perform set_config('role', case when uid is null then 'anon' else 'authenticated' end, true);
end $$;
create function sl.ok(name text, cond boolean) returns void language plpgsql as $$
begin
  raise notice '% %', case when coalesce(cond, false) then 'PASS' else 'FAIL' end, name;
end $$;
create function sl.fails(name text, stmt text) returns void language plpgsql as $$
begin
  execute stmt;
  raise notice 'FAIL % (no error)', name;
exception when others then
  raise notice 'PASS % (%)', name, sqlerrm;
end $$;
create function sl.u(c text) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-0000000065' || c)::uuid
$$;
grant execute on all functions in schema sl to anon, authenticated;

-- Ada owns a board; Eve is an editor collaborator on it; Bob is a stranger.
insert into auth.users (id, email) values
  (sl.u('01'), 'ada@test.local'), (sl.u('02'), 'eve@test.local'), (sl.u('03'), 'bob@test.local');
insert into public.profiles (id, username, display_name, taste_brands, country)
values (sl.u('01'), 'ada_sl', 'Ada', '{secret-brand}', 'GB'),
       (sl.u('02'), 'eve_sl', 'Eve', '{}', null),
       (sl.u('03'), 'bob_sl', 'Bob', '{}', null)
on conflict (id) do update set username = excluded.username, display_name = excluded.display_name,
  taste_brands = excluded.taste_brands, country = excluded.country;
insert into public.boards (id, user_id, name, is_public) values (sl.u('10'), sl.u('01'), 'Ada board', true);
insert into public.board_collaborators (board_id, user_id, role, invited_by) values (sl.u('10'), sl.u('02'), 'editor', sl.u('01'));
insert into public.brands (id, name, domain, status) values (sl.u('20'), 'SL Brand', 'sl-brand.test', 'approved');
insert into public.brand_follows (user_id, brand_id) values (sl.u('01'), sl.u('20'));

begin;
-- Profiles: strangers and signed-out callers see the public card only.
select sl.as_user(null);
select sl.ok('anon reads public profile columns',
  (select username from public.profiles where id = sl.u('01')) = 'ada_sl');
select sl.fails('anon cannot read taste_brands',
  $q$select taste_brands from public.profiles where id = '00000000-0000-0000-0000-000000006501'$q$);
select sl.fails('anon cannot select * from profiles', $q$select * from public.profiles$q$);
select sl.fails('anon cannot call my_profile', $q$select * from public.my_profile()$q$);

select sl.as_user(sl.u('03'));
select sl.fails('another user cannot read country',
  $q$select country from public.profiles where id = '00000000-0000-0000-0000-000000006501'$q$);

-- The owner reads their whole row through my_profile, and only their own.
select sl.as_user(sl.u('01'));
select sl.ok('my_profile returns own private columns',
  (select taste_brands = '{secret-brand}' and country = 'GB' from public.my_profile()));
select sl.ok('my_profile returns one row', (select count(*) = 1 from public.my_profile()));
update public.profiles set country = 'US' where id = sl.u('01');
select sl.ok('owner can still update their profile', (select country = 'US' from public.my_profile()));
rollback;

begin;
-- Brand follows: hidden from anon, visible to signed-in people.
select sl.as_user(null);
select sl.ok('anon sees no brand follows', (select count(*) = 0 from public.brand_follows where brand_id = sl.u('20')));
select sl.as_user(sl.u('03'));
select sl.ok('signed-in user sees brand follows', (select count(*) = 1 from public.brand_follows where brand_id = sl.u('20')));
select sl.as_user(sl.u('01'));
insert into public.user_blocks (blocker_id, blocked_id) values (sl.u('01'), sl.u('03'));
select sl.as_user(sl.u('03'));
select sl.ok('blocked user sees no brand follows of the blocker',
  (select count(*) = 0 from public.brand_follows where brand_id = sl.u('20')));
rollback;

begin;
-- A board keeps its owner.
select sl.as_user(sl.u('02'));
do $$ begin
  update public.boards set user_id = '00000000-0000-0000-0000-000000006502' where id = '00000000-0000-0000-0000-000000006510';
exception when others then null;
end $$;
select sl.as_user(sl.u('01'));
select sl.ok('editor collaborator cannot take the board',
  (select user_id = sl.u('01') from public.boards where id = sl.u('10')));
select sl.as_user(sl.u('01'));
select sl.fails('owner cannot give the board away',
  $q$update public.boards set user_id = '00000000-0000-0000-0000-000000006503' where id = '00000000-0000-0000-0000-000000006510'$q$);
update public.boards set name = 'Renamed' where id = sl.u('10');
select sl.ok('owner can still rename', (select name = 'Renamed' from public.boards where id = sl.u('10')));
rollback;

begin;
-- Catalog tables: no client writes, whatever RLS says.
select sl.as_user(sl.u('01'));
select sl.fails('user cannot update a brand',
  $q$update public.brands set name = 'x' where id = '00000000-0000-0000-0000-000000006520'$q$);
select sl.fails('user cannot insert a product',
  $q$insert into public.products (id, brand_id, brand, name, price, image, url) values ('sl-p', '00000000-0000-0000-0000-000000006520', 'b', 'n', 1, 'i', 'u')$q$);
select sl.fails('user cannot truncate profiles', $q$truncate public.profiles cascade$q$);
select sl.ok('products still readable', has_table_privilege('authenticated', 'public.products', 'select'));
rollback;
