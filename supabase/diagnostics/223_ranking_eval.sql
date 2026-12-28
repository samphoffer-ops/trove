-- ----------------------------------------------------------------
-- Offline evaluation for 064_taste_ranking (#223). Leaves nothing behind.
--
-- Don't run this file alone: build the full script with
--   supabase/diagnostics/223_ranking_eval.sh > eval.sql
-- which wraps it around migration 064 in ONE transaction:
--   part 1 (this file, BEFORE)  old ranking, Sam + synthetic profiles
--   064 body                    new functions, index, table
--   part 2 (this file, AFTER)   new ranking, same profiles; timings
-- then selects the result JSON (one row) and rolls back.
--
-- Profiles:
--   sam        Sam's account, real signals
--   s1_mens    men's shopper, saved/yes to workwear (chore coats, selvedge,
--              canvas), no to sequins/bikinis/heels
--   s2_womens  women's shopper, yes to linen/slip/maxi dresses and blouses,
--              no to cargo/hoodies/sneakers
--   s3_new     brand-new user, onboarding only: yes to 3 picks, no to 3,
--              never-show home and beauty, no audience chosen
-- The old ranking can't read onboarding answers or negatives, so in the
-- BEFORE runs the synthetic "yes" products count as saves (what a user
-- with those saves would have got), except s3_new, which had no vector.
--
-- Metrics, per profile, version, over the top 100 and the full 500, each
-- averaged over 3 runs:
--   taste      share of products within the profile's 1,000 nearest
--              active products (Hamming on embedding_bq, to the NEW taste
--              vector, the same yardstick for both versions)
--   sim        mean similarity (cos scale) to that vector
--   brands     distinct brands;  top_brand  largest single-brand count
--   cap_breaks cards that start a run of 3+ of their brand within the
--              next 10, in server order (the app's cap, #225, removes these)
--   explore    share from the adjacent + wildcard pools (new only)
--   audience   share from brands of the wrong audience
--   never      share in never-show categories
--   no_embed   share without an embedding
-- ----------------------------------------------------------------

-- @@PART1@@
create temp table ev_profiles (
  name       text primary key,
  user_id    uuid,
  shop_for   text[] not null default '{}',
  yes        text[] not null default '{}',
  no         text[] not null default '{}',
  never_cats text[] not null default '{}'
) on commit drop;

create temp table ev_runs (
  profile text, version text, run int, pos int, id text, pool text
) on commit drop;

create temp table ev_time (label text, ms numeric) on commit drop;

insert into ev_profiles (name, user_id)
select 'sam', u.id from auth.users u where u.email = 'samphoffer@gmail.com';

insert into ev_profiles (name, shop_for, yes, no) values (
  's1_mens', '{mens}',
  (select coalesce(array_agg(x.id), '{}') from (
    select p.id from public.products p join public.brands b on b.id = p.brand_id
    where p.status = 'active' and p.embedding is not null and b.audience = 'mens'
      and p.name ~* '(chore|work jacket|selvedge|canvas|carpenter)'
    order by hashtext(p.id) limit 12) x),
  (select coalesce(array_agg(x.id), '{}') from (
    select p.id from public.products p
    where p.status = 'active' and p.embedding is not null and p.name ~* '(sequin|bikini|heels)'
    order by hashtext(p.id) limit 5) x));

insert into ev_profiles (name, shop_for, yes, no) values (
  's2_womens', '{womens}',
  (select coalesce(array_agg(x.id), '{}') from (
    select p.id from public.products p join public.brands b on b.id = p.brand_id
    where p.status = 'active' and p.embedding is not null and b.audience = 'womens'
      and p.name ~* '(linen dress|slip dress|maxi dress|blouse)'
    order by hashtext(p.id) limit 12) x),
  (select coalesce(array_agg(x.id), '{}') from (
    select p.id from public.products p
    where p.status = 'active' and p.embedding is not null and p.name ~* '(cargo|hoodie|sneaker)'
    order by hashtext(p.id) limit 5) x));

-- The 10 picks in mobile/src/data/products.ts aren't in the live catalog,
-- so s3 answers live products: yes to a chore coat, a knit and jeans from
-- men's/unisex brands, no to a dress, a floral blouse and jewellery.
create function pg_temp.pick(p_pattern text, p_audiences text[]) returns text language sql stable as $f$
  select p.id from public.products p join public.brands b on b.id = p.brand_id
  where p.status = 'active' and p.embedding is not null and p.name ~* p_pattern
    and coalesce(b.audience = any(p_audiences), true)
  order by hashtext(p.id) limit 1
$f$;

insert into ev_profiles (name, yes, no, never_cats) values (
  's3_new',
  array_remove(array[
    pg_temp.pick('chore (coat|jacket)', '{mens,unisex}'),
    pg_temp.pick('(cashmere|merino|wool) (sweater|crew|jumper)', '{mens,unisex}'),
    pg_temp.pick('(selvedge|denim) jean', '{mens,unisex}')], null),
  array_remove(array[
    pg_temp.pick('(slip|maxi) dress', '{womens}'),
    pg_temp.pick('floral (blouse|top)', '{womens}'),
    pg_temp.pick('(necklace|earring)', null)], null),
  '{home,beauty}');

-- 040's ranking with explicit inputs (taste vector, audience exclusions,
-- tags), for the synthetic profiles. Same pool, score and lottery.
create function pg_temp.rank_old(p_taste vector, p_excluded uuid[], p_tag_cats text[], p_limit int default 500)
returns table (id text) language plpgsql volatile as $$
#variable_conflict use_column
declare v_bq bit(1024); v_nearest text[];
begin
  if p_taste is not null then
    v_bq := binary_quantize(p_taste)::bit(1024);
    perform set_config('hnsw.ef_search', '150', true);
    select array_agg(nn.id) into v_nearest from (
      select pn.id from public.products pn where pn.status = 'active'
      order by pn.embedding_bq <~> v_bq limit 150) nn;
  end if;
  return query
  with candidates as (
    select distinct on (c.id) c.* from (
      select pr.id, pr.brand_id, pr.category, pr.embedding_bq from public.products pr
      where pr.id = any(coalesce(v_nearest, '{}'::text[])) and pr.status = 'active'
      union all
      select s.id, s.brand_id, s.category, s.embedding_bq from public.sample_active_products(2000) s
    ) c
  )
  select cand.id from candidates cand
  order by -ln(random()) / greatest(exp((
      coalesce(case when v_bq is not null and cand.embedding_bq is not null
        then -(1 - cos(pi() * (cand.embedding_bq <~> v_bq) / 1024)) else 0 end, 0)
      + case when cand.category = any(p_tag_cats) then 1 else 0 end
      + case when cand.brand_id = any(p_excluded) then -2 else 0 end
    ) / 4.0), 0.001)
  limit p_limit;
