-- RLS and behavior tests for 056_follows. Run with supabase/tests/run.sh.
\set ON_ERROR_STOP 1

create schema fw;
grant usage on schema fw to anon, authenticated;
create function fw.as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', coalesce(json_build_object('sub', uid)::text, ''), true);
  perform set_config('role', case when uid is null then 'anon' else 'authenticated' end, true);
end $$;
create function fw.ok(name text, cond boolean) returns void language plpgsql as $$
begin
  raise notice '% %', case when coalesce(cond, false) then 'PASS' else 'FAIL' end, name;
end $$;
create function fw.fails(name text, stmt text) returns void language plpgsql as $$
begin
  execute stmt;
  raise notice 'FAIL % (no error)', name;
exception when others then
  raise notice 'PASS % (%)', name, sqlerrm;
end $$;
create function fw.u(c text) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-0000000006' || c)::uuid
$$;
grant execute on all functions in schema fw to anon, authenticated;

-- Fixtures: Amy, Bo, Cal, Dot. Dot blocks Bo.
insert into auth.users (id, email) values
  (fw.u('a1'), 'amy@test.local'), (fw.u('b2'), 'bo@test.local'),
  (fw.u('c3'), 'cal@test.local'), (fw.u('d4'), 'dot@test.local');
insert into public.profiles (id, username, display_name)
values (fw.u('a1'), 'amy', 'Amy'), (fw.u('b2'), 'bo', 'Bo'), (fw.u('c3'), 'cal', 'Cal'), (fw.u('d4'), 'dot', 'Dot')
on conflict (id) do update set username = excluded.username, display_name = excluded.display_name;
insert into public.user_blocks (blocker_id, blocked_id) values (fw.u('d4'), fw.u('b2'));

-- ---------------------------------------------------------------- writes
do $$ begin
  perform fw.as_user(fw.u('a1'));
  insert into follows (follower_id, following_id) values (fw.u('a1'), fw.u('c3'));
  insert into follows (follower_id, following_id) values (fw.u('a1'), fw.u('d4'));
  perform fw.ok('follow: Amy follows Cal and Dot', (select count(*) from follows where follower_id = fw.u('a1')) = 2);
end $$;

do $$ begin
  perform fw.as_user(fw.u('b2'));
  insert into follows (follower_id, following_id, created_at) values (fw.u('b2'), fw.u('c3'), now() - interval '1 hour');
  perform fw.as_user(fw.u('d4'));
  insert into follows (follower_id, following_id) values (fw.u('d4'), fw.u('c3'));
end $$;

do $$ begin
  perform fw.as_user(fw.u('a1'));
  perform fw.fails('follow: cannot insert a follow for someone else',
    format('insert into follows (follower_id, following_id) values (%L, %L)', fw.u('b2'), fw.u('a1')));
  perform fw.fails('follow: cannot follow yourself',
    format('insert into follows (follower_id, following_id) values (%L, %L)', fw.u('a1'), fw.u('a1')));
  perform fw.fails('follow: twice is a unique violation',
    format('insert into follows (follower_id, following_id) values (%L, %L)', fw.u('a1'), fw.u('c3')));
  perform fw.as_user(fw.u('b2'));
  perform fw.fails('block: Bo cannot follow Dot, who blocked him',
    format('insert into follows (follower_id, following_id) values (%L, %L)', fw.u('b2'), fw.u('d4')));
  perform fw.as_user(fw.u('d4'));
  perform fw.fails('block: Dot cannot follow Bo, whom she blocked',
    format('insert into follows (follower_id, following_id) values (%L, %L)', fw.u('d4'), fw.u('b2')));
end $$;

-- ---------------------------------------------------------------- reads
do $$ begin
  perform fw.as_user(fw.u('a1'));
  perform fw.ok('read: Amy sees Cal''s 3 followers', (select count(*) from follows where following_id = fw.u('c3')) = 3);
  perform fw.as_user(fw.u('b2'));
  perform fw.ok('read: Bo does not see Dot''s follow of Cal (block)',
    (select count(*) from follows where following_id = fw.u('c3')) = 2
    and not exists (select 1 from follows where follower_id = fw.u('d4')));
  perform fw.as_user(null);
  perform fw.ok('read: signed out sees nothing', (select count(*) from follows) = 0);
end $$;

-- ---------------------------------------------------------------- follow_list
do $$ declare r record; begin
  perform fw.as_user(fw.u('a1'));
  perform fw.ok('list: Cal''s followers, newest first, Bo last',
    (select array_agg(username order by followed_at desc) from follow_list(fw.u('c3'), 'followers')) = array['dot', 'amy', 'bo']
    or (select array_agg(username order by followed_at desc) from follow_list(fw.u('c3'), 'followers')) = array['amy', 'dot', 'bo']);
  perform fw.ok('list: i_follow marks Dot for Amy',
    (select i_follow from follow_list(fw.u('c3'), 'followers') where username = 'dot')
    and not (select i_follow from follow_list(fw.u('c3'), 'followers') where username = 'bo'));
  perform fw.ok('list: Amy''s following is Cal and Dot', (select count(*) from follow_list(fw.u('a1'), 'following')) = 2);
  perform fw.ok('list: paging with p_before',
    (select count(*) from follow_list(fw.u('c3'), 'followers', 50, now() - interval '30 minutes')) = 1);
  perform fw.ok('list: limit respected', (select count(*) from follow_list(fw.u('c3'), 'followers', 1)) = 1);
  perform fw.ok('list: bad kind returns nothing', (select count(*) from follow_list(fw.u('c3'), 'nonsense')) = 0);

  perform fw.as_user(fw.u('b2'));
  perform fw.ok('list: Bo does not see Dot among Cal''s followers',
    not exists (select 1 from follow_list(fw.u('c3'), 'followers') where username = 'dot'));
  perform fw.ok('list: Bo sees none of Dot''s lists',
    (select count(*) from follow_list(fw.u('d4'), 'following')) = 0);
end $$;

-- ---------------------------------------------------------------- unfollow, block
do $$ begin
  perform fw.as_user(fw.u('b2'));
  delete from follows where follower_id = fw.u('a1');
  perform fw.as_user(fw.u('a1'));
  perform fw.ok('unfollow: Bo cannot delete Amy''s follows', (select count(*) from follows where follower_id = fw.u('a1')) = 2);
  delete from follows where follower_id = fw.u('a1') and following_id = fw.u('c3');
  perform fw.ok('unfollow: Amy unfollows Cal', not exists (select 1 from follows where follower_id = fw.u('a1') and following_id = fw.u('c3')));
  perform block_user(fw.u('d4'));
  perform fw.as_user(fw.u('d4'));
  perform fw.ok('block: blocking drops Amy''s follow of Dot',
    not exists (select 1 from follows where follower_id = fw.u('a1') and following_id = fw.u('d4')));
end $$;

do $$ begin
  perform fw.as_user(null);
  perform follow_list(fw.u('c3'), 'followers');
  raise notice 'FAIL anon can call follow_list';
exception when insufficient_privilege then
  raise notice 'PASS anon cannot call follow_list';
end $$;
