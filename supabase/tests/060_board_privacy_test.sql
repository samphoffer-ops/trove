-- RLS and behavior tests for 060_board_privacy. Run with supabase/tests/run.sh.
\set ON_ERROR_STOP 1

create schema bp;
grant usage on schema bp to anon, authenticated;
create function bp.as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', coalesce(json_build_object('sub', uid)::text, ''), true);
  perform set_config('role', case when uid is null then 'anon' else 'authenticated' end, true);
end $$;
create function bp.ok(name text, cond boolean) returns void language plpgsql as $$
begin
  raise notice '% %', case when coalesce(cond, false) then 'PASS' else 'FAIL' end, name;
end $$;
create function bp.fails(name text, stmt text) returns void language plpgsql as $$
begin
  execute stmt;
  raise notice 'FAIL % (no error)', name;
exception when others then
  raise notice 'PASS % (%)', name, sqlerrm;
end $$;
create function bp.u(c text) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-0000000007' || c)::uuid
$$;
grant execute on all functions in schema bp to anon, authenticated;

-- Owner Oli, viewer Val, editor collaborator Eve.
insert into auth.users (id, email) values
  (bp.u('01'), 'oli@test.local'), (bp.u('02'), 'val@test.local'), (bp.u('03'), 'eve@test.local');
insert into public.profiles (id, username, display_name)
values (bp.u('01'), 'oli', 'Oli'), (bp.u('02'), 'val', 'Val'), (bp.u('03'), 'eve', 'Eve')
on conflict (id) do update set username = excluded.username;

insert into public.boards (id, user_id, name) values
  (bp.u('b1'), bp.u('01'), 'Wishlist'),
  (bp.u('b2'), bp.u('01'), 'Open');
insert into public.board_items (board_id, product_id, product_data) values
  (bp.u('b1'), 'w1', '{"id":"w1","image":"https://img.test/w1"}'),
  (bp.u('b2'), 'o1', '{"id":"o1","image":"https://img.test/o1"}');
insert into public.board_collaborators (board_id, user_id, invited_by, role)
values (bp.u('b1'), bp.u('03'), bp.u('01'), 'editor');

do $$ begin
  perform bp.ok('default: new boards are public',
    (select bool_and(is_public) from public.boards where user_id = bp.u('01')));
  perform bp.fails('is_public cannot be null',
    format('update public.boards set is_public = null where id = %L', bp.u('b2')));
end $$;

-- The owner makes Wishlist private.
do $$ begin
  perform bp.as_user(bp.u('01'));
  update boards set is_public = false where id = bp.u('b1');
  perform bp.ok('owner: can make a board private', not (select is_public from boards where id = bp.u('b1')));
  perform bp.ok('owner: still sees it and its items',
    exists (select 1 from boards where id = bp.u('b1'))
    and exists (select 1 from board_items where board_id = bp.u('b1')));
end $$;

do $$ declare r jsonb; begin
  perform bp.as_user(bp.u('02'));
  perform bp.ok('other user: private board not readable', not exists (select 1 from boards where id = bp.u('b1')));
  perform bp.ok('other user: private board items not readable', not exists (select 1 from board_items where board_id = bp.u('b1')));
  perform bp.ok('other user: public board still readable', exists (select 1 from boards where id = bp.u('b2')));
  r := public_profile(bp.u('01'));
  perform bp.ok('profile: only the public board (1)',
    jsonb_array_length(r->'boards') = 1 and r->'boards'->0->>'name' = 'Open' and (r->>'board_count')::int = 1);
  perform bp.ok('profile: saved count leaves out the private board (1)', (r->>'saved_count')::int = 1);
  update boards set is_public = true where id = bp.u('b1');
  perform bp.as_user(bp.u('01'));
  perform bp.ok('other user: cannot flip it back (RLS)', not (select is_public from boards where id = bp.u('b1')));
end $$;

do $$ begin
  perform bp.as_user(null);
  perform bp.ok('signed out: private board not readable', not exists (select 1 from boards where id = bp.u('b1')));
end $$;

-- The trigger, past RLS: as a superuser carrying a non-owner's JWT.
do $$ begin
  perform set_config('request.jwt.claims', json_build_object('sub', bp.u('03'))::text, true);
  perform bp.fails('trigger: a non-owner cannot change privacy even past RLS',
    format('update public.boards set is_public = true where id = %L', bp.u('b1')));
  update public.boards set name = 'Wish list' where id = bp.u('b1');
  perform bp.ok('trigger: a non-owner may still change other columns', (select name from public.boards where id = bp.u('b1')) = 'Wish list');
  perform set_config('request.jwt.claims', '{}', true);
  update public.boards set is_public = false where id = bp.u('b2');
  perform bp.ok('trigger: SQL editor / service role can change it', not (select is_public from public.boards where id = bp.u('b2')));
  update public.boards set is_public = true where id = bp.u('b2');
end $$;

do $$ begin
  perform bp.as_user(bp.u('01'));
  update boards set is_public = true where id = bp.u('b1');
  perform bp.ok('owner: can make it public again', (select is_public from boards where id = bp.u('b1')));
  perform bp.as_user(bp.u('02'));
  perform bp.ok('other user: sees it again', exists (select 1 from boards where id = bp.u('b1')));
end $$;
