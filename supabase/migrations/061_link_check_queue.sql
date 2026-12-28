-- ----------------------------------------------------------------
-- Trove – dead-link check runs at its planned pace (#211)
-- Run in: Dashboard → SQL Editor → New query → Run  (after 054, once
-- the catalog-intake deploy from the same PR is green)
-- ----------------------------------------------------------------

-- 054's link_check_claim found never-checked products by walking each
-- approved brand's products in id order and asking product_link_checks
-- about each one until it hit an unchecked product. Every call re-walked
-- every brand's already-checked prefix, so the claim got slower as the
-- first pass went on. By 2026-12-28 that part took ~32 s, past the API
-- role's statement timeout: 174 of 180 calls in three hours failed, and
-- the check ran at ~3,600 products a day instead of ~21,600.
--
-- Now every product that needs checking already has a row in
-- product_link_checks, with its brand, so the claim is one short index
-- probe per brand on (brand_id, next_check_at):
--
--   * brand_id on product_link_checks, filled from products.
--   * Every active product without a row gets one, due at -infinity, so
--     never-checked products still come before ordinary rechecks.
--   * A trigger on products keeps that true: a new active product gets a
--     row, and a product whose page or image URL changes is due at once.
--   * Every product hidden as dead is due at -infinity too, so it's
--     rechecked first. The catalog-intake deploy in this PR sends a real
--     Accept-Language; Deno's default "*" made Shopify redirect some live
--     product pages to the home page, and those products come back on
--     that recheck.

alter table public.product_link_checks add column if not exists brand_id uuid;

update public.product_link_checks c
set brand_id = p.brand_id
from public.products p
where p.id = c.product_id and c.brand_id is distinct from p.brand_id;

insert into public.product_link_checks (product_id, brand_id, next_check_at)
select p.id, p.brand_id, '-infinity'
from public.products p
where p.status = 'active'
on conflict (product_id) do nothing;

update public.product_link_checks
set next_check_at = '-infinity'
where verdict = 'dead';

create index if not exists product_link_checks_brand_due
  on public.product_link_checks (brand_id, next_check_at);

-- Keeps the queue filled. Runs after the row is written, as the table's
-- owner, so catalog-intake's upserts don't need rights on the queue.
create or replace function public.link_check_enqueue()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status <> 'active' then
    return null;
  end if;
  if tg_op = 'UPDATE' and (old.url is distinct from new.url or old.image is distinct from new.image) then
    insert into product_link_checks (product_id, brand_id, next_check_at)
    values (new.id, new.brand_id, '-infinity')
    on conflict (product_id) do update
      set brand_id = excluded.brand_id, next_check_at = excluded.next_check_at, claimed_at = null;
  elsif tg_op = 'INSERT' or old.status is distinct from new.status then
    insert into product_link_checks (product_id, brand_id, next_check_at)
    values (new.id, new.brand_id, '-infinity')
    on conflict (product_id) do nothing;
  end if;
  return null;
end $$;

revoke all on function public.link_check_enqueue() from public, anon, authenticated;

drop trigger if exists products_link_check_enqueue on public.products;
create trigger products_link_check_enqueue
  after insert or update of status, url, image on public.products
  for each row execute function public.link_check_enqueue();

-- Same contract as 054: up to p_limit products, at most p_per_brand per
-- brand, never-checked and dead ones first, then by when they're due;
-- claimed for an hour so overlapping calls don't repeat them.
create or replace function public.link_check_claim(p_limit int default 15, p_per_brand int default 1)
returns table (id text, url text, image text)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
begin
  return query
  with picked as (
    select d.product_id, d.url, d.image
    from brands b
    cross join lateral (
      select c.product_id, p.url, p.image, c.next_check_at
      from product_link_checks c
      join products p on p.id = c.product_id
      where c.brand_id = b.id and c.next_check_at <= now()
        and p.status in ('active', 'stale')
      order by c.next_check_at
      limit p_per_brand
    ) d
    where b.status = 'approved'
    order by d.next_check_at, random()
    limit p_limit
  ), claimed as (
    update product_link_checks c
    set claimed_at = now(), next_check_at = now() + interval '1 hour'
    from picked
    where c.product_id = picked.product_id
    returning c.product_id
  )
  select picked.product_id, picked.url, picked.image
  from picked join claimed on claimed.product_id = picked.product_id;
end $$;

revoke all on function public.link_check_claim(int, int) from public, anon, authenticated;
grant execute on function public.link_check_claim(int, int) to service_role;

-- Queued rows exist before a product is checked, so "checked" now counts
-- the ones with a result.
create or replace view public.link_check_by_brand with (security_invoker = true) as
select
  b.name, b.domain,
  count(*) filter (where p.status = 'active') as active,
  count(*) filter (where p.status = 'stale')  as hidden_dead,
  count(c.checked_at)                         as checked,
  count(*) filter (where c.verdict = 'unknown') as last_unknown,
  max(c.checked_at)                           as last_checked_at
from brands b
join products p on p.brand_id = b.id
left join product_link_checks c on c.product_id = p.id
where b.status = 'approved'
group by b.id
order by hidden_dead desc, b.name;
revoke all on public.link_check_by_brand from anon, authenticated;
