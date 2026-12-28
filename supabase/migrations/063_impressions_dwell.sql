-- Ranking plan step 0.1 (#226): log what the feed showed, and how long
-- product pages stay open. docs/ranking-plan.md, Phase 0 and Appendix D.
--
-- Impressions get their own narrow table instead of more rows in `events`:
--   * Volume. At ~200 impressions per active user per day they outnumber
--     every other event by about 100 to 1. Kept apart, they don't bloat the
--     events indexes that ranking reads (saves, opens) on every feed load.
--   * Size. A fixed shape with typed columns is about half the bytes of an
--     events row with a jsonb properties blob, and drops the identity column
--     and its primary-key index, which nothing here needs.
--   * Roll-up. The nightly roll-up (Phase 1, product_stats) scans one day of
--     this table by time. A BRIN index on an append-only timestamp does that
--     for a few pages of index, and old raw rows can later be trimmed by
--     time without touching events.
-- Dwell is one row per product page close, about as many as product_open,
-- so it stays in `events` as a new type.
--
-- Like events, product_id has no FK: refresh and dead-link checks remove
-- products, and the history should survive. user_id cascades so in-app
-- account deletion takes a user's impressions with them.
create table public.impressions (
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  -- One per feed load, generated on the client. Also stamped on the
  -- product_open / save / not_for_me / dwell / click_out events that come
  -- from that feed (events.properties->>'feed_id'), so they join here.
  feed_id    uuid not null,
  product_id text not null,
  -- Slot in the order the feed laid cards out, from 0.
  position   smallint not null check (position >= 0),
  section    text not null check (section in ('grid', 'just_in', 'edit', 'new_from_brand', 'following')),
  -- Server time, not the client's, so it orders correctly against events
  -- (also server-stamped). Batches flush within seconds of the card showing.
  shown_at   timestamptz not null default now()
);

-- Nightly roll-up: "everything shown yesterday".
create index impressions_shown_at_brin on public.impressions using brin (shown_at);
-- Per-user questions (cards scrolled before first save, first-session save
-- rate) and the account-deletion cascade, which would otherwise scan.
create index impressions_user_shown_at on public.impressions (user_id, shown_at);

-- Insert-only for clients, and only as themselves. No select, update or
-- delete policies: analytics reads go through the service role.
alter table public.impressions enable row level security;
create policy "impressions_insert_own" on public.impressions
  for insert to authenticated with check (auth.uid() = user_id);

-- Dwell: how long a product page stayed open (properties.ms).
alter table public.events drop constraint events_type_check;
alter table public.events add constraint events_type_check
  check (type in ('save', 'product_open', 'click_out', 'not_for_me', 'dwell'));
