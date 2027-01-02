-- Tests for 068_account_deletion_fk_fix (#29). Run with supabase/tests/run.sh.
\set ON_ERROR_STOP 1

create schema ad;
create function ad.ok(name text, cond boolean) returns void language plpgsql as $$
begin
  raise notice '% %', case when coalesce(cond, false) then 'PASS' else 'FAIL' end, name;
end $$;
create function ad.u(c text) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-0000000066' || c)::uuid
$$;

-- Every foreign key to a user must let the user go: cascade, or set null
-- for rows that outlive them. A new table that forgets breaks account
-- deletion for anyone with a row in it.
select ad.ok('068 every FK to auth.users/profiles cascades or sets null: ' ||
             coalesce(string_agg(format('%s.%s', k.conrelid::regclass, k.conname), ', '), 'none blocking'),
             count(*) = 0)
from pg_constraint k
where k.contype = 'f'
  and k.confrelid in ('auth.users'::regclass, 'public.profiles'::regclass)
  and k.confdeltype not in ('c', 'n');

select ad.ok('068 brands.approved_by sets null on delete',
  (select confdeltype = 'n' from pg_constraint where conname = 'brands_approved_by_fkey'));

-- The admin approved a brand; Bea is another user who follows it and the admin.
insert into auth.users (id, email) values (ad.u('01'), 'admin@test.local'), (ad.u('02'), 'bea@test.local');
insert into public.profiles (id, username, display_name)
values (ad.u('01'), 'admin_ad', 'Admin'), (ad.u('02'), 'bea_ad', 'Bea')
on conflict (id) do update set username = excluded.username, display_name = excluded.display_name;
insert into public.brands (id, name, domain, status, approved_by)
values (ad.u('20'), 'AD Brand', 'ad-brand.test', 'approved', ad.u('01'));
insert into public.boards (id, user_id, name) values (ad.u('10'), ad.u('01'), 'Admin board'), (ad.u('11'), ad.u('02'), 'Bea board');
insert into public.brand_follows (user_id, brand_id) values (ad.u('01'), ad.u('20')), (ad.u('02'), ad.u('20'));
insert into public.follows (follower_id, following_id) values (ad.u('02'), ad.u('01')), (ad.u('01'), ad.u('02'));

-- What the delete function does last: delete the auth user.
delete from auth.users where id = ad.u('01');

select ad.ok('068 deleting a user who approved a brand succeeds',
  not exists (select 1 from auth.users where id = ad.u('01')));
select ad.ok('068 the brand stays, approved_by cleared',
  (select approved_by is null and status = 'approved' from public.brands where id = ad.u('20')));

-- Nothing that pointed at the deleted user is left, in any table with a
-- user FK (found from the catalog, so new tables are checked too).
do $$
declare r record; n bigint; leftover text := '';
begin
  for r in
    select k.conrelid::regclass as tbl, a.attname as col
    from pg_constraint k
    join pg_attribute a on a.attrelid = k.conrelid and a.attnum = any (k.conkey)
    where k.contype = 'f' and k.confrelid in ('auth.users'::regclass, 'public.profiles'::regclass)
  loop
    execute format('select count(*) from %s where %I = $1', r.tbl, r.col) into n using ad.u('01');
    if n > 0 then leftover := leftover || format(' %s.%s=%s', r.tbl, r.col, n); end if;
  end loop;
  perform ad.ok('068 no rows reference the deleted user:' || coalesce(nullif(leftover, ''), ' none'), leftover = '');
end $$;

select ad.ok('068 the other user keeps their profile, board and brand follow',
  exists (select 1 from public.profiles where id = ad.u('02'))
  and exists (select 1 from public.boards where id = ad.u('11'))
  and exists (select 1 from public.brand_follows where user_id = ad.u('02')));

drop schema ad cascade;
delete from auth.users where id = '00000000-0000-0000-0000-000000006602';
delete from public.brands where id = '00000000-0000-0000-0000-000000006620';
