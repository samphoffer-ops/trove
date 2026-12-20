-- ----------------------------------------------------------------
-- Trove – dead-link check (#35)
-- Run in: Dashboard → SQL Editor → New query → Run  (after 046)
-- ----------------------------------------------------------------

-- A product's page or image can die between refreshes: the store takes
-- the page down, moves its images, or (Aether Apparel, 2026-12-20) its
-- product URLs 404 while the brand is still listed. The refresh only
-- notices what's missing from a complete store read, and ld_json brands
-- never get one. So this checks every live product's links directly and
-- hides the ones that are dead.
--
--   * product_link_checks: one row per checked product, with the last
--     verdict and when to look again. Cascades away when the product is
--     archived (046), so a restocked product is checked afresh.
--   * link_check_claim(): the next products to check. Never-checked ones
--     first (new arrivals are checked within minutes of landing), then
--     whatever is due. At most one product per brand per call, so no
--     store sees more than a request or two a minute; Shopify answers a
--     burst with 429s.
--   * link_check_report(): records the results. A dead link (404/410, a
--     redirect to the home page, an image URL that serves a web page)
--     sets the product to 'stale', which RLS and every feed query already
--     leave out. When a later check finds it working, it's active again.
--     "Unknown" results (bot walls, 5xx, timeouts) change nothing.
--   * Re-checks: ok after 7 days, dead or unknown after 1 day.
--   * pg_cron calls catalog-intake's check_links every minute (pg_net).
--     At 15 products a call that's ~21,600 a day: the first pass over the
--     ~123k live products takes about six days, then it keeps up.
--
-- catalog-intake's refresh keeps a stale product stale (it doesn't flip
-- it back to active just because the store still lists it) unless its URL
-- or image changed, and archives it like any other when the store drops it.

create table if not exists public.product_link_checks (
  product_id    text primary key references public.products (id) on delete cascade,
  claimed_at    timestamptz,
  checked_at    timestamptz,
  next_check_at timestamptz not null default now(),
  verdict       text check (verdict in ('ok', 'dead', 'unknown')),
  page_status   int,
  image_status  int,
  reason        text,
  dead_since    timestamptz
);
create index if not exists product_link_checks_due on public.product_link_checks (next_check_at);
create index if not exists product_link_checks_dead on public.product_link_checks (verdict) where verdict = 'dead';

alter table public.product_link_checks enable row level security;
revoke all on public.product_link_checks from anon, authenticated;

-- Hands out up to p_limit products, at most p_per_brand per brand, and
-- marks them claimed for an hour so overlapping calls don't repeat them.
create or replace function public.link_check_claim(p_limit int default 15, p_per_brand int default 1)
returns table (id text, url text, image text)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
begin
  return query
  with fresh as (
    -- Never checked: the first few of each approved brand.
    select u.id, u.url, u.image, b.id as brand_id, 0 as prio, null::timestamptz as due
    from brands b
    cross join lateral (
      select p.id, p.url, p.image from products p
      where p.brand_id = b.id and p.status = 'active'
        and not exists (select 1 from product_link_checks c where c.product_id = p.id)
      limit p_per_brand
    ) u
    where b.status = 'approved'
  ), recheck as (
    select p.id, p.url, p.image, p.brand_id, 1 as prio, c.next_check_at as due
    from product_link_checks c
    join products p on p.id = c.product_id
    where c.next_check_at <= now() and p.status in ('active', 'stale')
    order by c.next_check_at
    limit 2000
  ), ranked as (
    select x.*, row_number() over (partition by x.brand_id order by x.prio, x.due) as rn
    from (select * from fresh union all select * from recheck) x
  ), picked as (
    select r.id, r.url, r.image from ranked r
    where r.rn <= p_per_brand
    order by r.prio, r.due nulls first, random()
    limit p_limit
  ), claimed as (
    insert into product_link_checks as c (product_id, claimed_at, next_check_at)
    select picked.id, now(), now() + interval '1 hour' from picked
    on conflict (product_id) do update
      set claimed_at = excluded.claimed_at, next_check_at = excluded.next_check_at
    returning c.product_id
  )
  select picked.id, picked.url, picked.image
  from picked join claimed on claimed.product_id = picked.id;
