-- ----------------------------------------------------------------
-- 066 · Live DMs on shares (#93)
-- Run in: Dashboard → SQL Editor → New query → Run
-- Query name: "066 shares realtime (#93)"
-- ----------------------------------------------------------------
-- The app's DMs run on public.shares (the 035 threads/messages model is
-- unused until after launch). The thread screen subscribes to new shares
-- with Supabase Realtime, which only streams tables in the
-- supabase_realtime publication; 035 added messages but never shares.
--
-- Realtime checks each change against the subscriber's select policy, so
-- shares_read (048) still decides who receives what: only the sender and
-- the recipient, and never a row from someone the recipient blocked.
-- Nothing else changes: no new grants or policies.

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'shares'
     ) then
    alter publication supabase_realtime add table public.shares;
  end if;
end;
$$;

-- Check (should return one row):
--   select * from pg_publication_tables
--   where pubname = 'supabase_realtime' and tablename = 'shares';
