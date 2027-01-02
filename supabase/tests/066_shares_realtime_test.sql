-- Tests for 066_shares_realtime. Run with supabase/tests/run.sh.
-- Realtime streams a published table's changes to each subscriber only
-- when the subscriber's select policy allows the row, so these check the
-- publication and the shares_read policy Realtime applies.
\set ON_ERROR_STOP 1

create schema rt;
grant usage on schema rt to anon, authenticated;
create function rt.as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', coalesce(json_build_object('sub', uid)::text, ''), true);
  perform set_config('role', case when uid is null then 'anon' else 'authenticated' end, true);
end $$;
create function rt.ok(name text, cond boolean) returns void language plpgsql as $$
begin
  raise notice '% %', case when coalesce(cond, false) then 'PASS' else 'FAIL' end, name;
end $$;
create function rt.u(c text) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-0000000066' || c)::uuid
$$;
grant execute on all functions in schema rt to anon, authenticated;

-- Ada writes to Bob; Cat is a stranger; Dan is someone Bob blocked.
insert into auth.users (id, email) values
  (rt.u('01'), 'ada@rt.local'), (rt.u('02'), 'bob@rt.local'),
  (rt.u('03'), 'cat@rt.local'), (rt.u('04'), 'dan@rt.local');
insert into public.profiles (id, username, display_name)
values (rt.u('01'), 'ada_rt', 'Ada'), (rt.u('02'), 'bob_rt', 'Bob'),
       (rt.u('03'), 'cat_rt', 'Cat'), (rt.u('04'), 'dan_rt', 'Dan')
on conflict (id) do update set username = excluded.username, display_name = excluded.display_name;
insert into public.shares (id, sender_id, recipient_id, product_id, product_data, message) values
  (rt.u('10'), rt.u('01'), rt.u('02'), null, null, 'hi bob'),
  (rt.u('11'), rt.u('04'), rt.u('02'), null, null, 'from dan');
insert into public.user_blocks (blocker_id, blocked_id) values (rt.u('02'), rt.u('04'));

select rt.ok('realtime: shares is published',
  exists (select 1 from pg_publication_tables
          where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'shares'));
select rt.ok('realtime: messages is still published',
  exists (select 1 from pg_publication_tables
          where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'messages'));
select rt.ok('realtime: shares keeps row level security',
  (select relrowsecurity from pg_class where oid = 'public.shares'::regclass));

begin;
select rt.as_user(rt.u('02'));
select rt.ok('recipient receives a message sent to them',
  exists (select 1 from public.shares where id = rt.u('10')));
select rt.ok('recipient does not receive from someone they blocked',
  not exists (select 1 from public.shares where id = rt.u('11')));

select rt.as_user(rt.u('01'));
select rt.ok('sender receives their own message',
  exists (select 1 from public.shares where id = rt.u('10')));

select rt.as_user(rt.u('03'));
select rt.ok('a stranger receives nothing',
  not exists (select 1 from public.shares where id in (rt.u('10'), rt.u('11'))));

select rt.as_user(null);
select rt.ok('signed out receives nothing',
  not exists (select 1 from public.shares));
rollback;

-- Re-running the migration is a no-op.
\ir ../migrations/066_shares_realtime.sql
select rt.ok('realtime: migration is idempotent',
  (select count(*) = 1 from pg_publication_tables
   where pubname = 'supabase_realtime' and tablename = 'shares'));
