# App Store listing: draft answers for App Store Connect

Drafts for Sam to approve and type into App Store Connect. Covers #39 (listing text and
URLs), #40 (privacy nutrition label) and #41 (age rating). Nothing here has been entered
yet. Every answer cites the code or the evidence behind it, as of `main` at `edba962`
(2026-12-28).

Sam answered the open questions on 2026-12-29. Their answers are in "Sam's answers"
directly below and are folded into the sections that follow. Only the name and the
subtitle are still open.

---

## Sam's answers (2026-12-29)

**Submission date: Friday, January 8, 2027**, with manual release (#49). Sam picked it
over Jan 4 and Jan 12. Jan 4 left six days, over New Year, with no TestFlight build yet.
Jan 8 still leaves a week before the M5 "Released" date (Jan 15) for one
rejection-and-resubmit cycle.

| Question | Answer |
| --- | --- |
| Name | **Open.** Sam is still thinking. Plain "Trove" is effectively taken: 26 live App Store apps start with "Trove", including the shopping app "TROVE: Shop With Clarity". The name needs a suffix, for example "Trove: …". |
| Subtitle | **Open.** Sam is still thinking. The drafts below were not chosen. |
| Category | **Primary Lifestyle, secondary Shopping.** |
| Keywords | Draft with `designer,boutique` swapped for `indie,sustainable` (100 characters). Re-check for overlap once the name and subtitle are set. |
| Copyright | **2027 Sam Hoffer.** Sam is enrolled as an individual, so the seller line also shows their personal name. |
| Apple Developer Program | Active, individual, in Sam's own name (#16). |
| Support URL | `https://shoptrove.app/contact`. Mail works now: Google Workspace is connected (MX `smtp.google.com`, SPF set, checked 2026-12-29). `hello@`, `support@` and `privacy@` all reach Sam. |
| Marketing URL | `https://shoptrove.app`. |
| Privacy Policy URL | `https://shoptrove.app/privacy-policy`. The text fixes are being drafted on `19-privacy-policy-text` (#19), for Sam to approve. |
| EULA | Apple's standard EULA. |
| Social Media capability | **Yes**, so the rating is **13+**. |
| Swimwear (mature or suggestive themes) | **None.** |
| Country as Coarse Location | **No.** |
| Sentry "Prevent Storing of IP Addresses" | **On** (Sam, 2026-12-29). |
| Affiliate disclosure in the description | Keep the draft paragraph **if Skimlinks is live before submission**, that is, the publisher account is approved and `SKIMLINKS_PUBLISHER_ID` is set for the `go` function. If it isn't, remove the commission paragraph and the matching line from the review notes. Nothing is earned until it's live. |
| Screenshots | **Six**, captioned, iPhone 6.9" only (1320×2868; `supportsTablet` is false): onboarding, feed, product detail, boards, board detail, and a DM thread between demo accounts. The 780×1688 captures in `mobile/assets/screenshots/` are too small to upload. |
| Demo account | A **seed script** sets up the boards, follows and a DM thread. Sam creates the email login and sets its password; the password goes only into App Store Connect. |

### Before submitting on Jan 8

- [ ] Name and subtitle chosen; name confirmed free in App Store Connect (#37)
- [ ] Privacy policy text approved and live (#19)
- [ ] Skimlinks live, or commission paragraph removed (see above)
- [ ] Six screenshots built and uploaded (#38)
- [ ] Demo account created and seeded; review notes entered (#42)
- [ ] TestFlight build tested (#44)

---

## 1. Listing text (#39)

### Name

**Open: Sam is choosing** (30 characters max). The listing name has to be unique on
the App Store, and plain "Trove" is effectively taken (see "Sam's answers"). Sam
didn't pick "Trove: Independent Clothing", "Trove: Independent Brands" or "Trove – Small
Label Clothing".

### Subtitle (30 characters max)

**Open: Sam is choosing.** None of these drafts was picked:

- Independent brands, your taste (30)
- Clothes from small labels (25)
- Small labels, ranked for you (28)

Apple indexes the name and subtitle for search, so the keywords below don't repeat
their words.

### Promotional text (170 characters max, editable without a new build)

> Clothing from independent brands, ranked to your taste. Say yes or no to a few
> pieces, and your feed starts there. Buy from the brand itself.

(141)

### Description (4,000 characters max)

> Trove is a place to find clothes from independent brands.
>
> Start by saying yes or no to a run of pieces. That's your taste profile, and your
> feed is built around it: a grid of clothing from small labels you might not have
> found on your own. It gets sharper the more you save, and anything you mark "not for
> me" stays out of the way.
>
> Save what you like to boards. Keep a board private, or make it public so other people
> can see what you're collecting. Follow people whose taste you trust, and see what they
> save.
>
> When something is right, tap through and buy it from the brand's own site. Trove
> doesn't sell anything itself. The brand handles your order, shipping and returns.
>
> Prices show in your country's currency, using the brand's own local price when it has
> one. Turn on alerts and Trove will tell you when something you saved drops in price.
>
> Send a piece to a friend, or talk it over, in messages. You can report or block anyone
> from any conversation or profile.
>
> Trove earns a commission from some brands when you buy through it. It doesn't change
> what you pay, and it doesn't change what you see: the feed is ranked to your taste,
> not to who pays.
>
> In Trove
> • A feed ranked to your taste
> • Boards, public or private
> • Following, and a feed of what the people you follow save
> • Messages, with report and block
> • Price-drop alerts on things you've saved
> • Sign in with Apple, Google or email
> • Delete your account any time, from Settings

(about 1,450 characters)

What each claim rests on:

| Claim | Evidence |
| --- | --- |
| Yes/no onboarding builds a taste profile | `mobile/app/onboarding.tsx`; `profiles.taste_*` columns (`supabase/migrations/002_taste_profile.sql`) |
| Feed ranked to taste, improves with saves, "not for me" | `rank_products_for_user` (latest in `040_rank_products_blurhash.sql`); `not_interested` table (`009_…`); `logEvent('not_for_me')` in `mobile/src/store/useProductsStore.ts` |
| Not ranked by who pays | No sponsored or promoted placement anywhere in `mobile/` or `supabase/migrations/` |
| Public or private boards | `060_board_privacy.sql` |
| Following, and a feed of follows' saves | `056_follows.sql`, `057_following_feed.sql` |
| Buy on the brand's site | `supabase/functions/go/handler.ts` (302 to the brand); `mobile/src/lib/navigation.ts` (opens Safari) |
| Local-currency prices | `026_country_picker.sql`, `024_us_pricing_and_catalog_coverage.sql`, `mobile/app/country.tsx` |
| Price-drop alerts | `059_price_drop_alerts.sql`, `supabase/functions/price-drop-alerts/` |
| Messages, report, block | `035_dm_threads.sql`, `048_dm_report_block.sql`, `docs/moderation.md` |
| Commission, same price | Skimlinks wrapping in `go/handler.ts` (`affiliateUrl`). Affiliate links don't change the shopper's price. #20 drafts the full disclosure. |
| Apple, Google, email sign-in | `mobile/src/lib/appleAuth.ts`, `mobile/src/lib/googleAuth.ts`, `mobile/app/(auth)/` |
| Delete account from Settings | `confirmDeleteAccount` in `mobile/app/settings.tsx`; `supabase/functions/delete-account/` |

### Keywords (100 characters max, comma-separated)

```
clothing,fashion,small labels,indie,sustainable,style,outfits,menswear,womenswear,wishlist,moodboard
```

(100, Sam's pick: `indie,sustainable` in place of `designer,boutique`) No spaces after commas, since spaces count toward the limit. Leaves out "Trove",
"independent", "brands" and "taste", which the name and subtitle already cover.

### URLs

| Field | Draft | Status |
| --- | --- | --- |
| Support URL (required) | `https://shoptrove.app/contact` | Loads (200). The page offers `hello@shoptrove.app`, which works: Google Workspace MX and SPF were in place on 2026-12-29. |
| Marketing URL (optional) | `https://shoptrove.app` (Sam: yes) | Loads (200), served from GitHub Pages (`mobile/public/CNAME`, `.github/workflows/deploy.yml`). |
| Privacy Policy URL (required, App Privacy section) | `https://shoptrove.app/privacy-policy` | Loads (200). The text needs updates first. See "Privacy policy gaps" below and #19. |
| Terms (custom EULA, optional) | Not used | Sam chose Apple's standard EULA. The terms still live at `https://shoptrove.app/terms`. |

### Other fields on the same page

- **Primary category:** Lifestyle. **Secondary:** Shopping. (Sam's pick.)
- **Copyright:** `2027 Sam Hoffer`.
- **App Review notes:** say that report, block and the content filter exist, and where
  (see section 3), and give a demo account. Sam provides the demo account; it isn't in
  this doc.

---

## 2. Privacy nutrition label (#40)

### Data used to track you

**None.** Trove doesn't link its data with other companies' data for advertising, and
it shares no user or device identifier with ad networks or data brokers.

- There are no ad SDKs and no IDFA access (`mobile/package.json`; no
  `NSUserTrackingUsageDescription` in `mobile/app.json`).
- Click-outs go to Skimlinks with the **product id only** (`xcust` in
  `affiliateUrl`, `supabase/functions/go/handler.ts`). The Trove user id (`u`) stays
  in Trove's own `events` table and isn't passed on. The redirect also sends
  `Referrer-Policy: no-referrer`.

So **no App Tracking Transparency prompt** is needed.

### Data collected

Answer "Yes, we collect data from this app," then tick these types.

| Category | Type | Linked to user? | Used for tracking? | Purposes | What and where |
| --- | --- | --- | --- | --- | --- |
| Contact Info | **Email Address** | Yes | No | App Functionality | Sign-in for all three methods (Supabase `auth.users`). Apple may give a relay address. |
| Contact Info | **Name** | Yes | No | App Functionality | Display name, filled from Apple's or Google's full name at sign-up (`appleAuth.ts:84–93`, `googleAuth.ts:74–85`) and editable in `edit-profile.tsx`. Shown on the public profile. |
| User Content | **Emails or Text Messages** | Yes | No | App Functionality | Direct messages and shared products (`messages` in `035_dm_threads.sql`; `shares` in `003_…`, `016_…`, `017_…`). |
| User Content | **Photos or Videos** | Yes | No | App Functionality | Profile photo and board covers, uploaded to Supabase Storage (`mobile/src/lib/uploadImage.ts`; `NSPhotoLibraryUsageDescription` and `NSCameraUsageDescription` in `app.json`). |
| User Content | **Other User Content** | Yes | No | App Functionality, Product Personalization | Username, bio (`013_profile_bio.sql`), boards and saves (`boards`, `board_items`), follows, onboarding taste picks (`002_taste_profile.sql`, `008_…shop_for`), reports (`048_…reports`). |
| Identifiers | **User ID** | Yes | No | App Functionality, Analytics | The Supabase user id, on every row above and on `events`; passed as `u` to `go` for click-out attribution (`mobile/src/lib/clickOut.ts`). |
| Usage Data | **Product Interaction** | Yes | No | App Functionality, Analytics, Product Personalization | `events` (save, product_open, click_out, not_for_me; `031_events.sql`, `mobile/src/lib/events.ts`), `product_views` (`010_taste_engine.sql`, `ProductDetailContent.tsx:122`), `not_interested`, `brand_follows`. These feed the ranking and the analytics reads. |
| Diagnostics | **Crash Data** | **No** | No | App Functionality | Sentry (`mobile/src/lib/crash.ts`). `beforeSend` deletes `event.user`, `sendDefaultPii: false`, emails and query strings are scrubbed. No performance tracing is set up, so **Performance Data** isn't ticked. |

### Not collected (leave unticked)

| Type | Why not |
| --- | --- |
| Health, Fitness, Financial Info, Purchases, Sensitive Info, Contacts, Audio, Gameplay, Customer Support | Nothing in the app touches them. Purchases happen on the brand's site and Trove never sees them (`go/handler.ts` only redirects). Contact is by email, outside the app (`mobile/app/contact.tsx`). |
| Precise Location | No location permission or API in `app.json` or `package.json`. |
| Search History | `search_products` takes the query as an RPC argument and stores nothing (`039_search_products_indexed.sql`, `041_product_search_table.sql`). |
| Browsing History | Trove can't see what people do on brand sites. |
| Advertising Data, Other Usage Data | No ads; the events above are all product interactions. |
| Device ID | No IDFA or IDFV is read. Push tokens (`052_push_tokens.sql`) are only used to deliver notifications. Apple's Device ID type is about identifiers like the advertising id, so this draft leaves it unticked. |
| Performance Data, Other Diagnostic Data | Sentry is set up for crashes and errors only, with no tracing (`crash.ts`). |

### Decision: country

`profiles.country` (`026_country_picker.sql`) stores a country the person picks in
Settings so prices show in their currency. It's never read from the device's location,
and when it's empty the app uses the device's region setting without saving it.

- **Chosen (Sam): don't declare it as Location.** It's a shopping preference the person
  types, like a currency setting, not location data.
- **Cautious alternative:** tick **Coarse Location**, linked, for App Functionality.
  That adds a "Location" line to the label.

### Settings to check outside the app

- **Sentry:** **Prevent Storing of IP Addresses** is on (Sam, 2026-12-29). Without it, Sentry's
  server could keep the sender's IP even with `sendDefaultPii: false`, which would
  undercut "Crash Data, not linked".

### Privacy policy gaps

Apple compares the label with the privacy policy. `mobile/app/privacy-policy.tsx`
(live at `/privacy-policy`, dated November 14, 2026) disagrees with the code in these
places. They belong to #19 and aren't changed here.

1. Says it collects **search queries**. It doesn't.
2. Names only Supabase as a provider. It leaves out **Sentry** (crash reports),
   **Skimlinks** (affiliate redirects), **Apple and Google** (sign-in) and **Expo / Apple
   Push Notification service** (push tokens).
3. Doesn't mention **profile photos and board covers**, **push tokens**, **country**, or
   **private boards** ("Your … boards … are visible to other Trove users" is no longer
   true for private ones; `060_board_privacy.sql`).
4. Says to delete your account from **Profile → Delete Account**. It's in **Settings**.
5. Says affiliate partners get **"anonymized click data"**. More precisely, they get the
   product id, and the shopper's browser connects to Skimlinks directly.
6. Says deletion removes profile, boards, saves and social connections. It also removes
   messages, events, product views and push tokens, through `on delete cascade`
   (`delete-account/index.ts`, `031_events.sql`, `035_dm_threads.sql`, `052_push_tokens.sql`).
   Reports about or by the account are kept, with the account link cleared
   (`on delete set null` in `048_dm_report_block.sql`). Worth saying both.

---

## 3. Age rating (#41)

Apple's questionnaire as it stands in December 2026, including the social media
questions (July 2026) and the Shared Location and Dating questions (required by
January 12, 2027). Source: [App Store Connect Help, age ratings](https://developer.apple.com/help/app-store-connect/reference/age-ratings).

### In-app controls

| Question | Answer | Evidence |
| --- | --- | --- |
| Parental Controls | No | None in the app. |
| Age Assurance | No | Sign-up asks for no birth date or age (`mobile/app/(auth)/sign-up.tsx`), and the Declared Age Range API isn't used. |

### Capabilities

| Question | Answer | Evidence |
| --- | --- | --- |
| Unrestricted Web Access | **No** | Click-outs leave the app for Safari through `Linking.openURL` (`mobile/src/lib/navigation.ts`). There's no in-app browser. The only `WebBrowser` use is the Google sign-in sheet (`googleAuth.ts:43`). |
| User-Generated Content | **Yes** | Public profiles with name, bio and photo; board names and covers; public boards (`051_public_profiles.sql`, `060_board_privacy.sql`). |
| Messaging and Chat | **Yes** | One-to-one messages (`035_dm_threads.sql`). |
| Social Media | **Yes** (Decision, below) | The Following feed spreads people's saves and new public boards to everyone who follows them (`057_following_feed.sql`). |
| Social Media Disabled for Users Under 13 | No | No age check exists. |
| Shared Location | No | No location sharing. |
| Advertising | No | No ads or sponsored placement. Affiliate links aren't ads. |

### Content (all "None")

| Section | Answer | Note |
| --- | --- | --- |
| Mature themes: profanity or crude humor, horror or fear, alcohol/tobacco/drugs, dating and relationships | None | The catalog is clothing (`006_products.sql`). The content filter rejects objectionable terms in messages (`049_dm_content_filter.sql`). |
| Medical or wellness | None | |
| Sexuality or nudity: mature or suggestive themes, sexual content or nudity, graphic sexual content | None | The catalog includes swimwear (brand photos, sometimes on a model). Ordinary retail product photos; see the decision below. |
| Violence and weapons | None | |
| Chance-based: gambling, simulated gambling, contests, loot boxes | No / None | |

### Result

**13+.** Every capability above is 4+ except Social Media, which sets a 13+ minimum.
That matches the privacy policy ("not directed at children under 13"). Apple also files
apps with social media capability under the Social Media time allowance in Screen Time,
whatever their category.

### Decision: Social Media, Yes or No

Apple defines it as redistributing, amplifying or interacting with user-generated
content "through a social feed or similar discovery method that visibly spreads content
to many users."

- **Chosen (Sam): Yes.** The Following feed is a feed of other people's activity. It has
  no likes or comments, but it does spread one person's saves to all their followers.
  Answering No and having App Review disagree costs a rejection and a resubmission.
- **If No:** the rating would be **4+**. That also signals the app is fine for young
  children, which neither the privacy policy nor the DMs support. You can also answer
  No and then raise the rating to 13+ with "Override to higher age rating."

### Decision: swimwear

The draft answers "None" for mature or suggestive themes, because these are ordinary
product photos from the brands' own sites. If Sam wants to be cautious, "Infrequent"
for mature or suggestive themes is 9+, which doesn't change the 13+ result.

**Chosen (Sam): None.**

### For App Review (guideline 1.2, user-generated content)

Put this in the review notes:

- **Report:** long-press a message, or **…** on a thread or profile (`docs/moderation.md`).
- **Block:** the same **…** menu. Unblock in Settings → Blocked accounts.
- **Filter:** objectionable terms are rejected before a message is saved
  (`049_dm_content_filter.sql`).
- **Response:** reports are reviewed daily, within 24 hours (`docs/moderation.md`).
- **Contact:** the support URL; `hello@shoptrove.app` works.
- **Demo account:** an email sign-in (Apple and Google sign-in need the reviewer's own
  accounts). The seed script gives it a finished onboarding, boards with saves, a follow
  and a DM thread with a second demo account, so the reviewer can try report and block
  without needing a real user. The email and password go only in App Store Connect's
  sign-in fields, never in this repo.
- **Click-outs:** "Buy" opens the brand's own site in Safari; Trove sells nothing itself.

---

## Open questions for Sam

Answered on 2026-12-29; see "Sam's answers" at the top. Still open:

1. **Name.** Plain "Trove" is effectively taken, so it needs a suffix.
2. **Subtitle.** None of the drafts was picked.
