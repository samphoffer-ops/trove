-- Tests for 067_board_share_link. Run with supabase/tests/run.sh.
\set ON_ERROR_STOP 1

create schema bs;
grant usage on schema bs to anon, authenticated;
create function bs.as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', coalesce(json_build_object('sub', uid)::text, ''), true);
  perform set_config('role', case when uid is null then 'anon' else 'authenticated' end, true);
end $$;
create function bs.ok(name text, cond boolean) returns void language plpgsql as $$
begin
  raise notice '% 067 share: %', case when coalesce(cond, false) then 'PASS' else 'FAIL' end, name;
end $$;
create function bs.fails(name text, stmt text) returns void language plpgsql as $$
begin
  execute stmt;
  raise notice 'FAIL 067 share: % (no error)', name;
exception when others then
  raise notice 'PASS 067 share: % (%)', name, sqlerrm;
end $$;
create function bs.u(c text) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-0000000066' || c)::uuid
$$;
create table bs.slugs (k text primary key, v text);
grant all on bs.slugs to anon, authenticated;
grant execute on all functions in schema bs to anon, authenticated;

-- Owner Oli, viewer Val, editor collaborator Eve.
insert into auth.users (id, email) values
  (bs.u('01'), 'oli@share.test'), (bs.u('02'), 'val@share.test'), (bs.u('03'), 'eve@share.test');
insert into public.profiles (id, username, display_name)
values (bs.u('01'), 'oli_s', 'Oli Share'), (bs.u('02'), 'val_s', 'Val'), (bs.u('03'), 'eve_s', 'Eve')
on conflict (id) do update set username = excluded.username, display_name = excluded.display_name;

insert into public.brands (id, name, domain, status)
values (bs.u('f1'), 'Share Brand', 'sharebrand.test', 'approved');
insert into public.products (id, brand_id, brand, name, price, image, url, status)
values ('sh-live', bs.u('f1'), 'Share Brand', 'Live coat', 200, 'https://img.test/live', 'https://shop.test/live', 'active');

insert into public.boards (id, user_id, name, cover_product_id) values
  (bs.u('b1'), bs.u('01'), 'Coats', 'sh-live'),
  (bs.u('b2'), bs.u('01'), 'Secret', null);
update public.boards set is_public = false where id = bs.u('b2');
insert into public.board_items (board_id, product_id, product_data, purchased_at, created_at) values
  (bs.u('b1'), 'sh-live', '{"id":"sh-live","brand":"Share Brand","name":"Live coat","price":200,"image":"https://img.test/live","ratio":1.25,"url":"https://shop.test/live"}', now(), now() - interval '2 days'),
  (bs.u('b1'), 'sh-gone', '{"id":"sh-gone","brand":"Share Brand","name":"Gone scarf","price":40,"image":"https://img.test/gone","ratio":1,"url":"https://shop.test/gone"}', null, now() - interval '1 day'),
  (bs.u('b2'), 'sh-live', '{"id":"sh-live","brand":"Share Brand","name":"Live coat","price":200,"image":"https://img.test/live","ratio":1.25,"url":"https://shop.test/live"}', null, now());
insert into public.board_collaborators (board_id, user_id, invited_by, role)
values (bs.u('b1'), bs.u('03'), bs.u('01'), 'editor');

-- Nobody but the owner can share.
do $$ begin
  perform bs.as_user(null);
  perform bs.fails('signed out cannot share', format('select share_board(%L)', bs.u('b1')));
  perform bs.as_user(bs.u('02'));
  perform bs.fails('another user cannot share', format('select share_board(%L)', bs.u('b1')));
  perform bs.as_user(bs.u('03'));
  perform bs.fails('an editor collaborator cannot share', format('select share_board(%L)', bs.u('b1')));
  perform bs.fails('clients cannot write slugs directly',
    format('insert into board_shares (board_id, share_slug) values (%L, %L)', bs.u('b1'), 'abcdefghijkm'));
end $$;

-- The owner shares; sharing again returns the same link.
do $$ declare s1 text; s2 text; begin
  perform bs.as_user(bs.u('01'));
  s1 := share_board(bs.u('b1'));
  s2 := share_board(bs.u('b1'));
  insert into bs.slugs values ('b1', s1);
  perform bs.ok('owner gets a 12-character slug', s1 ~ '^[a-km-np-z2-9]{12}$');
  perform bs.ok('sharing twice keeps the same slug', s1 = s2);
  perform bs.ok('owner can read their slug', exists (select 1 from board_shares where board_id = bs.u('b1')));
  perform bs.fails('owner cannot pick their own slug',
    format('update board_shares set share_slug = %L where board_id = %L', 'abcdefghijkm', bs.u('b1')));
end $$;

do $$ begin
  perform bs.as_user(bs.u('02'));
  perform bs.ok('another user cannot list slugs', not exists (select 1 from board_shares));
  perform bs.as_user(bs.u('03'));
  perform bs.ok('a collaborator cannot list slugs', not exists (select 1 from board_shares));
  perform bs.as_user(null);
  perform bs.fails('signed out cannot read board_shares', 'select count(*) from board_shares');
end $$;