end $$;

create function pg_temp.audience_excluded(p_shop_for text[]) returns uuid[] language sql stable as $$
  select coalesce(array_agg(b.id), '{}') from public.brands b
  where coalesce(p_shop_for && array['mens', 'womens'], false)
    and b.audience in ('mens', 'womens') and not (b.audience = any(p_shop_for))
$$;

create function pg_temp.avg_embedding(p_ids text[]) returns vector language sql stable as $$
  select avg(p.embedding) from public.products p where p.id = any(p_ids) and p.embedding is not null
$$;

do $$
declare r int; pr record; t0 timestamptz; v_taste vector; v_old_excl uuid[];
begin
  for r in 1..3 loop
    for pr in select * from ev_profiles loop
      if pr.name = 'sam' then
        t0 := clock_timestamp();
        insert into ev_runs select 'sam', 'before', r, row_number() over (), f.id, null
        from public.rank_products_for_user(pr.user_id) f;
        insert into ev_time values ('before sam call', extract(epoch from clock_timestamp() - t0) * 1000);
      else
        -- 040 penalised (-2) every non-unisex brand outside shop_for.
        select coalesce(array_agg(b.id), '{}') into v_old_excl from public.brands b
        where cardinality(pr.shop_for) > 0 and b.audience is not null and b.audience <> 'unisex'
          and not (b.audience = any(pr.shop_for));
        -- Before 064 onboarding answers never reached the taste vector.
        v_taste := case when pr.name = 's3_new' then null else pg_temp.avg_embedding(pr.yes) end;
        insert into ev_runs select pr.name, 'before', r, row_number() over (), f.id, null
        from pg_temp.rank_old(v_taste, v_old_excl,
          '{clothing}'::text[]) f;
      end if;
    end loop;
  end loop;
end $$;
-- @@END1@@

-- @@PART2@@
do $$
declare r int; pr record; i record; t0 timestamptz; plan json;
begin
  for r in 1..3 loop
    for pr in select * from ev_profiles loop
      if pr.name = 'sam' then
        select * into i from public.rank_inputs_for_user(pr.user_id);
        insert into ev_runs select 'sam', 'after', r, row_number() over (), f.id, f.pool
        from public.rank_feed_core(i.taste, i.negative, i.excluded_brand_ids, i.soft_brands, i.never_categories,
          i.never_styles, i.excluded_ids, i.tag_categories, i.tag_styles, i.tag_brands, 500) f;
        t0 := clock_timestamp();
        perform count(*) from public.rank_products_for_user(pr.user_id);
        insert into ev_time values ('after sam call', extract(epoch from clock_timestamp() - t0) * 1000);
      else
        insert into ev_runs select pr.name, 'after', r, row_number() over (), f.id, f.pool
        from public.rank_feed_core(
          pg_temp.avg_embedding(pr.yes), pg_temp.avg_embedding(pr.no),
          pg_temp.audience_excluded(pr.shop_for), '{}', pr.never_cats, '{}', '{}',
          '{clothing}', '{}', '{}', 500) f;
      end if;
    end loop;
  end loop;

  -- One explain analyze of the whole call, for Sam.
  execute format('explain (analyze, buffers, format json) select * from public.rank_products_for_user(%L)',
    (select user_id from ev_profiles where name = 'sam')) into plan;
  insert into ev_time values ('after sam explain analyze', (plan->0->>'Execution Time')::numeric);
