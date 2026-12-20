-- Behavior tests for 051_public_profiles. Run with supabase/tests/run.sh.
\set ON_ERROR_STOP 1

create schema pp;
grant usage on schema pp to anon, authenticated;
create function pp.as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', coalesce(json_build_object('sub', uid)::text, ''), true);
  perform set_config('role', case when uid is null then 'anon' else 'authenticated' end, true);
end $$;
create function pp.ok(name text, cond boolean) returns void language plpgsql as $$
begin
  raise notice '% %', case when coalesce(cond, false) then 'PASS' else 'FAIL' end, name;
end $$;
grant execute on all functions in schema pp to anon, authenticated;

-- Fixtures: P owns two public boards and one private one; V views; X blocks V.
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000005a1', 'pia@test.local'),
  ('00000000-0000-0000-0000-0000000005a2', 'vic@test.local'),
  ('00000000-0000-0000-0000-0000000005a3', 'xan@test.local');
-- handle_new_user may have created the profiles already.
insert into public.profiles (id, username, display_name)
values ('00000000-0000-0000-0000-0000000005a1', 'pia', 'Pia'),
       ('00000000-0000-0000-0000-0000000005a2', 'vic', 'Vic'),
       ('00000000-0000-0000-0000-0000000005a3', 'xan', 'Xan')
on conflict (id) do update set username = excluded.username, display_name = excluded.display_name;

insert into public.boards (id, user_id, name, is_public, cover_product_id, created_at) values
  ('00000000-0000-0000-0000-0000000005b1', '00000000-0000-0000-0000-0000000005a1', 'Linen', true,  'l5', now() - interval '2 days'),
  ('00000000-0000-0000-0000-0000000005b2', '00000000-0000-0000-0000-0000000005a1', 'Boots', true,  null, now() - interval '1 day'),
  ('00000000-0000-0000-0000-0000000005b3', '00000000-0000-0000-0000-0000000005a1', 'Gifts', false, null, now()),
  ('00000000-0000-0000-0000-0000000005b4', '00000000-0000-0000-0000-0000000005a3', 'Xan''s', true, null, now());

insert into public.board_items (board_id, product_id, product_data, created_at)
select '00000000-0000-0000-0000-0000000005b1', 'l' || i,
       jsonb_build_object('id', 'l' || i, 'name', 'Linen ' || i, 'image', 'https://img.test/l' || i, 'blurhash', 'LKO2', 'ratio', 0.8),
       now() - (10 - i) * interval '1 minute'
from generate_series(1, 6) i;
insert into public.board_items (board_id, product_id, product_data) values
  ('00000000-0000-0000-0000-0000000005b2', 'b1', '{"id":"b1","name":"Boot","image":"https://img.test/b1"}'),
  ('00000000-0000-0000-0000-0000000005b3', 'g1', '{"id":"g1","name":"Gift","image":"https://img.test/g1"}');

insert into public.follows (follower_id, following_id) values
  ('00000000-0000-0000-0000-0000000005a2', '00000000-0000-0000-0000-0000000005a1');
insert into public.user_blocks (blocker_id, blocked_id) values
  ('00000000-0000-0000-0000-0000000005a3', '00000000-0000-0000-0000-0000000005a2');

do $$
declare r jsonb; b jsonb;
begin
  perform pp.as_user('00000000-0000-0000-0000-0000000005a2');
  r := public_profile('00000000-0000-0000-0000-0000000005a1');
  perform pp.ok('profile: handle and name', r->'profile'->>'username' = 'pia' and r->'profile'->>'display_name' = 'Pia');
  perform pp.ok('profile: only public boards (2)', jsonb_array_length(r->'boards') = 2 and (r->>'board_count')::int = 2);
  perform pp.ok('profile: private board never listed', not (r->'boards' @> '[{"name":"Gifts"}]'));
  perform pp.ok('profile: saved count skips private boards (7)', (r->>'saved_count')::int = 7);
  perform pp.ok('profile: newest board first', r->'boards'->0->>'name' = 'Boots');
  b := r->'boards'->1;
  perform pp.ok('covers: four at most', jsonb_array_length(b->'covers') = 4);
  perform pp.ok('covers: chosen cover leads', b->'covers'->0->>'product_id' = 'l5');
  perform pp.ok('covers: then save order', b->'covers'->1->>'product_id' = 'l1');
  perform pp.ok('covers: item_count is the whole board (6)', (b->>'item_count')::int = 6);
  perform pp.ok('covers: blurhash and ratio kept', b->'covers'->0->>'blurhash' = 'LKO2' and (b->'covers'->0->>'ratio')::numeric = 0.8);
  perform pp.ok('counts: follower 1, following 0', (r->>'follower_count')::int = 1 and (r->>'following_count')::int = 0);
  perform pp.ok('flags: can message, not self, not blocked',
    (r->>'can_message')::boolean and not (r->>'is_self')::boolean and not (r->>'blocked_by_me')::boolean and not (r->>'unavailable')::boolean);
end $$;

do $$
declare r jsonb;
begin
  perform pp.as_user('00000000-0000-0000-0000-0000000005a2');
  r := public_profile('00000000-0000-0000-0000-0000000005a3');
  perform pp.ok('blocked by them: unavailable, no boards, no message',
    (r->>'unavailable')::boolean and jsonb_array_length(r->'boards') = 0 and not (r->>'can_message')::boolean
    and (r->>'board_count')::int = 0);
  perform pp.ok('blocked by them: does not say who blocked', not (r->>'blocked_by_me')::boolean);

  perform pp.as_user('00000000-0000-0000-0000-0000000005a3');
  r := public_profile('00000000-0000-0000-0000-0000000005a2');
  perform pp.ok('I blocked them: blocked_by_me, no boards, no message',
    (r->>'blocked_by_me')::boolean and not (r->>'unavailable')::boolean
    and jsonb_array_length(r->'boards') = 0 and not (r->>'can_message')::boolean);

  perform pp.as_user('00000000-0000-0000-0000-0000000005a1');
  r := public_profile('00000000-0000-0000-0000-0000000005a1');
  perform pp.ok('self: is_self, cannot message self', (r->>'is_self')::boolean and not (r->>'can_message')::boolean);

  perform pp.ok('unknown id: null', public_profile('00000000-0000-0000-0000-0000000005ff') is null);
end $$;

do $$ begin
  perform pp.as_user(null);
  perform public_profile('00000000-0000-0000-0000-0000000005a1');
  raise notice 'FAIL anon can call public_profile';
exception when insufficient_privilege then
  raise notice 'PASS anon cannot call public_profile';
end $$;