-- The page's read, signed out.
do $$ declare r jsonb; s text; p jsonb; begin
  s := (select v from bs.slugs where k = 'b1');
  perform bs.as_user(null);
  r := shared_board(s);
  perform bs.ok('signed out reads the shared Board', r->>'name' = 'Coats');
  perform bs.ok('owner''s display name, not an id', r->>'owner_name' = 'Oli Share');
  perform bs.ok('pieces newest first', r->'pieces'->0->>'product_id' = 'sh-gone' and r->'pieces'->1->>'product_id' = 'sh-live');
  perform bs.ok('sold-out state', (r->'pieces'->0->>'sold_out')::boolean and not (r->'pieces'->1->>'sold_out')::boolean);
  perform bs.ok('lead is the cover piece', r->>'lead_product_id' = 'sh-live');
  perform bs.ok('piece has image, brand, name, price, ratio',
    r->'pieces'->1->>'image' = 'https://img.test/live' and r->'pieces'->1->>'brand' = 'Share Brand'
    and r->'pieces'->1->>'name' = 'Live coat' and (r->'pieces'->1->>'price')::numeric = 200
    and (r->'pieces'->1->>'ratio')::numeric = 1.25);
  -- Nothing private: no people ids, emails, purchased marks, urls or collaborators.
  perform bs.ok('no user ids or emails anywhere',
    position(bs.u('01')::text in r::text) = 0 and position(bs.u('03')::text in r::text) = 0
    and position('share.test' in r::text) = 0);
  perform bs.ok('only the allowed top-level keys',
    (select array_agg(k order by k) from jsonb_object_keys(r) k)
      = array['cover_image_url', 'lead_product_id', 'name', 'owner_name', 'pieces']);
  perform bs.ok('only the allowed piece keys',
    (select array_agg(k order by k) from jsonb_object_keys(r->'pieces'->0) k)
      = array['blurhash', 'brand', 'image', 'name', 'price', 'prices', 'product_id', 'ratio', 'sold_out']);
  perform bs.ok('unknown slug returns null', shared_board('zzzzzzzzzzzz') is null);
  perform bs.ok('the app resolves a live slug to the Board', shared_board_id(s) = bs.u('b1'));
  perform bs.ok('and an unknown one to null', shared_board_id('zzzzzzzzzzzz') is null);
  perform bs.fails('signed out cannot call share_board', format('select share_board(%L)', bs.u('b1')));
  perform bs.fails('signed out cannot call board_link_credit', format('select * from board_link_credit(%L, %L)', s, 'sh-live'));
end $$;

-- Events: page open and Get Trove, credited to the owner, from signed out.
do $$ declare s text; begin
  s := (select v from bs.slugs where k = 'b1');
  perform bs.as_user(null);
  perform log_board_link_event(s, 'board_link_open');
  perform log_board_link_event(s, 'board_link_get_app');
  perform log_board_link_event('zzzzzzzzzzzz', 'board_link_open');
  perform bs.fails('log rejects other event kinds', format('select log_board_link_event(%L, %L)', s, 'click_out'));
end $$;

do $$ begin
  perform bs.ok('page open logged against the owner',
    exists (select 1 from events where user_id = bs.u('01') and type = 'board_link_open' and board_id = bs.u('b1')));
  perform bs.ok('Get Trove logged against the owner',
    exists (select 1 from events where user_id = bs.u('01') and type = 'board_link_get_app'));
  perform bs.ok('an unknown slug logs nothing',
    (select count(*) from events where type = 'board_link_open') = 1);
  perform bs.as_user(bs.u('01'));
  insert into events (user_id, type, board_id) values (bs.u('01'), 'board_share', bs.u('b1'));
  perform set_config('role', 'none', true);
  perform bs.ok('the owner can log board_share', exists (select 1 from events where type = 'board_share'));
end $$;

-- go credit (service role): only for a piece on the live Board.
do $$ declare s text; begin
  s := (select v from bs.slugs where k = 'b1');
  perform bs.ok('credit goes to the owner for a piece on the Board',
    (select user_id from board_link_credit(s, 'sh-live')) = bs.u('01'));
  perform bs.ok('no credit for a product not on the Board',
    not exists (select 1 from board_link_credit(s, 'p-other')));
end $$;

-- A private Board asks first in the app; share_board makes it public.
do $$ declare s text; begin
  perform bs.as_user(bs.u('01'));
  s := share_board(bs.u('b2'));
  insert into bs.slugs values ('b2', s);
  perform bs.ok('sharing a private Board makes it public', (select is_public from boards where id = bs.u('b2')));
  perform bs.ok('and the new slug is different', s <> (select v from bs.slugs where k = 'b1'));
  -- Making it private kills the link.
  update boards set is_public = false where id = bs.u('b2');
  perform bs.ok('making it private deletes the slug', not exists (select 1 from board_shares where board_id = bs.u('b2')));
  perform bs.as_user(null);
  perform bs.ok('and the old link reads as unknown', shared_board(s) is null);
end $$;

-- Stop sharing.
do $$ declare s text; s2 text; begin
  s := (select v from bs.slugs where k = 'b1');
  perform bs.as_user(bs.u('02'));
  perform bs.fails('another user cannot stop sharing', format('select stop_sharing_board(%L)', bs.u('b1')));
  perform bs.as_user(bs.u('01'));
  perform stop_sharing_board(bs.u('b1'));
  perform bs.as_user(null);
  perform bs.ok('a stopped link reads as unknown', shared_board(s) is null and shared_board_id(s) is null);
  perform set_config('role', 'none', true);
  perform bs.ok('and credits nobody', not exists (select 1 from board_link_credit(s, 'sh-live')));
  perform bs.as_user(bs.u('01'));
  s2 := share_board(bs.u('b1'));
  perform bs.ok('sharing again makes a new link', s2 <> s);
end $$;

-- Deleting the Board removes its link.
do $$ begin
  perform bs.as_user(bs.u('01'));
  delete from boards where id = bs.u('b1');
  perform bs.ok('deleting the Board deletes its slug', not exists (select 1 from public.board_shares where board_id = bs.u('b1')));
end $$;

-- 065 still holds: signed out can't read private profile columns.
do $$ begin
  perform bs.as_user(null);
  perform bs.fails('065: anon still cannot select * from profiles', 'select * from profiles limit 1');
end $$;
