# Moderation: DM reports and blocks

App Review guideline 1.2 requires a way to report users and messages, a way to block
users, and that reports get acted on within 24 hours. This is how Trove does that
(#96, migration `048_dm_report_block.sql`).

## What users can do

- **Report a message:** long-press a message someone sent you in a thread, then tap
  **Report message** and pick a reason.
- **Report a user:** tap **…** in the thread header or on their profile, then tap
  **Report {name}**.
- **Block:** tap **Block {name}** in the same **…** menu, or after sending a report. The
  blocked user can't message you. Your conversation is hidden from your inbox and
  unread count, and follows are removed in both directions. They aren't told.
- **Unblock:** go to Settings → Blocked accounts, or tap **…** → **Unblock** on their profile.

## Reviewing reports (daily, within 24 hours)

Reports are stored in `public.reports`. The app can't read them back. Review them in
the Supabase dashboard:

- **Table Editor → `moderation_queue`** (under Views), or
- **SQL Editor:** `select * from moderation_queue;`

The queue lists open reports, oldest first. Each row has:

- `waiting`: how long the report has been open
- the reason and any details
- who was reported, and `open_reports_on_user` (how many open reports that account has)
- the reported message as it was when it was reported (`message_body`, `message_product`)
- who reported it

The message is snapshotted, so the report stays readable even if the message or either
account is deleted later.

## Acting on a report

Run these in the SQL editor. Replace `<report id>` with the report's id, and `<user id>`
with the reported user's id, both from the queue.

**Remove the message** (a share today; a 035 message after #93):

```sql
delete from public.shares   where id = (select share_id   from public.reports where id = '<report id>');
delete from public.messages where id = (select message_id from public.reports where id = '<report id>');
```

**Remove the account:** go to Authentication → Users, find the user, and delete them.
This cascades to their profile, messages and blocks. Their reports stay, with the
usernames snapshotted.

**Close the report** after acting on it:

```sql
update public.reports
   set status = 'actioned', action_note = 'removed message', reviewed_at = now()
 where id = '<report id>';
```

**Dismiss a report** that needs no action:

```sql
update public.reports
   set status = 'dismissed', action_note = 'not a violation', reviewed_at = now()
 where id = '<report id>';
```

To close every open report against one account at once, use
`where reported_user_id = '<user id>' and status = 'open'`.
