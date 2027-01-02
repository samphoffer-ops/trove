# Launch audit: open v1.0 issues (2026-12-29)

Audited at `main` @ `74b086a`. The App Review submission is set for **Jan 8, 2027**.

**Method.** I read each issue and its "Done when", then checked `mobile/`,
`supabase/migrations`, `supabase/functions` and the merged PRs. I ran
`supabase/tests/run.sh` on a fresh local Postgres: every migration applies,
309 checks pass and 1 fails (#200). In the simulator ("Trove 110", signed in)
I checked the feed header and the profile screen. Nothing was closed or fixed.

**Decisions applied on top of older issue text:**
- No Board reordering: newest first, the lead piece is the cover.
- DMs, profiles and following are in 1.0.
- Sign-in is email, Google and Apple.
- No men's/women's onboarding question.
- Board delete shipped in #242.

## Headline

1. **DMs are the biggest gap.** The app's DM screens still run on the legacy
   `shares` table. The 035 thread model (`threads`, `messages`, `inbox_threads()`,
   realtime) exists in the database, but the app never calls it. Worse, **nothing
   in the app opens the inbox**. The header DMs button was removed in #53
   (`02afea3`), and the only ways in are a push tap or a profile's Message
   button. The simulator confirms it: the header has only Profile and Settings,
   and the profile screen has no messages link.
2. **Account deletion has no Sign in with Apple token revocation.** Apple
   requires it when an app offers Sign in with Apple. Open PR #117 already does
   this, along with the `brands.approved_by` FK fix and a success screen, but it
   has conflicted with main since Nov 2.
3. **Board notes (#229) and the public Board link (#230) are not started.**
   Both came into 1.0 on Dec 28. #230 is the largest item left (hosting,
   universal links, preview images).
4. **Nothing alerts Sam to a DM report (#192).** Guideline 1.2's 24-hour
   window depends on checking the dashboard by hand.

## Table

Size: **S** = a few hours, **M** = about a day, **L** = 2–4 days.

| # | Issue | Status | Evidence | What's missing | Size |
|---|---|---|---|---|---|
| 22 | Supabase schema | **Done** | `run.sh` applies `schema.sql` and all 60 migrations (002–065) to an empty Postgres with no errors (`auth`/`storage` stubbed). | Nothing. Side note: Sam's iCloud checkout has untracked `* 2.sql` duplicates in `supabase/migrations`, which `run.sh`'s glob would also apply. Run it from a clean clone, or delete the duplicates. | — |
| 25 | Onboarding taste capture | **Done** | `onboarding.tsx` → `completeOnboarding` saves the answers. #238 (ranking 0.3) seeds the taste vector from them, and test `064: onboarding yes picks seed the taste (92/100)` passes. The simulator feed shows "Your edit". | Nothing. | — |
| 26 | Feed | **Done** | `MasonryGrid` + `rank_products_for_user` (#106, #126, #236, #237). Infinite scroll in `(tabs)/feed.tsx` (`PAGE_SIZE` 30 over the ranked slice), a quiet loading state, a coral empty state ("That's everything, for now") and pull-to-refresh (#114). | Nothing. | — |
| 28 | Boards: create, save, rename, delete | **Done** (reorder dropped by decision) | Create `board/new.tsx`, save `save.tsx` (#122), rename and privacy `board/edit.tsx` (#204), delete (#242), and all writes go to Supabase in `useBoardStore`. Editorial layout (#233). | Nothing. Reordering is out per the 2026-12-28 decision. | — |
| 29 | Settings with in-app account deletion | **Partly done** | Settings → Delete account (two Alerts) → `smooth-api` = `delete-account`. The function removes `avatars/` and `board-covers/` files and then deletes the auth user, and DB rows cascade (#247). CI deploys it as `smooth-api` (#254). | (a) **Sign in with Apple token revocation** (`/auth/revoke`) is missing; App Review requires it for apps with Sign in with Apple. Needs the Apple .p8 secrets. (b) `brands.approved_by` has no `on delete` rule, so deleting an account that approved a brand (Sam's admin account) fails with an FK error. (c) There's no "account deleted" confirmation; the app just signs out. All three are in **PR #117** (open since Nov 2, `CONFLICTING`), which needs a rebase onto 065 (renumber its `034_…` migration). (d) Storage cleanup in production is being handled separately (see the coordinator). | M |
| 92 | DMs: inbox screen | **Partly done** | `inbox/index.tsx` groups `shares` you *received* by sender, with a preview, an unread badge, an empty state and search. | (a) **Conversations you started don't appear** until the other person replies, because `fetchInbox` selects only `recipient_id = me`. (b) No loading state: "Nothing yet" flashes while it loads. (c) It isn't on the 035 thread model (`inbox_threads()`). Sam to choose: fix it on `shares` (S–M) or move the client to threads (L, covers #93 too). | M |
| 93 | DMs: thread screen | **Partly done** | `inbox/[userId].tsx` reads and sends; sends persist to `shares`; filter errors keep the draft. | **New messages don't appear without a reload** unless a foreground push arrives (`suppressForegroundPush` reloads the thread). There's no realtime subscription, and `shares` isn't in the `supabase_realtime` publication (only `messages` is). | S–M |
| 94 | DMs: header entry point | **Not started** (removed) | The feed's inbox button was removed in #53 (`02afea3`). `GlassHeader.tsx` has only the logo, Profile and Settings. The simulator confirms this. No code path pushes `/inbox`. `useShareStore.unreadCount` is computed but shown nowhere. | A glass DMs button with an unread dot, plus the legibility check. Without it the inbox is unreachable. | S |
| 95 | DMs: start a conversation | **Done** | The public profile's Message button (`user/[id].tsx`, shown when `can_message`) opens `inbox/[userId]`, and the first send creates the conversation. | Nothing for this issue. The thread then can't be found again until the other person replies (see #92 a). | — |
| 96 | DMs: report and block | **Done** | PR #188 (merged, "Closes #96"). Long-press a message → Report, the ••• menu → Report/Block, RLS blocks sends both ways (048), `reports` + `moderation_queue`, and Settings → Blocked accounts. SQL tests pass. | Nothing for this issue. The 24-hour alerting is #192. | — |
| 97 | DMs: content filtering | **Done** | PR #191 (merged, "Closes #97"). `049_dm_content_filter.sql` adds `before insert/update` triggers on **both** `shares` and `messages`; flagged text is rejected (TR001) and the app keeps the draft with a neutral alert. | Nothing. | — |
| 98 | Published contact info | **Partly done** | The support URL `shoptrove.app/contact` loads, and the `hello@`, `support@` and `privacy@` mailboxes work (`docs/app-store-listing.md`). In the app, the emails appear only inside the Terms and Privacy text. | A visible **Contact / Support row in Settings** (a `mailto:support@…` or a link to `/contact`). | S |
| 192 | Moderation: alert Sam on a report | **Not started** | No trigger, webhook, `pg_net` call or email function on `public.reports`. | The recommended option 1: an `after insert` on `reports` → an edge function → email (for example Resend) with the reason, username, snapshot and id. Needs an email API key from Sam. | S–M |
| 200 | SQL test `035 block: inbox flags blocked_by_me` | **Not started** (diagnosed) | Fails on main (the only failure of 310 checks). | Update the test; see the next section. | S |
| 229 | Boards: personal notes | **Not started** | There's no `note` column on `board_items`, no note UI, and no Board report path. | Everything in the issue: the column with a 140-character check, a filter trigger on notes and Board names, the menu → form sheet, a caption, reporting a Board plus a `moderation_queue` change, SQL tests, `docs/moderation.md`, and listing/Privacy/Terms notes. | L |
| 230 | Boards: public web link | **Not started** | No `share_slug`, no `/b/` route, no `associatedDomains` or `apple-app-site-association`, and no share button in the Board header. | Everything: a hosting choice (the site is on Vercel now, #253), slug + RPC + RLS, the page with OG image, go-credit and disclosure, universal links, the share/stop-sharing UI and events. Needs real-device testing. | L+ |
| 47 | Feedback form and weekly fix cycle | **Not started** | No feedback form in the app or docs. It depends on the TestFlight groups (#44–#46). | Choose a form (TestFlight's built-in screenshot feedback may be enough), then ship one fix build from it. | S + process |

## #200: the test is wrong, the code is right

`supabase/tests/035_dm_threads_test.sql:165` expects
`inbox_threads()` to return the thread with a person D blocked, with
`blocked_by_me = true`. Migration `048_dm_report_block.sql` (#96) replaced
`inbox_threads()` on purpose (comment at lines 121–123). It now filters out
threads whose other person the caller blocked (`not exists … user_blocks …`,
lines 177–180) and returns `false` for `blocked_by_me` to keep the column
contract. So the `select` returns no row, `tst.ok` gets `null`, and the test
fails.

This is the designed behavior: the app's "blocking hides the thread" and
Settings → Blocked accounts are built on it. **Fix the test, not the code.**
Assert `not exists (select 1 from inbox_threads() where thread_id = ad)` for
the blocker. The blocked side's check on line 176 (`not blocked_by_me`) still
holds. Size S. The app doesn't call `inbox_threads()` today in any case (see
#92).

## Proposed close comments (need Sam's OK; nothing has been closed)

- **#22**: "Done. All migrations apply cleanly to a fresh database: `supabase/tests/run.sh` runs `schema.sql` plus migrations 002–065 on an empty Postgres (launch audit, 2026-12-29)."
- **#25**: "Done. Onboarding saves the taste answers (`completeOnboarding`), and since #238 they seed the taste vector that ranks the feed. The SQL test `onboarding yes picks seed the taste` passes."
- **#26**: "Done. The masonry feed is ranked by `rank_products_for_user` (#106/#126/#236/#237), loads 30 more cards on scroll, and has the quiet loading state, the coral empty state and pull-to-refresh (#78, #114)."
- **#28**: "Done. Create, save (#122), rename (#204) and delete (#242) all persist. Reordering was dropped on 2026-12-28: Boards are newest first and the lead piece is the cover."
- **#95**: "Done. A public profile's Message button opens a thread with that person (#198). Making started threads show in the inbox is tracked under #92."
- **#96**: "Done in #188: report a message or a user, block from the thread, sends blocked both ways, and reports in `moderation_queue`. Alerting Sam within 24 hours is #192."
- **#97**: "Done in #191: `049_dm_content_filter.sql` checks every message (`shares` and `messages`) before insert or update and rejects flagged text. The app keeps the draft."

## Not audited (Sam's App Store Connect, legal and admin issues)

#8 (scope freeze), #10 (image rights), #15 (LLC/EIN), #16 (Apple Developer),
#17 (trademark), #37–#42 (App Store Connect record, screenshots, listing, privacy
labels, age rating, review notes and demo account), #44–#46 (TestFlight), #49
(submit Jan 8), #50 (release). Also open but outside this audit: #20 (affiliate
disclosure text), #32/#33 (catalog intake), #48 (on-device design pass), #232
(catalog data quality), #249 (Skimlinks after launch), #250 (Shopify ld_json
scraper bug).

Note for #42: the demo account will need a second account to show DMs to the
reviewer, and the inbox can't be reached until #94 lands.

## Suggested order for the last week

1. #94 header DMs button + #92 inbox fixes + #93 realtime (or the move to threads; Sam to choose). Without #94, DMs can't be found at all.
2. #29: rebase PR #117 (Apple revoke, FK fix, success screen) and set the Apple secrets.
3. #98 Settings support row, #200 test fix, #192 report email.
4. #229 notes, then #230 public link. Board sharing is the largest piece: if the week runs short, it's the one to move to 1.0.1, and that call is Sam's.
