-- ----------------------------------------------------------------
-- Trove – 050: lock down updates on public.shares (#193)
-- Run in: Dashboard → SQL Editor → New query → Run
-- Name the query: "050 shares update lockdown (#193)"
-- ----------------------------------------------------------------
--
-- shares_update (003) was `for update using (auth.uid() = recipient_id)`
-- with no column limit and no `with check`. A recipient could rewrite the
-- message text, the product snapshot, or even sender_id / recipient_id on
-- a DM they received, which would also undercut report_user() (048),
-- since it snapshots the message text at report time.
--
-- The app only ever updates one column as the recipient: markRead() in
-- mobile/src/store/useShareStore.ts sets read_at. So after this migration:
--   * the recipient can set read_at on shares sent to them, and nothing else;
--   * the sender can't update their sent shares at all (unchanged: there
--     was never a sender update policy, and there still isn't);
--   * nobody can delete shares from the app (unchanged: no delete policy).
-- Server-side code using the service role and the SQL editor are not
-- affected.
--
-- Three layers, each enough on its own for the current app:
--   1. Column privileges: app roles may UPDATE only read_at.
--   2. Policy: recipient only, before and after the update (with check).
--   3. Trigger: rejects a change to any column but read_at from an app
--      request, so a later blanket `grant update` can't reopen this.
-- Safe to run more than once.

-- 1. Column privileges. Supabase grants ALL on public tables to anon and
--    authenticated by default; take UPDATE back and give only read_at.
revoke update on public.shares from anon, authenticated;
grant  update (read_at) on public.shares to authenticated;

-- 2. Policy: only the recipient, and the row must still be theirs after.
drop policy if exists "shares_update" on public.shares;
create policy "shares_update" on public.shares for update
  to authenticated
  using      (auth.uid() = recipient_id)
  with check (auth.uid() = recipient_id);

-- 3. Trigger: compare every column except read_at, so columns added later
--    are protected too. Only app requests (a signed-in user) are checked.
create or replace function public.shares_update_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if auth.uid() is not null
     and (to_jsonb(new) - 'read_at') is distinct from (to_jsonb(old) - 'read_at') then
    raise exception 'Only read_at can be changed on a share'
      using errcode = '42501';  -- insufficient_privilege
  end if;
  return new;
end;
$$;

drop trigger if exists shares_update_guard on public.shares;
create trigger shares_update_guard
  before update on public.shares
  for each row execute function public.shares_update_guard();