end $$;

-- Metrics.
do $$
declare result jsonb;
begin
  create temp table ev_ref on commit drop as
  select pr.name,
    case when pr.name = 'sam' then (select taste from public.rank_inputs_for_user(pr.user_id))
         else pg_temp.avg_embedding(pr.yes) end as v,
    pr.shop_for, pr.never_cats
  from ev_profiles pr;
  alter table ev_ref add column bq bit(1024), add column h1000 int;
  update ev_ref set bq = binary_quantize(v)::bit(1024) where v is not null;
  update ev_ref set h1000 = (
    -- ~1,000th nearest of the catalog, estimated from a 10% page sample.
    select p.embedding_bq <~> ev_ref.bq from public.products p tablesample system (10)
    where p.status = 'active' and p.embedding_bq is not null
    order by 1 limit 1 offset 99) where bq is not null;

  with rows as (
    select r.profile, r.version, r.run, r.pos, r.pool, p.brand_id, p.category,
      p.embedding_bq is null as no_embed,
      case when ref.bq is not null and p.embedding_bq is not null then (p.embedding_bq <~> ref.bq) end as h,
      case when ref.bq is not null and p.embedding_bq is not null
        then cos(pi() * (p.embedding_bq <~> ref.bq) / 1024) end as sim,
      ref.h1000,
      coalesce(ref.shop_for && array['mens', 'womens'], false) and b.audience in ('mens', 'womens')
        and not (b.audience = any(ref.shop_for)) as wrong_audience,
      coalesce(p.category = any(ref.never_cats), false) as never
    from ev_runs r
    join public.products p on p.id = r.id
    join public.brands b on b.id = p.brand_id
    join ev_ref ref on ref.name = r.profile
  ),
  tops as (
    select 100 as top, * from rows where pos <= 100
    union all select 500, * from rows
  ),
  per_run as (
    select t.profile, t.version, t.top, t.run,
      avg((t.h <= t.h1000)::int) as taste,
      avg(t.sim) as sim,
      count(distinct t.brand_id) as brands,
      avg((t.pool in ('adjacent', 'wildcard'))::int) as explore,
      avg(t.wrong_audience::int) as audience,
      avg(t.never::int) as never,
      avg(t.no_embed::int) as no_embed
    from tops t group by 1, 2, 3, 4
  ),
  brand_top as (
    select profile, version, top, run, max(n) as top_brand from (
      select profile, version, top, run, brand_id, count(*) n from tops group by 1, 2, 3, 4, 5) x
    group by 1, 2, 3, 4
  ),
  windows as (
    -- Cards that start a run of 3+ of their brand within the next 10.
    select profile, version, top, run, count(*) filter (where n_next10 > 2) as cap_breaks from (
      select t.*, count(*) over (partition by t.profile, t.version, t.top, t.run, t.brand_id
                                 order by t.pos range between current row and 9 following) as n_next10
      from tops t) x
    group by 1, 2, 3, 4
  ),
  summary as (
    select pr.profile, pr.version, pr.top,
      round(avg(pr.taste), 3) taste, round(avg(pr.sim)::numeric, 3) sim, round(avg(pr.brands), 1) brands,
      round(avg(bt.top_brand), 1) top_brand, round(avg(w.cap_breaks), 1) cap_breaks,
      round(avg(pr.explore), 3) explore, round(avg(pr.audience), 3) audience,
      round(avg(pr.never), 3) never, round(avg(pr.no_embed), 3) no_embed
    from per_run pr
    join brand_top bt using (profile, version, top, run)
    left join windows w using (profile, version, top, run)
    group by 1, 2, 3
  )
  select jsonb_build_object(
    'profiles', (select jsonb_object_agg(name, jsonb_build_object(
        'yes', cardinality(yes), 'no', cardinality(no), 'has_vector', (select v is not null from ev_ref where ev_ref.name = ev_profiles.name)))
      from ev_profiles),
    'metrics', (select jsonb_agg(to_jsonb(s) order by s.profile, s.top, s.version desc) from summary s),
    'timings_ms', (select jsonb_object_agg(label, round(ms)) from (
        select label, avg(ms) ms from ev_time group by 1) t),
    'pgvector', (select extversion from pg_extension where extname = 'vector')
  ) into result;

  create temp table ev_result on commit drop as select result;
end $$;

select result from ev_result;
-- @@END2@@
