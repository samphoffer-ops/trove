-- ----------------------------------------------------------------
-- Trove – price-drop alerts on saved products (#104)
-- Run in: Dashboard → SQL Editor → New query → Run
-- Query name: "059 price drop alerts (#104)". Safe to re-run.
-- Needs 052_push_tokens.sql. Deploy the price-drop-alerts Edge Function
-- before running this.
-- ----------------------------------------------------------------

-- How it works:
--
--   1. The catalog refresh (053) updates products.price. A trigger notes a
--      real drop in price_drops (see "What counts as a drop" below).
--   2. Once a day, after the refresh has had time to finish, pg_cron calls
--      the price-drop-alerts Edge Function. It asks
--      price_drop_notifications() for one line per person who saved a
--      dropped product, and sends each person one push (type
--      'price_drops', so the Settings switch from 052 applies).
--   3. price_drop_alerts remembers the price each person was told about,
--      so a product that bounces back up and down to the same price
--      doesn't alert twice. Only a new low does.
--
-- What counts as a drop: at least 5% lower, compared in the store's own
-- currency. Non-US stores are stored in USD converted at the day's FX rate
-- (024), so comparing USD would turn exchange-rate wobble into fake sales.

create table if not exists public.price_drops (
  id           bigint generated always as identity primary key,
  product_id   text not null,
  currency     text not null,
  old_amount   numeric(10,2) not null,
  new_amount   numeric(10,2) not null,
  detected_at  timestamptz not null default now(),
  notified_at  timestamptz
);
create index if not exists price_drops_pending_idx on public.price_drops (product_id) where notified_at is null;

create table if not exists public.price_drop_alerts (
  user_id     uuid not null references auth.users(id) on delete cascade,
  product_id  text not null,
  currency    text not null,
  amount      numeric(10,2) not null,
  alerted_at  timestamptz not null default now(),
  primary key (user_id, product_id)
);

alter table public.price_drops       enable row level security;
alter table public.price_drop_alerts enable row level security;
revoke all on public.price_drops, public.price_drop_alerts from anon, authenticated;

-- The store's own price: the one non-USD entry in `prices` if there is
-- one, else USD.
create or replace function public.product_base_price(p_prices jsonb, p_usd numeric)
returns table (currency text, amount numeric)
language sql
immutable
as $$
  select coalesce(k.key, 'USD'), coalesce((k.value)::numeric, p_usd)
  from (select 1) one
  left join lateral (
    select key, value from jsonb_each_text(coalesce(p_prices, '{}'::jsonb))
     where key <> 'USD' and value ~ '^[0-9]+(\.[0-9]+)?$'
     order by key limit 1
  ) k on true;
$$;

create or replace function public.note_price_drop()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  o record;
  n record;
begin
  if new.status is distinct from 'active' then return new; end if;
  select * into o from public.product_base_price(old.prices, old.price);
  select * into n from public.product_base_price(new.prices, new.price);
  if o.currency = n.currency and n.amount > 0 and n.amount <= o.amount * 0.95 then
    insert into public.price_drops (product_id, currency, old_amount, new_amount)
    values (new.id, n.currency, o.amount, n.amount);
  end if;
  return new;
exception when others then
  -- Never let alert bookkeeping stop a catalog write.
  raise warning 'note_price_drop: %', sqlerrm;
  return new;
end;
$$;

drop trigger if exists note_price_drop on public.products;
create trigger note_price_drop
  after update of price, prices on public.products
  for each row
  when (old.price is distinct from new.price or old.prices is distinct from new.prices)
  execute function public.note_price_drop();

-- One line per person to tell, and marks it told (at most once: a push
-- that fails isn't retried, so nobody gets a duplicate).
--
-- A person is told about a saved product when it has an unsent drop from
-- the last 3 days, is still active, and its current price is below both
-- the price before the drop and anything they were told about before.
-- Several products for one person become one line: `products` is the
-- count, and the biggest drop (by percent) is the one named.
create or replace function public.price_drop_notifications()
returns table (
  user_id      uuid,
  products     int,
  product_id   text,
  product_name text,
  brand        text,
  percent_off  int
)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
begin
  create temp table if not exists _pd_lines (
    user_id uuid, product_id text, product_name text, brand text,
    currency text, was numeric, now_amount numeric
  ) on commit drop;
  truncate _pd_lines;

  -- Pending drops: the earliest "before" price and the product's current one.
  insert into _pd_lines
  with pending as (
    select d.product_id, d.currency, max(d.old_amount) as was
      from public.price_drops d
     where d.notified_at is null and d.detected_at > now() - interval '3 days'
     group by d.product_id, d.currency
  ),
  current as (
    select p.id, p.name, p.brand, b.currency, b.amount
      from pending pd
      join public.products p on p.id = pd.product_id and p.status = 'active'
      cross join lateral public.product_base_price(p.prices, p.price) b
  ),
  savers as (
    select distinct bo.user_id, bi.product_id
      from public.board_items bi
      join public.boards bo on bo.id = bi.board_id
     where bi.product_id in (select product_id from pending)
  )
  select s.user_id, c.id, c.name, c.brand, c.currency, pd.was, c.amount
    from savers s
    join current c on c.id = s.product_id
    join pending pd on pd.product_id = c.id and pd.currency = c.currency
    left join public.price_drop_alerts a
      on a.user_id = s.user_id and a.product_id = c.id and a.currency = c.currency
   where c.amount <= pd.was * 0.95
     and (a.amount is null or c.amount < a.amount);

  insert into public.price_drop_alerts as a (user_id, product_id, currency, amount, alerted_at)
  select l.user_id, l.product_id, l.currency, l.now_amount, now() from _pd_lines l
  on conflict (user_id, product_id) do update
    set currency = excluded.currency, amount = excluded.amount, alerted_at = excluded.alerted_at;

  update public.price_drops d set notified_at = now()
   where d.notified_at is null;

  return query
    select distinct on (l.user_id)
           l.user_id,
           (count(*) over (partition by l.user_id))::int,
           l.product_id, l.product_name, l.brand,
           round(100 * (1 - l.now_amount / l.was))::int
      from _pd_lines l
     order by l.user_id, (l.now_amount / l.was), l.product_id;
end;
$$;

revoke execute on function public.note_price_drop()          from public, anon, authenticated;
revoke execute on function public.price_drop_notifications() from public, anon, authenticated;
grant  execute on function public.price_drop_notifications() to service_role;

-- ----------------------------------------------------------------
-- Daily at 16:00 UTC (morning in the US, afternoon in Europe), well after
-- the 06:00 refresh. Skipped without pg_cron (supabase/tests/run.sh).
-- ----------------------------------------------------------------

do $$
begin
  if not exists (select 1 from pg_available_extensions where name = 'pg_cron')
     or not exists (select 1 from pg_available_extensions where name = 'pg_net') then
    raise notice 'pg_cron/pg_net not available: price-drop-alerts not scheduled';
    return;
  end if;

  create extension if not exists pg_cron;
  create extension if not exists pg_net;

  perform cron.schedule('price-drop-alerts', '0 16 * * *',
    $cmd$select net.http_post(
      url := 'https://xxyserlkigllpmtxzlsa.supabase.co/functions/v1/price-drop-alerts',
      body := '{}'::jsonb,
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'apikey', 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inh4eXNlcmxraWdsbHBtdHh6bHNhIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODE2MjQ2NzEsImV4cCI6MjA5NzIwMDY3MX0.69xsoMopJi39sCbHmQZC3I-AeZiP-aKg9KQns4CS6uk',
        'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inh4eXNlcmxraWdsbHBtdHh6bHNhIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODE2MjQ2NzEsImV4cCI6MjA5NzIwMDY3MX0.69xsoMopJi39sCbHmQZC3I-AeZiP-aKg9KQns4CS6uk'),
      timeout_milliseconds := 60000
    )$cmd$);
end $$;
