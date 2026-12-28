-- Behavior tests for 058_push_dms_followers. Run with supabase/tests/run.sh.
\set ON_ERROR_STOP 1

create schema p58;
grant usage on schema p58 to anon, authenticated, service_role;
create function p58.as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', coalesce(json_build_object('sub', uid)::text, ''), true);
  perform set_config('role', case when uid is null then 'anon' else 'authenticated' end, true);
end $$;
create function p58.as_service() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
  perform set_config('role', 'service_role', true);
end $$;
create function p58.as_admin() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
end $$;
create function p58.ok(name text, cond boolean) returns void language plpgsql as $$
begin
  raise notice '% %', case when coalesce(cond, false) then 'PASS' else 'FAIL' end, name;
end $$;
create function p58.fails(name text, stmt text) returns void language plpgsql as $$
begin
  execute stmt;
  raise notice 'FAIL % (no error)', name;
exception when others then
  raise notice 'PASS % (%)', name, sqlerrm;
end $$;
create function p58.u(c text) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-0000000058' || c)::uuid
$$;
-- Outbox rows for one recipient (admin view, bypasses RLS).
create function p58.box(uid uuid, t text) returns setof public.push_outbox
language sql security definer set search_path = public as $$
  select * from push_outbox where user_id = uid and type = t order by id
$$;
grant execute on all functions in schema p58 to anon, authenticated, service_role;

-- Fixtures: Ada, Ben, Cy. Ben has no display name.
insert into auth.users (id, email) values
  (p58.u('a1'), 'ada@push58.test'), (p58.u('b2'), 'ben@push58.test'), (p58.u('c3'), 'cy@push58.test');
insert into public.profiles (id, username, display_name)
values (p58.u('a1'), 'ada58', 'Ada'), (p58.u('b2'), 'ben58', null), (p58.u('c3'), 'cy58', 'Cy')
on conflict (id) do update set username = excluded.username, display_name = excluded.display_name;

-- ---------------------------------------------------------------- DMs (shares)
do $$ begin
  perform p58.as_user(p58.u('a1'));
  insert into shares (sender_id, recipient_id, product_id, product_data, message)
  values (p58.u('a1'), p58.u('b2'), null, null, 'are you around?');
  insert into shares (sender_id, recipient_id, product_id, product_data, message)
  values (p58.u('a1'), p58.u('b2'), 'p58', '{"id":"p58","name":"Chore Coat"}', null);
end $$;

do $$
declare r record;
begin
  perform p58.as_admin();
  perform p58.ok('share: one push per DM', (select count(*) from p58.box(p58.u('b2'), 'messages')) = 2);
  select * into r from p58.box(p58.u('b2'), 'messages') limit 1;
  perform p58.ok('share: titled with the sender''s name', r.title = 'Ada');
  perform p58.ok('share: body is the note', r.body = 'are you around?');
  perform p58.ok('share: opens the thread', r.url = '/inbox/' || p58.u('a1'));
  perform p58.ok('share: carries sender_id for the app', r.data->>'sender_id' = p58.u('a1')::text);
  perform p58.ok('share: a piece with no note names it',
    exists (select 1 from p58.box(p58.u('b2'), 'messages') where body = 'Sent you Chore Coat'));
  perform p58.ok('share: nothing for the sender', not exists (select 1 from p58.box(p58.u('a1'), 'messages')));
end $$;

-- ---------------------------------------------------------------- DMs (035 messages)
do $$
declare t uuid;
begin
  perform p58.as_admin();
  insert into threads (direct_key) values ('p58-thread') returning id into t;
  insert into thread_participants (thread_id, user_id) values (t, p58.u('b2')), (t, p58.u('c3'));
  insert into messages (thread_id, sender_id, body) values (t, p58.u('b2'), 'hi cy');
  perform p58.ok('message: pushes the other participant', (select count(*) from p58.box(p58.u('c3'), 'messages')) = 1);
  perform p58.ok('message: falls back to the username',
    (select title from p58.box(p58.u('c3'), 'messages')) = 'ben58');
  perform p58.ok('message: nothing for the sender', not exists (select 1 from p58.box(p58.u('b2'), 'messages') where actor_id = p58.u('b2')));
end $$;

