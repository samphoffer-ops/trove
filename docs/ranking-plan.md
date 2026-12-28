# Trove ranking plan: from a mostly random feed to a real taste engine

*Written 2026-12-28 for Sam. Issue #213. This is a plan only: nothing here has been built. Each phase becomes its own issues once you decide.*

---

## The short version

- **Today's feed is mostly a random sample of the catalog, not your taste.** About 1 product in 14 is picked because it matches what you like. Even those few are shuffled in at random positions. The rest is a random draw of about 2,000 products out of roughly 119,000.
- **Most of what users tell us is ignored.** Onboarding "no" answers, "never show me" choices and click-outs to brand sites are recorded but never reach the ranking. Onboarding "yes" answers reach it only as broad tags like "clothing".
- **Three quarters of the catalog is invisible to taste.** Only 27,362 of 118,994 active products (23%) have an embedding, so the other 77% can never be matched to anyone's taste. They still land in the feed through the random sample. No product has a style tag, so the "Stripped back" and "Quiet linen" edits are empty.
- **We can't tell yet whether any change helps.** We log saves, opens, click-outs and "not for me", but not what was actually shown on screen. Without that we can't compute a save rate or run a fair test.
- **The fix is a staged rebuild, not one big project.** Before Jan 4: start recording what's shown and plug the biggest leaks (about 3 to 4 days of work). In the first month after launch: multiple tastes per user, learning within a session, and diversity rules. After that: image-based style matching and automatic exploration, once real usage data exists.
- **Cost stays small.** Everything through month 2 runs on the Supabase Pro plan we already pay for. Image embeddings add a one-time bill in the tens to low hundreds of dollars. A compute upgrade (roughly $15 to $60 a month) only if measurements show we need it.

---

## 1. How the feed works today

When you open the feed, the app makes one request and gets back **500 products, already in order**. As you scroll, it reveals them 30 at a time from that same list. Nothing you do during the session changes what comes next until you pull to refresh or reopen the app.

To build those 500, the server does three things.

**Step 1: it builds a single "taste vector" for you.** Every product has an *embedding*: a list of 1,024 numbers that places it on a huge map, where products described in similar words sit close together. Your taste is the average position of:

| Signal | How much it counts |
|---|---|
| Products you marked purchased | 6× |
| Products you saved to a board | 2× |
| The 25 newest products from each brand you follow | 3× each |
| Your last 300 product opens | 1× each |

**Step 2: it gathers about 2,150 candidates.** The 150 products closest to your taste on the map, plus a random 2,000 from the whole catalog.

**Step 3: it shuffles them with a gentle nudge and keeps 500.** Each candidate gets a score:

- how close it is to your taste
- +1 if it shares a category, style or brand with your onboarding answers
- −2 if the brand is for an audience you didn't choose (e.g. womenswear when you shop men's)
- −3 if you've said "not for me" to that brand before

The score then sets the odds in a weighted lottery.

The app then cuts the 500 into grid stretches. In between it places small editorial "bentos": **Just in** (new arrivals, followed brands first), two named edits (**Stripped back** and **Quiet linen**, which pick products tagged minimalist or coastal), and up to two **New from [Brand]** edits.

Signed-out visitors, and anyone whose ranked request fails, get `browse_products`: a random sample with at most 8 products per brand.

### What's wrong with it, and the evidence

**1. Taste barely moves the order.** The lottery divides each score by 4 before turning it into odds. Closeness-to-taste scores only differ by about 0.1 to 0.3 between a great match and a poor one. After that division, a perfect match is only about 3 to 8% more likely to be picked than a random product. The +1 tag bonus is worth about 28%. In practice:
- About 150 of the 2,150 candidates are taste matches, so roughly **35 of your 500 products (7%) are there because of your taste**. They're spread at random positions.
- The other **93% is a random draw** from the catalog.
- *Evidence: `rank_products_for_user` in `supabase/migrations/040_rank_products_blurhash.sql`, the `exp(score / 4.0)` weight.*

