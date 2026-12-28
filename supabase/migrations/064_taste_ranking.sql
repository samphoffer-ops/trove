-- ----------------------------------------------------------------
-- Trove – ranking Phase 0, steps 0.2 and 0.4 (#223, plan #213)
-- Run in: Dashboard → SQL Editor → New query → Run  (after 063)
-- ----------------------------------------------------------------
--
-- What changes (docs/ranking-plan.md §4 Phase 0; Sam's decisions of
-- 2026-12-28: 2, 3, 4 and 5 approved, 6 and 7 declined):
--
-- 1. Taste counts. Before, every candidate went through one lottery with
--    weight exp(score/4), where a great and a poor match differed by about
--    0.1–0.3, so taste moved the odds by 3–8%. Now the feed is built from
--    three pools, merged in fixed shares:
--      • taste (80%):    the products nearest the taste vector, at most
--                        12 per brand unless that leaves it short
--                        (from the nearest 1,500)
--      • adjacent (10%): the best-matching quarter of a brand-balanced
--                        random sample: near the taste, not the nearest
--      • wildcard (10%): the rest of that sample
--    Inside a pool the lottery weight is exp(z), z being the match measured
--    in standard deviations of the random sample, so a top match (z≈2.5)
--    is ~12× as likely to come first as an average product.
-- 2. Brands get an equal chance: the random sample takes up to 5 products
--    from every brand (new index products_brand_sample_idx) instead of a
--    run of the catalog, where Drake's (1,380 products) was ~50× as likely
--    as a 25-product brand. Inside a pool, a brand's k-th product has 1/k
--    of its weight, so one brand can't take the top of the feed.
-- 3. Hard filters, not penalties: wrong-audience brands (unless the user
--    turns on "show me everything"), brands dismissed twice, and never-show
--    categories and styles. A brand dismissed once keeps a soft penalty.
-- 4. Products without an embedding only come in as wildcards, at half
--    weight; before, they scored 0, slightly above any real match.
-- 5. The taste vector also reads click-outs (×4, last 100), onboarding
--    "yes" picks (×2), and the last 50 opens instead of 300. A followed
--    brand adds its 10 newest products ×2 (was 25 ×3: one follow
--    outweighed 37 saves). A second, negative vector from not-for-me
--    products and onboarding "no" picks pushes matches away.
--
-- Unchanged: one request returns the full 500, with the same columns,
-- in feed order. The 2-per-10 brand cap is applied by the app (#225).
--
-- New private table taste_answers keeps onboarding answers and the
-- "show me everything" switch. profiles is readable by everyone
-- (profiles_read), so these don't go there.

-- ---------------------------------------------------------------- table

create table if not exists public.taste_answers (
  user_id               uuid primary key references public.profiles(id) on delete cascade,
  onboarding_yes        text[] not null default '{}',  -- product ids
  onboarding_no         text[] not null default '{}',  -- product ids
  never_show_styles     text[] not null default '{}',
  never_show_categories text[] not null default '{}',
  show_all_audiences    boolean not null default false,
  updated_at            timestamptz not null default now()
);

alter table public.taste_answers enable row level security;
drop policy if exists "taste_answers_own_read"   on public.taste_answers;
drop policy if exists "taste_answers_own_insert" on public.taste_answers;
drop policy if exists "taste_answers_own_update" on public.taste_answers;
create policy "taste_answers_own_read"   on public.taste_answers for select using (auth.uid() = user_id);
create policy "taste_answers_own_insert" on public.taste_answers for insert with check (auth.uid() = user_id);
create policy "taste_answers_own_update" on public.taste_answers for update using (auth.uid() = user_id);
revoke all on public.taste_answers from anon;

-- ---------------------------------------------------------------- index

-- Per-brand random runs in hash order, read index-only like 038's
-- products_sample_cover_idx (which browse_products still uses).
create index if not exists products_brand_sample_idx
  on public.products (brand_id, (hashtext(id))) include (id, brand, category, styles, embedding_bq)
  where status = 'active';

-- ---------------------------------------------------------------- sample

-- Up to p_per_brand active products from every brand, each brand from its
-- own random start in hash order. Brands in p_skip_ids are not read at all.
-- SECURITY DEFINER for the same reason as sample_active_products (038).
create or replace function public.sample_products_by_brand(p_per_brand int, p_skip_ids uuid[] default '{}')
returns table (
  id           text,
  brand_id     uuid,
  brand        text,
  category     text,
  styles       text[],
  embedding_bq bit(1024)
)
language sql
volatile  -- random()
security definer
set search_path = ''
as $$
  with bs as (
    select b.id as bid, floor(random() * 4294967296 - 2147483648)::int as st
    from public.brands b
    where not coalesce(b.id = any(p_skip_ids), false)
  )
  select s.id, s.brand_id, s.brand, s.category, s.styles, s.embedding_bq
  from bs
  cross join lateral (
    select u.* from (
      (select p.id, p.brand_id, p.brand, p.category, p.styles, p.embedding_bq
       from public.products p
       where p.status = 'active' and p.brand_id = bs.bid and hashtext(p.id) >= bs.st
       order by hashtext(p.id) limit p_per_brand)
      union all
      (select p.id, p.brand_id, p.brand, p.category, p.styles, p.embedding_bq
       from public.products p
       where p.status = 'active' and p.brand_id = bs.bid and hashtext(p.id) < bs.st
       order by hashtext(p.id) limit p_per_brand)
    ) u
    limit p_per_brand
  ) s;
$$;

revoke execute on function public.sample_products_by_brand(int, uuid[]) from public, anon, authenticated;
grant execute on function public.sample_products_by_brand(int, uuid[]) to service_role;

-- ---------------------------------------------------------------- core

-- The ranking itself, from explicit inputs, so the offline evaluation can
-- run it for synthetic taste profiles. Returns ids in feed order with the
-- pool each came from. Not callable by clients: rank_products_for_user
-- (below) works out the inputs for the signed-in user and calls this.
create or replace function public.rank_feed_core(
  p_taste              vector(1024),
  p_negative           vector(1024),
  p_excluded_brand_ids uuid[],    -- wrong audience, and brands dismissed twice
  p_soft_brands        text[],    -- brands dismissed once (products.brand)
  p_never_categories   text[],
  p_never_styles       text[],
  p_excluded_ids       text[],    -- not-for-me products
  p_tag_categories     text[],
  p_tag_styles         text[],
  p_tag_brands         text[],
  p_limit              int default 500
)
returns table (id text, pool text, sort_key double precision)
language plpgsql
volatile  -- random()
security definer
set search_path = public, extensions, pg_temp
as $$
#variable_conflict use_column
declare
  v_pos     bit(1024);
  v_neg     bit(1024);
  v_nearest text[];
  -- Taste pool: from the nearest 1,500, each brand's best 12 first; if
  -- that leaves fewer than c_pool (a narrow taste after the audience
  -- filter), each brand's 13th, then 14th... in turn until it's full.
  -- Text embeddings include the brand name, so a few brands crowd the
  -- nearest set: uncapped, one brand took 56-101 of the 500 in the
  -- offline eval. 80% of 500 is 400 taste slots; 480 leaves headroom.
  c_nearest   constant int := 1500;
  c_brand_cap constant int := 12;
  c_pool      constant int := 480;
  v_per_brand int;
begin
  if p_taste is not null then
    v_pos := binary_quantize(p_taste)::bit(1024);
    -- Transaction-local, as in 038: Supabase refuses it as a SET clause.
    -- iterative_scan (pgvector 0.8) keeps walking the graph until c_nearest
    -- rows pass the filters below; without it, the filters would apply to
    -- the first ef_search rows only. Men's and women's products sit close
    -- together in text space, so the audience filter alone can drop half.
    begin
      perform set_config('hnsw.ef_search', '1000', true);  -- pgvector's maximum
    exception when others then
      null;
    end;
    begin
      perform set_config('hnsw.iterative_scan', 'relaxed_order', true);
    exception when others then
      null;
    end;
    select array_agg(nn.id) into v_nearest
    from (
      select pn.id from public.products pn
      where pn.status = 'active' and pn.embedding_bq is not null
        and not coalesce(pn.brand_id = any(p_excluded_brand_ids), false)
        and not coalesce(pn.category = any(p_never_categories), false)
      order by pn.embedding_bq <~> v_pos
      limit c_nearest
    ) nn;
  end if;
  -- Per-brand sample size: ~1,100 sampled products in all, at least 5
  -- per brand, more when filters leave few brands.
  select least(40, greatest(5, ceil(1100.0 / greatest(count(*), 1))))::int into v_per_brand
  from public.brands b
  where not coalesce(b.id = any(p_excluded_brand_ids), false)
    and exists (select 1 from public.products p where p.brand_id = b.id and p.status = 'active');

  if p_negative is not null then
    v_neg := binary_quantize(p_negative)::bit(1024);
  end if;

  return query
  with raw as (
    select capped.id, capped.brand_id, capped.brand, capped.category, capped.styles, capped.embedding_bq, true as near
    from (
    select nb.* from (
      select pr.id, pr.brand_id, pr.brand, pr.category, pr.styles, pr.embedding_bq,
        row_number() over (partition by pr.brand_id order by pr.embedding_bq <~> v_pos) as brand_rank
      from public.products pr
      where pr.id = any(coalesce(v_nearest, '{}'::text[])) and pr.status = 'active'
        and not coalesce(pr.id = any(p_excluded_ids), false)
    ) nb
    order by greatest(nb.brand_rank, c_brand_cap), nb.brand_rank, nb.embedding_bq <~> v_pos
    limit c_pool
  ) capped
    union all
    select s.id, s.brand_id, s.brand, s.category, s.styles, s.embedding_bq, false
    from public.sample_products_by_brand(v_per_brand, p_excluded_brand_ids) s
  ),
  cand as (
    -- Hard filters. coalesce(... = any(...), false): a null category or
    -- an empty filter must keep the product, not drop it.
    select distinct on (r.id) r.*
    from raw r
    where not coalesce(r.brand_id = any(p_excluded_brand_ids), false)
      and not coalesce(r.category = any(p_never_categories), false)
      and not coalesce(r.styles && p_never_styles, false)
      and not coalesce(r.id = any(p_excluded_ids), false)
    order by r.id, r.near desc
  ),
  sims as (
    -- Hamming distance mapped to cosine similarity (see 032).
    select c.*,
      case when v_pos is not null and c.embedding_bq is not null
        then cos(pi() * (c.embedding_bq <~> v_pos) / 1024) end as sim_pos,
      case when v_neg is not null and c.embedding_bq is not null
        then cos(pi() * (c.embedding_bq <~> v_neg) / 1024) end as sim_neg
    from cand c
  ),
  z as (
    -- Standardised against the random sample, i.e. against "a product".
    select s.*,
      (s.sim_pos - avg(s.sim_pos) filter (where not s.near) over ())
        / nullif(stddev_pop(s.sim_pos) filter (where not s.near) over (), 0) as z_pos,
      (s.sim_neg - avg(s.sim_neg) filter (where not s.near) over ())
        / nullif(stddev_pop(s.sim_neg) filter (where not s.near) over (), 0) as z_neg
    from sims s
  ),
  scored as (
    select z.*,
      coalesce(z.z_pos, 0)
      - 0.5 * coalesce(z.z_neg, 0)
      + case when coalesce(z.category = any(p_tag_categories), false)
               or coalesce(z.styles && p_tag_styles, false)
               or coalesce(lower(regexp_replace(z.brand, '[^a-zA-Z0-9]+', '-', 'g')) = any(p_tag_brands), false)
             then 0.3 else 0 end
      - case when coalesce(z.brand = any(p_soft_brands), false) then 1.2 else 0 end as score
    from z
  ),
  pooled as (
    select sc.*,
      case
        when sc.near then 'taste'
        when sc.z_pos is not null
         and percent_rank() over (partition by (sc.z_pos is not null and not sc.near) order by sc.score desc) < 0.25
          then 'adjacent'
        else 'wildcard'
      end as pool
    from scored sc
  ),
  keyed as (
    -- Exponential race: smallest key first, P(first) ∝ weight.
    select pl.id, pl.brand_id, pl.pool,
      -ln(1 - random()) / exp(least(greatest(
        case when pl.pool = 'wildcard'
          then 0.3 * pl.score + case when pl.embedding_bq is null then ln(0.5) else 0 end
          else pl.score end, -20), 20)) as e
    from pooled pl
  ),
  damped as (
    -- A brand's k-th product in a pool races with 1/k of its weight.
    select k.id, k.pool,
      k.e * row_number() over (partition by k.pool, k.brand_id order by k.e) as e2
    from keyed k
  ),
  ranked as (
    select d.id, d.pool, row_number() over (partition by d.pool order by d.e2) as r
    from damped d
  )
  -- Merge the pools in their shares: pool rank r lands near r / share.
  select rk.id, rk.pool,
    ((rk.r - random()) / case rk.pool when 'taste' then 0.8 else 0.1 end)::double precision
  from ranked rk
  order by 3
  limit p_limit;
end;
$$;

revoke execute on function public.rank_feed_core(vector, vector, uuid[], text[], text[], text[], text[], text[], text[], text[], int)
  from public, anon, authenticated;
grant execute on function public.rank_feed_core(vector, vector, uuid[], text[], text[], text[], text[], text[], text[], text[], int)
  to service_role;

-- ---------------------------------------------------------------- inputs

-- Everything ranking knows about one user. SECURITY DEFINER because it
-- reads click-outs from events, which has no client read policy. Callers
-- through the API can only read their own.
create or replace function public.rank_inputs_for_user(p_user_id uuid)
returns table (
  taste              vector(1024),
  negative           vector(1024),
  excluded_brand_ids uuid[],
  soft_brands        text[],
  never_categories   text[],
  never_styles       text[],
  excluded_ids       text[],
  tag_categories     text[],
  tag_styles         text[],
  tag_brands         text[]
)
language plpgsql
stable
security definer
set search_path = public, extensions, pg_temp
as $$
#variable_conflict use_column
declare
  v_claim_role  text := nullif(current_setting('request.jwt.claims', true), '')::json->>'role';
  v_shop_for    text[];
  v_show_all    boolean;
  v_yes         text[];
  v_no          text[];
  v_twice       text[];
begin
  if v_claim_role in ('anon', 'authenticated') then
    if p_user_id is distinct from auth.uid() then
      raise exception 'can only rank your own feed' using errcode = '42501';
    end if;
  end if;

  select prof.shop_for, prof.taste_categories, prof.taste_styles, prof.taste_brands
    into v_shop_for, tag_categories, tag_styles, tag_brands
  from public.profiles prof where prof.id = p_user_id;

  select ta.show_all_audiences, ta.onboarding_yes, ta.onboarding_no,
         ta.never_show_categories, ta.never_show_styles
    into v_show_all, v_yes, v_no, never_categories, never_styles
  from public.taste_answers ta where ta.user_id = p_user_id;

  -- Dismissed brands: twice or more is a hard filter, once is a penalty.
  select array_agg(x.brand) filter (where x.n >= 2), array_agg(x.brand) filter (where x.n = 1)
    into v_twice, soft_brands
  from (
    select ni.brand, count(*) as n from public.not_interested ni
    where ni.user_id = p_user_id and ni.brand is not null
    group by ni.brand
  ) x;

  select array_agg(ni.product_id) into excluded_ids
  from public.not_interested ni where ni.user_id = p_user_id;

  -- Audience: only when the user shops men's or women's specifically.
  -- "unisex" alone, or nothing chosen, means no audience filter.
  select array_agg(b.id) into excluded_brand_ids
  from public.brands b
  where (
      not coalesce(v_show_all, false)
      and coalesce(v_shop_for && array['mens', 'womens'], false)
      and b.audience in ('mens', 'womens')
      and not (b.audience = any(v_shop_for))
    )
    or b.name = any(coalesce(v_twice, '{}'::text[]));

  -- Taste vector: weighted average at full precision (row repetition is
  -- the weight). Bounded: ≤ ~250 rows before repetition.
  with weighted_signals as (
    select bi.product_id, case when bi.purchased_at is not null then 6 else 2 end as w
    from public.board_items bi
    join public.boards bo on bo.id = bi.board_id
    where bo.user_id = p_user_id
    union all
    select co.product_id, 4
    from (
      select e.product_id from public.events e
      where e.user_id = p_user_id and e.type = 'click_out' and e.product_id is not null
      group by e.product_id
      order by max(e.created_at) desc
      limit 100
    ) co
    union all
    select fb.id, 2
    from public.brand_follows bf
    cross join lateral (
      select p2.id from public.products p2
      where p2.brand_id = bf.brand_id and p2.status = 'active' and p2.embedding is not null
      order by p2.created_at desc
      limit 10
    ) fb
    where bf.user_id = p_user_id
    union all
    select pv.product_id, 1
    from (
      select v.product_id from public.product_views v
      where v.user_id = p_user_id
      order by v.viewed_at desc nulls last
      limit 50
    ) pv
    union all
    select y, 2 from unnest(coalesce(v_yes, '{}'::text[])) y
  )
  select avg(p.embedding) into taste
  from weighted_signals ws
  cross join lateral generate_series(1, ws.w)
  join public.products p on p.id = ws.product_id
  where p.embedding is not null;

  select avg(p.embedding) into negative
  from (
    select ni.product_id from public.not_interested ni where ni.user_id = p_user_id
    union
    select n from unnest(coalesce(v_no, '{}'::text[])) n
  ) neg
  join public.products p on p.id = neg.product_id
  where p.embedding is not null;

  return next;
end;
$$;

revoke execute on function public.rank_inputs_for_user(uuid) from public, anon, authenticated;
grant execute on function public.rank_inputs_for_user(uuid) to service_role;

-- ---------------------------------------------------------------- feed

-- Same signature and columns as 040, so the app needs no change. Now
-- SECURITY DEFINER (it calls the two functions above) with the same
-- own-feed check as rank_inputs_for_user.
create or replace function public.rank_products_for_user(p_user_id uuid, p_limit int default 500)
returns table (
  id              text,
  brand_id        uuid,
  brand           text,
  name            text,
  price           numeric(10, 2),
  image           text,
  ratio           numeric(5, 3),
  url             text,
  category        text,
  styles          text[],
  description     text,
  source          text,
  external_handle text,
  status          text,
  first_seen_at   timestamptz,
  last_seen_at    timestamptz,
  price_history   jsonb,
  removed_at      timestamptz,
  created_at      timestamptz,
  search_keywords text[],
  images          text[],
  prices          jsonb,
  blurhash        text
)
language plpgsql
volatile  -- random()
security definer
set search_path = public, extensions, pg_temp
as $$
#variable_conflict use_column
declare
  i record;
begin
  select * into i from public.rank_inputs_for_user(p_user_id);

  return query
  select
    pr.id, pr.brand_id, pr.brand, pr.name, pr.price, pr.image, pr.ratio, pr.url,
    pr.category, pr.styles, pr.description, pr.source, pr.external_handle, pr.status,
    pr.first_seen_at, pr.last_seen_at, pr.price_history, pr.removed_at, pr.created_at,
    pr.search_keywords, pr.images, pr.prices, pr.blurhash
  from public.rank_feed_core(
    i.taste, i.negative, i.excluded_brand_ids, i.soft_brands, i.never_categories,
    i.never_styles, i.excluded_ids, i.tag_categories, i.tag_styles, i.tag_brands, p_limit
  ) r
  join public.products pr on pr.id = r.id
  order by r.sort_key;
end;
$$;

revoke execute on function public.rank_products_for_user(uuid, int) from public, anon;
grant execute on function public.rank_products_for_user(uuid, int) to authenticated, service_role;

notify pgrst, 'reload schema';