-- ---------------------------------------------------------------- follows
do $$ begin
  perform p58.as_user(p58.u('c3'));
  insert into follows (follower_id, following_id) values (p58.u('c3'), p58.u('a1'));
  delete from follows where follower_id = p58.u('c3') and following_id = p58.u('a1');
  insert into follows (follower_id, following_id) values (p58.u('c3'), p58.u('a1'));
end $$;

do $$
declare r record;
begin
  perform p58.as_admin();
  perform p58.ok('follow: one push a day per follower, not per tap',
    (select count(*) from p58.box(p58.u('a1'), 'followers')) = 1);
  select * into r from p58.box(p58.u('a1'), 'followers');
  perform p58.ok('follow: names the follower', r.title = 'Cy' and r.body = 'Started following you');
  perform p58.ok('follow: opens their profile', r.url = '/user/' || p58.u('c3'));
end $$;

-- ---------------------------------------------------------------- access
do $$ begin
  perform p58.as_user(p58.u('a1'));
  perform p58.fails('access: users cannot read the outbox', 'select count(*) from push_outbox');
  perform p58.fails('access: users cannot queue pushes',
    format($q$select push_enqueue(%L, %L, 'messages', 'x', 'y')$q$, p58.u('b2'), p58.u('a1')));
  perform p58.fails('access: users cannot claim', 'select * from push_outbox_claim(10)');
end $$;

-- ---------------------------------------------------------------- claim / finish
do $$
declare ids bigint[]; n int;
begin
  perform p58.as_service();
  -- Everything other tests queued too; only ours are checked below.
  select array_agg(id) into ids from push_outbox_claim(1000);
  perform p58.ok('claim: hands out the pending rows', array_length(ids, 1) >= 4);
  select count(*) into n from push_outbox_claim(1000);
  perform p58.ok('claim: a claimed row is not handed out twice', n = 0);
  perform push_outbox_finish(ids, null);
  perform p58.ok('finish: marks rows sent',
    (select bool_and(sent_at is not null) from push_outbox where id = any(ids)));
end $$;

do $$
declare id1 bigint; n int;
begin
  perform p58.as_service();
  perform push_enqueue(p58.u('b2'), p58.u('c3'), 'messages', 'Cy', 'retry me', '/inbox/x');
  select id into id1 from push_outbox_claim(10);
  perform push_outbox_finish(array[id1], 'expo 503');
  perform p58.as_admin();
  update push_outbox set claimed_at = now() - interval '3 minutes' where id = id1;
  perform p58.as_service();
  select count(*) into n from push_outbox_claim(10) where id = id1;
  perform p58.ok('retry: a failed row comes back after 2 minutes', n = 1);
  perform p58.as_admin();
  update push_outbox set claimed_at = now() - interval '3 minutes', attempts = 3 where id = id1;
  perform p58.as_service();
  select count(*) into n from push_outbox_claim(10) where id = id1;
  perform p58.ok('retry: gives up after 3 attempts', n = 0);
end $$;

-- ---------------------------------------------------------------- blocks
do $$
declare n int;
begin
  perform p58.as_service();
  -- Queued, then Ben blocks Ada before it goes out.
  perform push_enqueue(p58.u('b2'), p58.u('a1'), 'messages', 'Ada', 'queued before the block', '/inbox/x');
  perform p58.as_admin();
  insert into user_blocks (blocker_id, blocked_id) values (p58.u('b2'), p58.u('a1'));
  perform p58.as_service();
  select count(*) into n from push_outbox_claim(100) where user_id = p58.u('b2') and actor_id = p58.u('a1');
  perform p58.ok('block: a queued push from a blocked user is dropped', n = 0);
  perform p58.ok('block: new pushes across a block are not queued',
    not push_enqueue(p58.u('b2'), p58.u('a1'), 'messages', 'Ada', 'after', '/inbox/x'));
  perform p58.ok('block: works in the other direction too',
    not push_enqueue(p58.u('a1'), p58.u('b2'), 'messages', 'ben', 'after', '/inbox/x'));
  perform p58.ok('self: no push to yourself',
    not push_enqueue(p58.u('a1'), p58.u('a1'), 'messages', 'Ada', 'me', '/inbox/x'));
end $$;