**1b. Most products can't be matched at all, and they're quietly favoured.** Live data (Appendix C): only 23% of active products have an embedding. The backfill job (`backfill-catalog`, every 20 minutes on Voyage's free-tier rate limit) hasn't caught up with the full-catalog intake. The 150 nearest matches are drawn only from that 23%. In the random 2,000, a product *without* an embedding gets a closeness score of 0, which is slightly *better* than any real match's negative distance. So unembedded products get a small edge over embedded ones.

**2. Penalties are too soft to do their job.** A brand you said "not for me" to still appears at about half its normal rate (−3 ÷ 4 → 0.47×). A brand for the wrong audience still appears at 61%. Someone who shops menswear should not see womenswear at all unless they ask for it.

**3. One averaged taste blurs everyone into beige.** If you save chunky Japanese workwear *and* delicate linen dresses, the average of the two sits halfway between them. That spot matches neither, and the nearest products to it are bland middle-of-the-road items. Real people have several tastes. One vector can't hold them.

**4. Onboarding answers are mostly thrown away.** New users answer yes or no on 28 hand-picked images. Today:
- **"Yes" answers** become only broad tags (category, like "clothing" or "shoes", and style words). They don't feed the taste vector. So a brand-new user's taste vector is empty and **their first feed is 100% random** with a small tag nudge. That's their most important session.
- **"No" answers** are dropped entirely.
- **"Never show me"** choices only remove tags from the liked list. They don't stop those products appearing.
- The category tag is so broad that liking one shirt gives every piece of clothing in the catalog the same +1.
- *Evidence: `toTasteProfile()` in `mobile/app/onboarding.tsx`, whose own comment says the negatives wait for #25. The 28 picks come from the original 2025 seed catalog (`007_seed_products.sql`), so some may no longer be in the live catalog or have embeddings. That needs checking before we rely on them.*

**5. The strongest buying signal is unused.** Click-outs to a brand's site are where Trove earns money, and they're logged through the `go` function. Ranking never reads them. "Not for me" hides the product and soft-penalizes the brand, but it never teaches the engine *what about it* you disliked.

**6. Product opens never reach the taste vector (a bug).** The product page writes to `product_views` without awaiting the request. Supabase's client only sends a query when it's awaited, so the write never happens. Live data shows `product_views` has 0 rows, against 100 `product_open` events. So the "last 300 opens" input to taste is always empty. Once fixed, opens should still count less than saves: an open often means "huh, what's that?", not "I love this". *Evidence: `mobile/src/components/ProductDetailContent.tsx`, the `product_views` upsert. Issue #215.*

**7. We don't record what was shown.** The `events` table has saves, opens, click-outs and not-for-me, but no **impressions** (what appeared on screen), no **dwell** (how long someone looked), and no record of which feed or position a product was in. That means we can't compute the basic health numbers (saves per 100 products shown, for example), can't run a fair A/B test, and can't train anything later. **This is the single most important gap**, because every later step depends on it.

**8. The style tags behind the named edits are empty.** The catalog importer sets a product's category but never its style tags (it sets style only at brand level). Live data: **0** of 118,994 active products have a style tag. So "Stripped back" and "Quiet linen" never appear, and the onboarding style match never fires. Only the broad category match does.

**9. Big brands crowd out small ones.** The random 2,000 is drawn in proportion to catalog size. A brand with 1,380 products (Drake's) is about 50 times as likely to show up as a brand with 25. For a discovery app built on independent brands, that's the opposite of what we want. The signed-out feed already caps 8 per brand, but the signed-in feed doesn't.

**10. Our "style map" reads words, not pictures.** Embeddings come from `voyage-4-lite` reading `brand + name + description` text, never the photo. In fashion, the photo carries most of the style: silhouette, colour, texture, how it's styled. Text tends to group things by *what* they are ("a linen shirt") rather than *what they look like*. Putting the brand name in the text also pulls a brand's products together, so "more like this" leans toward "more from this brand". Ranking also uses a compressed 1-bit copy of each embedding to stay fast, which adds some noise.

**11. "Similar products" has no variety.** On the product page, it returns the 12 nearest products with no brand cap, so it's often 12 near-identical items from the same brand.

**12. No freshness or price-drop boost in ranking.** "Just in" exists as a bento, but it's built only from whatever random 500 you happened to get. Price drops trigger push alerts (#104) but don't lift a product in the feed.

What's good and worth keeping:
- The work that keeps the feed fast (a fixed-size sample, a compact index, under 1.5 s even for heavy users).
- The pgvector setup.
- Weighted-lottery ordering, so the feed never fully excludes anything.
- The editorial bento rhythm.
- Event logging that already exists and survives product removal.

---

## 2. The target: what a strong taste engine for fashion looks like

Think of it as a good shop assistant who remembers you. They know you like two or three distinct looks. They notice what you're in the mood for *today*. They show you something new now and then to see if it lands. They never show you the same rack twice. And they bring out new arrivals and markdowns first.

Every serious recommendation system, from Pinterest to Spotify, is built as the same four-stage pipeline:

```
 1. GATHER            2. SCORE              3. ARRANGE             4. LEARN
 a few thousand   →   rank them by how  →   make the page varied,  →   record what was shown
 good candidates      likely you are to     fair to brands, fresh      and what you did; feed
 from several         save or click         and surprising             it back into 1 and 2
 sources
```

Today Trove has a weak version of 1, a very weak 2, a little of 3 (bentos), and no 4. The target, piece by piece:

### 2.1 Learn from everything people do (implicit signals)

People rarely tell you what they like. They show you. Each action gets a weight, with recent actions counting more (a "half-life" of about 30 to 60 days for long-term taste):

| Action | Meaning | Rough weight |
|---|---|---|
| Marked purchased | Strongest yes | +6 |
| Click-out to brand site | Strong yes; also our revenue | +4 |
| Save to a board | Clear yes | +3 |
| Opened and stayed more than about 8 s, or swiped through photos | Interested | +1 |
| Opened, left quickly | Curious, not sold | +0.3 |
| Shown, scrolled past slowly with no action | Mild no | −0.1 |
| Shown many times, never touched | Stop showing it | −0.3, then hide |
| "Not for me" | Clear no, and learn *why* (see 2.3) | −3 |
| Follow a brand | Likes the brand's world | boost brand, +1 on its best items |
| Follow a person | Their saves are a signal for you | small boost to their saves |
| Board themes | Each board is a named taste ("Summer in Lisbon") | one taste thread per board |

These weights are starting guesses. Once impressions are logged, we tune them against what actually predicts saves.

### 2.2 Several tastes per person, not one average

Instead of one averaged position on the style map, each person gets **3 to 6 "taste threads"**. Each is a cluster of things they've responded to, such as "workwear", "linen dresses" and "loafers". Boards are a natural starting point because users already group by theme. Each thread retrieves its own nearest products, and the feed mixes them. Threads the person engages with more get more slots, but no thread is starved. This is how Pinterest moved past a single user vector (their published work calls it PinnerSage).

### 2.3 Learning what "no" means

"Not for me" and skipped onboarding images become **negative points on the map**. Products close to things you rejected get pushed down. A brand you've dismissed twice is dropped rather than halved. "Never show me" categories are a hard filter.

### 2.4 Today's mood versus long-term taste

Two layers:
- **Long-term taste:** the threads above, rebuilt from all history with time decay.
- **Session taste:** what you've opened and saved *in the last few minutes*. It gets blended in strongly while you scroll, so if you open three trench coats in a row, the next page leans toward trenches.

This means the feed must stop being "one request for 500". Instead, each page of about 30 asks the server for the next batch and passes along what you just did. This change matters more for how the app *feels* than almost anything else.

### 2.5 Exploration, so the feed never gets stale

If you only ever show people their closest matches, the feed narrows into a rut and the engine never learns anything new. The standard answer is a **bandit**: a method that spends most slots on what's working (exploit) and a set share on testing (explore). It then automatically shifts slots toward whatever starts working. Concretely:
- About **80%** of slots come from your taste threads.
- About **10%** are *adjacent*: one step away from your threads, such as the same vibe in a different category.
- About **10%** are *wildcards*: new brands, new arrivals and popular-with-similar-people items you haven't seen.
- The bandit (Thompson sampling is the usual choice: simple and robust) decides which threads and which editorial sections earn more space for each person.

### 2.6 Diversity and brand fairness

Rules applied after scoring, when arranging the page:
- No more than **2 products from one brand in any 10 cards**, and never side by side.
- Mix categories, so you don't get 12 shirts in a row.
- When choosing between two near-equal products, prefer the one that's *less like what's already on the page*. The technical name is MMR, maximal marginal relevance.
- **Brand exposure is by brand, not by catalog size.** A 25-product brand and a 1,380-product brand both get a fair chance to be seen. Each brand's *best-matching* items represent it.
- "Similar products" gets the same treatment: at most 3 from the same brand.

### 2.7 Freshness and price drops

- New arrivals get a boost that fades over about 14 days. That pulls "Just in" from the whole catalog rather than from a random 500.
- A product that dropped in price gets a boost for about 7 days. The boost is larger if the person saved it or something like it, which ties into the price-drop alerts already shipped.
- Sold-out and archived products stay out of the feed, as now.

### 2.8 Cold start

**New users:**
1. Their onboarding "yes" images seed real taste threads (embeddings, not just tags), and the "no" images seed negatives.
2. The first session leans heavily on session taste, so the feed adapts within the first minute.
3. Until there's signal, fill from what's *popular with people who answered onboarding similarly*, within their chosen audience, rather than pure random.
4. Make the 28 onboarding images cover the style space well: a few clearly distinct looks, so each answer is informative.

**New products** have no saves yet, so the history-based parts can't judge them. Their embedding places them on the map immediately, and the 10% wildcard slots plus the freshness boost give every new product a fair number of showings. The bandit then promotes or retires them based on how people respond.

### 2.9 Better "style maps" (embeddings)

**Is ours good enough for style?** Partly. Text embeddings are decent at *what an item is* (category, material, rough vibe from words like "relaxed", "tailored", "vintage"). They're weak at *what it looks like*: colour, silhouette, proportion, pattern, styling. Descriptions are often marketing copy, sometimes empty, and the brand name in the text causes same-brand clumping.

The target has two maps per product:
1. **An image embedding**, which captures the look. Options, in order of preference:
   - **(a)** Voyage's multimodal model, which reads the image and its text together. It's the same vendor and API we already use.
   - **(b)** An open-source fashion-tuned image model (e.g. Marqo's FashionSigLIP), run in a GitHub Actions batch job, as `backfill-catalog` already does. No per-call fees, but more to maintain.
2. **A cleaned text embedding:** the item's own description without the brand name, plus AI-extracted attributes.

Plus **AI attribute tags**. A small Claude model (Haiku, already used for search keywords) reads each product's photo and text once and fills in structured tags: colour family, silhouette, fabric, pattern, formality, era or vibe, and the style words the named edits need. This fixes the empty style tags. It also makes editorial edits ("Quiet linen") trustworthy, and gives the feed something explainable to diversify on.

**How we'd know the new map is better before switching:** an "eyeball test". Pick 100 random products, show their 8 nearest neighbours under the old and new maps side by side (labels hidden), and have you mark which set "feels like the same vibe". This takes about an hour of your time and is far more reliable than our guesses.

### 2.10 People like you (collaborative filtering), later

Once there are a few thousand saves across a few hundred people, "people who saved this also saved…" becomes a strong source of candidates. It finds connections the map can't see, such as two brands with a shared customer but different descriptions. Board co-saves are a clean source for this. It isn't useful at launch volumes, so it's Phase 2.

---

## 3. How others do it (patterns only)

Nothing below is copied. These are the broadly known shapes of how well-known products approach the problem, from their public talks and papers.

- **Pinterest** (closest to Trove: visual, saving to boards). Image-first embeddings. Several interest clusters per user instead of one. Candidates from many sources merged and then ranked. Boards treated as explicit statements of taste.
- **TikTok and short-video feeds.** Learn mostly from implicit behaviour (watch time, replays, skips) and react *within the session*. A fixed share of every feed goes to new or untested content so newcomers get a fair shot.
- **Spotify home and Discover Weekly.** Blend "people like you" with content similarity. Shelves on the home screen are ordered per user by a bandit that keeps exploring. Freshness is a core feature ("new this week").
- **Stitch Fix.** Structured style attributes for every item, with a human stylist layer on top of the algorithm. Taste is modelled as a position in a "style space" learned from feedback.
- **Fashion marketplaces** (Depop, Vinted, Lyst and similar). Visual "more like this", heavy weight on recency and price drops, follow-a-seller feeds, and strong per-seller diversity rules so one big seller doesn't flood results.

The common thread: **gather broadly → score → arrange for variety → log everything → learn.** None of them started with a giant model. They started with good logging and a sensible scoring formula, and added learned models once they had data.

---

## 4. Phasing

Sizes are in focused work-days for one Claude session building the thing, including testing. They assume the current Supabase setup.

### Phase 0: before the Jan 4 submission (about 3 to 4 days)

The goal is to make the whole catalog matchable, stop throwing away signal, and start recording what's shown. No architecture change: keep "one request for 500".

| # | Change | Size | Why now |
|---|---|---|---|
| 0.0 | **Finish the embedding backfill and fix the opens bug.** Get the 91,632 products without embeddings embedded: a paid Voyage tier, or a bigger batch per run. Rank products without embeddings below matched ones instead of slightly above. Await the `product_views` write. | 0.5 day + backfill run time |
| 0.1 | **Log impressions and dwell.** Batch "these products were on screen, at these positions, in this feed" events every few seconds. Log how long each product page stays open. Add a feed request id. | 1 day | Everything later depends on it, and every day without it is lost data |
| 0.2 | **Make taste count.** Change the score scale so a strong match is several times more likely than a random product, not 5% more. Raise the taste share of candidates (e.g. 400 near matches + 1,000 random). Hard-filter wrong-audience brands (unless "show me everything") and twice-dismissed brands. | 1 day | Today's biggest single weakness |
| 0.3 | **Use onboarding properly.** Seed the taste vector from "yes" picks' embeddings, push away from "no" picks, and make "never show" a hard filter. Check that the 28 picks still exist with embeddings, and swap any that don't. | 0.5 to 1 day | A new user's first feed is their most important |
| 0.4 | **Use click-outs and "not for me".** Add click-outs (×4) to the taste vector, push away from not-for-me products, and cut opens to the last 50. | 0.5 day | Free signal we already collect |
| 0.5 | **Brand cap in the signed-in feed.** At most 2 per brand in any 10 cards, applied when the app lays out the grid. | 0.5 day | Fairness to small brands, an easy win |

**Not before launch:** anything that changes the shape of the feed request, new embeddings, or bandits. They're too risky to test properly in a week.

**Cost:** the embedding backfill is about 91,600 short product texts. On a paid Voyage tier that's a few dollars to low tens of dollars one-time, and it removes the free-tier rate limit that's holding it back. *Check current Voyage pricing.* Everything else is $0 beyond today. Impressions add rows. At 1,000 daily users × 200 impressions that's about 200k rows a day, roughly 30 MB a day. That fits on Pro for months. Phase 1 adds a nightly roll-up that summarises and trims old raw rows.

### Phase 1: first month after launch (about 8 to 10 days)

| # | Change | Size |
|---|---|---|
| 1.1 | **Paged feed with session taste.** Each page of 30 is a server call that receives what you did on the last page. The server blends session and long-term taste and excludes what's already been shown. | 2 to 3 days |
| 1.2 | **Taste threads.** A `user_taste` table holding 3 to 6 cluster centres per user, rebuilt by a background job on new saves or click-outs (plus nightly). Retrieval runs per thread, with slots shared out across threads. | 2 days |
| 1.3 | **Arrange step:** diversity (MMR), brand and category caps, freshness and price-drop boosts, and the 80/10/10 explore mix with simple fixed shares. | 1.5 days |
| 1.4 | **AI attribute tags** with Haiku on 119k products (one-time backfill, then on intake). Rebuild the named edits on top of these tags. | 1.5 days, plus the batch run |
| 1.5 | **Ranking dashboard:** the numbers in section 5, from the event log, refreshed daily. A simple read-only page or saved SQL. | 1 day |
| 1.6 | **Similar products** with brand caps and the session context. | 0.5 day |

**Cost:**
- Haiku tagging: on the order of $50 to $150 one-time for the catalog, then a few dollars a month for new products. *Estimate; check current Anthropic pricing before running.*
- Supabase: fits within Pro. Per-page ranking calls are lighter than today's 500-row call. If page loads creep past about 400 ms under real traffic, move from the Micro to a Small or Medium compute add-on (roughly $15 to $60 a month; *check Supabase's current price list*).

### Phase 2: months 2 and 3 (about 10 to 12 days), once there are a few hundred weekly active users

| # | Change | Size |
|---|---|---|
| 2.1 | **Image embeddings.** Run the eyeball test on a 2,000-product sample first. If they win, backfill all products, add a second vector column and index, and blend the image and text maps. | 3 to 4 days |
| 2.2 | **Bandits.** Thompson sampling over each user's taste threads and the editorial sections, plus an explore pool for new products. | 2 to 3 days |
| 2.3 | **"People like you"** candidates from board co-saves and click-outs (a nightly job builds the item-to-item lists). | 2 days |
| 2.4 | **A/B testing built in:** stable user buckets, interleaving (section 5), and results on the dashboard. | 2 days |

**Cost:**
- Image embeddings: one-time, in the tens to low hundreds of dollars for 119k images via Voyage's multimodal model, or about $0 using an open model in GitHub Actions. Then about 1 to 2 dollars a month for new products. *Price the chosen model on a 1,000-image sample first.*
- Storage: a second 1,024-number vector plus its index adds about 600 MB to 1 GB. The database is about 0.6 GB today and Pro includes 8 GB, so this fits.
- Probably the Small or Medium compute add-on by this point.

### Phase 3: when there are thousands of daily users (later; size when we get there)

A **learned ranking model** trained on our own impressions: given everything about a person and a product, how likely is a save or click-out? It runs outside Postgres (a small service, or precomputed scores refreshed every few hours) and replaces the hand-set weights. Before about 50,000 impressions with a few thousand saves, a learned model would just memorise noise, so the hand-tuned formula from Phases 0 to 2 is the right tool until then.

---

## 5. Measuring whether it's getting better

### The numbers

| Number | What it tells us | Needs |
|---|---|---|
| **Saves per 100 products shown** | Is the feed showing things people want? *Main ranking metric* | Impressions (0.1) |
| **Click-outs per 100 products shown** | Is it showing things people want to *buy*? (Revenue) | Impressions |
| **Engaged sessions per user per week** (a session with at least 1 save or click-out) | Overall health | Events |
| **Day-7 and day-30 return rate** | Does the feed bring people back? (Slow but the truest test) | Events |
| **Cards scrolled before first save** | How fast the feed "gets" you, especially new users | Impressions |
| **"Not for me" per 100 shown** | Mistakes (should fall) | Impressions |
| **Distinct brands per 30 cards; share of brands shown at least once a week** | Diversity and brand fairness (guardrails) | Impressions |
| **First-session save rate for new users** | Cold start quality | Impressions |

### Testing with few users

Today there are 10 accounts, 2 users with saves, and 1 user active in the last 30 days (Appendix C). For the first weeks, "testing" means:
- **Offline checks:** replay tests and the eyeball test.
- **Sam and a few trusted testers** using the app and rating feeds side by side.

Interleaving becomes useful at roughly 50 or more active users.

At launch scale, a classic split test (half the users get version A, half get B) needs thousands of users to show a difference. Three tools work much better when you're small:

1. **Interleaving** (the main tool). Every user's feed mixes products picked by version A and version B, alternating fairly. We count which version's products got more saves and click-outs. Because each person compares both versions side by side, it finds a winner with roughly 10 to 100 times fewer users than a split test. Search and streaming companies use it for exactly this reason.
2. **Replay tests before shipping.** Take last month's saves, hide each person's most recent ones, and ask: "would the new ranker have put those products in its top 100?" It's free, instant, and catches bad ideas before any user sees them.
3. **Split tests only for big, slow-to-show changes** (like the paged feed), run for at least 2 weeks, with return rate as the measure. Accept that at small scale these give a direction, not proof.

**Always keep a holdout:** a random 5% of users on the plain version. That way "is the algorithm actually helping?" always has an answer.

---

## 6. Decisions for Sam

1. **What goes in before Jan 4?** *Recommendation:* Phase 0 only (finishing the embedding backfill and fixing the opens bug, impressions and dwell logging, making taste count, proper use of onboarding, click-outs and not-for-me, brand cap). About 3 to 4 days. Everything else waits until after submission. If the week gets tight, 0.1 (logging) is the one not to skip.
2. **Wrong-audience brands: hide completely, or just show less?** *Recommendation:* hide completely, with a "show me everything" switch in settings.
3. **"Never show me" from onboarding: hard rule?** *Recommendation:* yes. If someone says never, it's never.
4. **Brand fairness: equal chance per brand, or by catalog size?** *Recommendation:* equal chance per brand, at most 2 per brand in any 10 cards. It fits "independent brands" and protects small labels.
5. **How much of the feed should be exploration?** *Recommendation:* about 20% (10% adjacent, 10% wildcard) to start. The bandit adjusts it per person in Phase 2.
6. **Spend on better style understanding after launch?** *Recommendation:* yes to AI attribute tags in Phase 1 (about $50 to $150 one-time). For image embeddings, run your eyeball test on a sample first (about $10 to $20 to try), then decide on the full backfill.
7. **Editorial edits: hand-curated or algorithmic?** *Recommendation:* keep your named edits as the editorial voice (you choose titles and themes), filled automatically from the AI tags and ranked per person. Revisit hand-picking hero products once there's time.
8. **Privacy wording.** Logging what's shown and how long people look is standard, but the App Store privacy label and our privacy policy should say "product interactions are used to personalise your feed". *Recommendation:* confirm the label covers it before submission. It's a small wording check, not a reason to delay.

---

## Appendix A: technical detail of today's ranking

- **RPC:** `rank_products_for_user(p_user_id, p_limit = 500)`, latest body in `040_rank_products_blurhash.sql` (lineage 010 → 019 → 027 → 028 → 030 → 032 → 037 → 038 → 040).
- **Taste vector:** `avg(embedding)` over row-repeated signals. Purchased board items ×6, other board items ×2, followed brands' 25 newest active ×3, last 300 `product_views` ×1. Full precision, then `binary_quantize` → `embedding_bq bit(1024)`.
- **Candidates:** exact Hamming top 150 on `embedding_bq` (`hnsw.ef_search = 150`), plus `sample_active_products(2000)` (contiguous run of `products_sample_cover_idx` in `hashtext(id)` order from a random start), `distinct on (id)`.
- **Score:** `−(1 − cos(π·h/1024))` (Hamming mapped to cosine distance) + 1 if category ∈ taste_categories or brand slug ∈ taste_brands or styles ∩ taste_styles ≠ ∅, − 2 if brand audience ∉ shop_for, − 3 if brand ∈ not_interested brands.
- **Order:** Gumbel/exponential race, `−ln(random()) / exp(score/4)`, ascending, limit 500. Per-product `not_interested` rows are excluded outright.
- **Effective weights:** with a distance spread of about 0.1 to 0.3, the similarity term gives `exp(Δ/4)` ≈ 1.03 to 1.08×. Tag match 1.28×. Audience mismatch 0.61×. Not-interested brand 0.47×.
- **Client:** `useProductsStore.fetchProducts` fetches once per session (no reshuffle when ranked). `feed.tsx` `buildFeed` cuts the list into segments of 10/8/12/9/11 with 3-card bentos. `EDITS`: Just in (14-day window from the newest product, followed brands first, brand round-robin), Stripped back (`styles ∋ minimalist`), Quiet linen (`styles ∋ coastal`), New from [Brand] (at most 2 per session, at least 3 recent items). Pages of 30 grid cards.
- **Fallback / signed out:** `browse_products(600, 8)` from `sample_active_products(6000)`, at most 8 per brand, then `interleaveByBrand` on the client.
- **Similar:** `similar_products(id, 12)`, pure cosine nearest neighbours on the full vector, no caps.
- **Search:** `search_products` over the `product_search` table (041) is separate from ranking.
- **Embeddings:** Voyage `voyage-4-lite`, 1024-d, `input_type: document`, text = `${brand} ${name} ${description}`. Generated by the `backfill_embeddings` action of `catalog-intake`, run by the `backfill-catalog` GitHub workflow. No image input.
- **Onboarding:** 28 static picks in `mobile/src/data/products.ts` (from the 007 seed). `toTasteProfile` → `profiles.taste_styles` and `taste_categories` from "yes" answers. `taste_brands` is always empty. "No" answers and never-show are discarded.

## Appendix B: event logging today

| Signal | Where it's stored | Used by ranking? |
|---|---|---|
| Save | `board_items` + `events(save)` | Yes (×2) |
| Mark purchased | `board_items.purchased_at` | Yes (×6) |
| Product open | `product_views` (one row per user per product) + `events(product_open)` | Yes (×1, last 300) |
| Click-out | `events(click_out)`, server-side in `go` | **No** |
| Not for me | `not_interested` + `events(not_for_me)` | Product excluded; brand −3 (soft); embedding **not** used |
| Brand follow | `brand_follows` | Yes (25 newest ×3); "Just in" ordering |
| User follow | `follows` | Only the Following tab, not ranking |
| Impressions (feed id, position, section) | `impressions` (063, #226) | Not yet |
| Dwell | `events(dwell)`, `properties.ms` (063, #226) | Not yet |
| Feed id on open / save / not-for-me / dwell / click-out | `events.properties.feed_id` (#226) | Join key |
| Skips | **Not logged** (derive from impressions with no action) | — |
| Onboarding yes/no, never-show | Yes answers only, as tags | Tags +1 only |

`events.type` is constrained to the four types above, so 0.1 needs a migration to add `impression` and `dwell` (and a batched insert path for impressions).

## Appendix C: live data snapshot

Read-only query, live database, 2026-12-28.

| Measure | Value |
|---|---|
| Active products | 118,994 |
| … with an embedding | 27,362 (23%) |
| … with any style tag | 0 |
| … tagged minimalist / coastal | 0 / 0 |
| … with no category | 0 |
| Profiles / onboarded / with taste styles | 10 / 7 / 6 |
| Board items (saves) / users with saves | 55 / 2 |
| `product_views` rows | 0 (bug: see finding 6) |
| `not_interested` rows | 9 |
| Brand follows / user follows | 4 / 3 |
| Events: product_open / save / click_out / not_for_me | 100 / 11 / 6 / 2 |
| Users with any event in the last 30 days | 1 |
| First event | 2026-11-02 |

What this means for the plan:
- **Embedding coverage is the first thing to fix.** No ranking change matters for the 77% of products that can't be matched.
- **There's no usage data to learn from yet.** Weights stay hand-set, evaluation is offline, and cold start (onboarding seeding, session taste) matters more than anything learned from history.

## Appendix D: sketch of the target data model

- `events`: add types `impression` (properties: `feed_id`, `position`, `surface`, `source` = which candidate source or thread) and `dwell` (`ms`). Insert impressions in batches from the client.
- `user_taste(user_id, thread_id, centroid halfvec(1024), weight, n_items, updated_at)`, plus `user_negatives(user_id, centroid)`. Rebuilt by `pg_cron` nightly and debounced after saves or click-outs.
- `product_stats(product_id, impressions_7d, saves_7d, clickouts_7d, …)`: nightly roll-up for exploration priors and popularity.
- `rank_feed(p_user_id, p_feed_id, p_page, p_session_signals jsonb)` replaces the one-shot 500. Per-thread HNSW top-k → merge → score → MMR with brand caps → log the served list.
- Later: `products.image_embedding halfvec(1024)` with an HNSW index; `item_neighbors(product_id, neighbor_id, score)` from co-saves.