end $$;

-- p_results: [{ "id", "verdict": ok|dead|unknown, "page_status",
-- "image_status", "reason" }]. Returns how many products it hid and how
-- many it brought back.
create or replace function public.link_check_report(p_results jsonb)
returns table (hidden int, restored int)
language sql security definer set search_path = public as $$
  with r as (
    select distinct on (x.id) x.id, x.verdict, x.page_status, x.image_status, left(x.reason, 500) as reason
    from jsonb_to_recordset(p_results) as x(id text, verdict text, page_status int, image_status int, reason text)
    where x.verdict in ('ok', 'dead', 'unknown')
    order by x.id
  ), logged as (
    update product_link_checks c
    set checked_at = now(), claimed_at = null, verdict = r.verdict,
        page_status = r.page_status, image_status = r.image_status, reason = r.reason,
        dead_since = case r.verdict when 'dead' then coalesce(c.dead_since, now())
                                    when 'ok' then null else c.dead_since end,
        next_check_at = now() + case r.verdict when 'ok' then interval '7 days' else interval '1 day' end
    from r
    where c.product_id = r.id
    returning 1
  ), hid as (
    update products p set status = 'stale'
    from r
    where p.id = r.id and r.verdict = 'dead' and p.status = 'active'
    returning 1
  ), back as (
    update products p set status = 'active'
    from r
    where p.id = r.id and r.verdict = 'ok' and p.status = 'stale'
    returning 1
  )
  select (select count(*) from hid)::int, (select count(*) from back)::int
  where (select count(*) from logged) >= 0;
$$;

-- Per brand: how much of its catalog is checked and how much is hidden.
create or replace view public.link_check_by_brand with (security_invoker = true) as
select
  b.name, b.domain,
  count(*) filter (where p.status = 'active') as active,
  count(*) filter (where p.status = 'stale')  as hidden_dead,
  count(c.product_id)                         as checked,
  count(*) filter (where c.verdict = 'unknown') as last_unknown,
  max(c.checked_at)                           as last_checked_at
from brands b
join products p on p.brand_id = b.id
left join product_link_checks c on c.product_id = p.id
where b.status = 'approved'
group by b.id
order by hidden_dead desc, b.name;
revoke all on public.link_check_by_brand from anon, authenticated;

revoke all on function public.link_check_claim(int, int)  from public, anon, authenticated;
revoke all on function public.link_check_report(jsonb)    from public, anon, authenticated;
grant execute on function public.link_check_claim(int, int) to service_role;
grant execute on function public.link_check_report(jsonb)   to service_role;

-- The schedule. Skipped on a plain Postgres without pg_cron/pg_net
-- (supabase/tests/run.sh). The URL and anon key are the public ones the
-- app and the GitHub workflows already use.
do $$
begin
  if not exists (select 1 from pg_available_extensions where name = 'pg_cron')
     or not exists (select 1 from pg_available_extensions where name = 'pg_net') then
    raise notice 'pg_cron/pg_net not available: schedule not created';
    return;
  end if;

  create extension if not exists pg_cron;
  create extension if not exists pg_net;

  perform cron.schedule('catalog-link-check', '* * * * *',
    $cmd$select net.http_post(
      url := 'https://xxyserlkigllpmtxzlsa.supabase.co/functions/v1/catalog-intake',
      body := '{"action":"check_links"}'::jsonb,
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'apikey', 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inh4eXNlcmxraWdsbHBtdHh6bHNhIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODE2MjQ2NzEsImV4cCI6MjA5NzIwMDY3MX0.69xsoMopJi39sCbHmQZC3I-AeZiP-aKg9KQns4CS6uk',
        'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inh4eXNlcmxraWdsbHBtdHh6bHNhIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODE2MjQ2NzEsImV4cCI6MjA5NzIwMDY3MX0.69xsoMopJi39sCbHmQZC3I-AeZiP-aKg9KQns4CS6uk'),
      timeout_milliseconds := 30000
    )$cmd$);
end $$;
