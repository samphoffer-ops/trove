-- Behavior tests for 057_following_feed. Run with supabase/tests/run.sh.
\set ON_ERROR_STOP 1

create schema ff;
grant usage on schema ff to anon, authenticated;
create function ff.as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', coalesce(json_build_object('sub', uid)::text, '{}'), true);
  perform set_config('role', case when uid is null then 'anon' else 'authenticated' end, true);
end $$;
create function ff.ok(name text, cond boolean) returns void language plpgsql as $$
begin
  raise notice '% %', case when coalesce(cond, false) then 'PASS' else 'FAIL' end, name;
end $$;
create function ff.u(c text) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-0000000008' || c)::uuid
$$;
grant execute on all functions in schema ff to anon, authenticated;

-- Me follows Ana and Ben; Ben blocks Me afterwards. Cat is not followed.
insert into auth.users (id, email) values
  (ff.u('01'), 'ff-me@test.local'), (ff.u('02'), 'ff-ana@test.local'),
  (ff.u('03'), 'ff-ben@test.local'), (ff.u('04'), 'ff-cat@test.local');
insert into public.profiles (id, username, display_name)
values (ff.u('01'), 'ffme', 'Me'), (ff.u('02'), 'ffana', 'Ana'), (ff.u('03'), 'ffben', 'Ben'), (ff.u('04'), 'ffcat', 'Cat')
on conflict (id) do update set username = excluded.username;
insert into public.follows (follower_id, following_id) values
  (ff.u('01'), ff.u('02')), (ff.u('01'), ff.u('03'));

insert into public.boards (id, user_id, name, is_public, created_at) values
  (ff.u('a1'), ff.u('02'), 'Linen',   true,  now() - interval '3 hours'),
  (ff.u('a2'), ff.u('02'), 'Secret',  false, now() - interval '2 hours'),
  (ff.u('a3'), ff.u('02'), 'Empty',   true,  now() - interval '1 hour'),
  (ff.u('b1'), ff.u('03'), 'Ben''s',  true,  now() - interval '3 hours'),
  (ff.u('c1'), ff.u('04'), 'Cat''s',  true,  now() - interval '3 hours');
insert into public.board_items (board_id, product_id, product_data, created_at) values
  (ff.u('a1'), 'l1', '{"id":"l1","name":"Shirt","image":"https://img.test/l1"}', now() - interval '150 minutes'),
  (ff.u('a1'), 'l2', '{"id":"l2","name":"Trouser","image":"https://img.test/l2"}', now() - interval '10 minutes'),
  (ff.u('a1'), 'l3', '{"id":"l3","name":"No image"}', now() - interval '5 minutes'),
  (ff.u('a2'), 's1', '{"id":"s1","name":"Hidden","image":"https://img.test/s1"}', now() - interval '20 minutes'),
  (ff.u('b1'), 'b1', '{"id":"b1","name":"Boot","image":"https://img.test/b1"}', now() - interval '30 minutes'),
  (ff.u('c1'), 'c1', '{"id":"c1","name":"Cap","image":"https://img.test/c1"}', now() - interval '1 minute');

do $$ declare n int; begin
  perform ff.as_user(ff.u('01'));
  perform ff.ok('feed: saves from people I follow, newest first',
    (select array_agg(product_id order by at desc) filter (where kind = 'save') from following_feed()) = array['l2', 'b1', 'l1']);
  perform ff.ok('feed: no private board saves', not exists (select 1 from following_feed() where product_id = 's1' or board_name = 'Secret'));
  perform ff.ok('feed: nobody I don''t follow', not exists (select 1 from following_feed() where actor_username = 'ffcat'));
  perform ff.ok('feed: no saves without an image', not exists (select 1 from following_feed() where product_id = 'l3'));
  perform ff.ok('feed: new boards with images only (Linen, Ben''s)',
    (select array_agg(board_name order by board_name) from following_feed() where kind = 'board') = array['Ben''s', 'Linen']);
  perform ff.ok('feed: board event has covers and the full count',
    (select jsonb_array_length(covers) = 2 and item_count = 3 from following_feed() where kind = 'board' and board_name = 'Linen'));
  perform ff.ok('feed: actor fields filled', (select bool_and(actor_username is not null and actor_id is not null) from following_feed()));
  perform ff.ok('feed: product snapshot included', (select product->>'name' from following_feed() where product_id = 'l2') = 'Trouser');
  perform ff.ok('feed: limit', (select count(*) from following_feed(2)) = 2);
  perform ff.ok('feed: paging with p_before', (select count(*) from following_feed(30, now() - interval '100 minutes')) = 3);
end $$;

-- Ana makes Linen private: its saves and board leave the feed.
do $$ begin perform set_config('request.jwt.claims', '{}', true); update public.boards set is_public = false where id = ff.u('a1'); end $$;
do $$ begin
  perform ff.as_user(ff.u('01'));
  perform ff.ok('privacy: private board drops out at once', not exists (select 1 from following_feed() where board_name = 'Linen'));
end $$;
do $$ begin perform set_config('request.jwt.claims', '{}', true); update public.boards set is_public = true where id = ff.u('a1'); end $$;

-- A block: a leftover follow row (block_user would delete it) still shows nothing.
insert into public.user_blocks (blocker_id, blocked_id) values (ff.u('03'), ff.u('01'));
do $$ begin
  perform ff.as_user(ff.u('01'));
  perform ff.ok('block: nothing from someone who blocked me', not exists (select 1 from following_feed() where actor_username = 'ffben'));
  perform ff.ok('block: others still there', exists (select 1 from following_feed() where actor_username = 'ffana'));
end $$;

do $$ begin
  perform ff.as_user(ff.u('04'));
  perform ff.ok('empty: following nobody gives no rows', (select count(*) from following_feed()) = 0);
end $$;

do $$ begin
  perform ff.as_user(null);
  perform following_feed();
  raise notice 'FAIL anon can call following_feed';
exception when insufficient_privilege then
  raise notice 'PASS anon cannot call following_feed';
end $$;
