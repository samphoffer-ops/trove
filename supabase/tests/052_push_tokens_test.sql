-- RLS and behavior tests for 052_push_tokens. Run with supabase/tests/run.sh.
\set ON_ERROR_STOP 1

create schema pt;
grant usage on schema pt to anon, authenticated, service_role;

create function pt.as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', coalesce(json_build_object('sub', uid)::text, ''), true);
  perform set_config('role', case when uid is null then 'anon' else 'authenticated' end, true);
end $$;
create function pt.as_service() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
  perform set_config('role', 'service_role', true);
end $$;
create function pt.ok(name text, cond boolean) returns void language plpgsql as $$
begin
  raise notice '% %', case when cond then 'PASS' else 'FAIL' end, name;
end $$;
create function pt.fails(name text, stmt text) returns void language plpgsql as $$
begin
  execute stmt;
  raise notice 'FAIL % (no error)', name;
exception when others then
  raise notice 'PASS % (%)', name, sqlerrm;
end $$;
create function pt.u(c text) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-0000000052' || c)::uuid
$$;
grant execute on all functions in schema pt to anon, authenticated, service_role;

insert into auth.users (id, email) values
  (pt.u('a1'), 'a@push.test'), (pt.u('b1'), 'b@push.test'), (pt.u('c1'), 'c@push.test');

-- ---------------------------------------------------------------- register
do $$ begin
  perform pt.as_user(pt.u('a1'));
  perform register_push_token('ExponentPushToken[aaa]', 'ios');
  perform register_push_token('ExponentPushToken[aaa]', 'ios');
  perform pt.ok('register: re-registering keeps one row', (select count(*) from push_tokens) = 1);
  perform pt.fails('register: rejects a non-Expo token', $q$select register_push_token('hello', 'ios')$q$);
  perform pt.fails('register: rejects an unknown platform', $q$select register_push_token('ExponentPushToken[x]', 'web')$q$);
  perform pt.fails('register: no direct insert',
    format($q$insert into push_tokens (token, user_id, platform) values ('ExponentPushToken[zzz]', %L, 'ios')$q$, pt.u('b1')));
end $$;

do $$ begin
  perform pt.as_user(null);
  perform pt.fails('register: anon cannot register', $q$select register_push_token('ExponentPushToken[anon]', 'ios')$q$);
end $$;

do $$ begin
  perform pt.as_user(pt.u('b1'));
  perform pt.ok('rls: B cannot see A''s token', (select count(*) from push_tokens) = 0);
  -- Same phone, now signed in as B.
  perform register_push_token('ExponentPushToken[aaa]', 'ios');
  perform pt.ok('register: a device moves to the new user',
    (select user_id from push_tokens where token = 'ExponentPushToken[aaa]') = pt.u('b1'));
  perform register_push_token('ExponentPushToken[bbb]', 'ios');
end $$;

do $$ begin
  perform pt.as_user(pt.u('a1'));
  perform pt.ok('rls: A no longer sees the moved token', (select count(*) from push_tokens) = 0);
  perform unregister_push_token('ExponentPushToken[bbb]');
  perform register_push_token('ExponentPushToken[ccc]', 'ios');
end $$;

do $$ begin
  perform pt.as_user(pt.u('b1'));
  perform pt.ok('unregister: A cannot remove B''s token',
    exists (select 1 from push_tokens where token = 'ExponentPushToken[bbb]'));
end $$;

-- ---------------------------------------------------------------- preferences
do $$ begin
  perform pt.as_user(pt.u('b1'));
  insert into notification_preferences (user_id, price_drops) values (pt.u('b1'), false);
  perform pt.fails('prefs: cannot write someone else''s row',
    format($q$insert into notification_preferences (user_id) values (%L)$q$, pt.u('a1')));
  perform pt.fails('recipients: signed-in users cannot call push_recipients',
    format($q$select * from push_recipients(array[%L]::uuid[], 'messages')$q$, pt.u('b1')));
end $$;

-- ---------------------------------------------------------------- recipients
do $$ begin
  perform pt.as_service();
  perform pt.ok('recipients: B gets messages on both devices',
    (select count(*) from push_recipients(array[pt.u('b1')], 'messages')) = 2);
  perform pt.ok('recipients: B turned price drops off',
    (select count(*) from push_recipients(array[pt.u('b1')], 'price_drops')) = 0);
  perform pt.ok('recipients: A with no prefs row gets everything',
    (select count(*) from push_recipients(array[pt.u('a1'), pt.u('c1')], 'followers')) = 1);
  perform pt.fails('recipients: unknown type', format($q$select * from push_recipients(array[%L]::uuid[], 'nope')$q$, pt.u('a1')));
end $$;

-- ---------------------------------------------------------------- cascade
do $$ begin
  delete from auth.users where id = pt.u('b1');
  perform pt.ok('cascade: deleting the account removes tokens and prefs',
    not exists (select 1 from push_tokens where user_id = pt.u('b1'))
    and not exists (select 1 from notification_preferences where user_id = pt.u('b1')));
end $$;
