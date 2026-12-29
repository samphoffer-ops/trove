# External connections

Every third-party service Trove depends on, where its credentials live, and what consumes it. Keep this updated when adding or removing a connection — it's the single place to check "what's wired up and where."

| Service | Used for | Credential(s) | Where the credential lives | Consumed by |
|---|---|---|---|---|
| **Supabase** | Database, Auth, Storage, Edge Functions — the entire backend | `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY`; service-role key (server-side only) | `mobile/.env` (anon key/url); service-role key is set directly in each Edge Function's runtime by Supabase, never in the repo | Entire app (`mobile/src/lib/supabase.ts`); all Edge Functions |
| **Anthropic API** | LLM-as-judge: scores each candidate brand against Trove's taste rubric | `ANTHROPIC_API_KEY` | Supabase Dashboard → Edge Functions → Secrets (project-wide) | `supabase/functions/catalog-intake/index.ts` |
| **Exa** | Brand discovery — finds new candidate brand domains via search, returns structured `{name, domain}` pairs | `EXA_API_KEY` | Supabase Dashboard → Edge Functions → Secrets (project-wide) | `supabase/functions/discover-brands/index.ts` |
| **Voyage AI** | Text embeddings for every product (brand + name + description) — powers the semantic taste-ranking engine | `VOYAGE_API_KEY` | Supabase Dashboard → Edge Functions → Secrets (project-wide) | `supabase/functions/catalog-intake/index.ts` (`backfill_embeddings`, run every 20 min by `.github/workflows/backfill-catalog.yml` — new products are embedded shortly after they land, not inline during the scrape); stored on `products.embedding`, read by the `rank_products_for_user` Postgres function |
| **Frankfurter** (frankfurter.dev) | Daily ECB exchange rates — converts prices for stores with no US-market pricing, cached in the `fx_rates` table | none (free, no API key) | — | `supabase/functions/catalog-intake/index.ts` (`getUsdRates`) |
| **Scheduled catalog jobs** | Lets the GitHub workflows call `catalog-intake` and `discover-brands`; the anon key alone gets 401 (pg_cron's `refresh_next` and `check_links` pokes stay open) | `CATALOG_CRON_SECRET` (random, sent as the `x-cron-secret` header) | Same value in two places: Supabase Dashboard → Edge Functions → Secrets, and GitHub repo → Settings → Secrets → Actions | `supabase/functions/_shared/catalog-auth.ts`; `.github/workflows/backfill-catalog.yml`, `backfill-embeddings.yml`, `refresh-products.yml`, `discover-brands.yml` |
| **Skimlinks** | Affiliate link wrapping on outbound "Shop now" taps — monetization | `SKIMLINKS_PUBLISHER_ID` | Edge Function secret | `supabase/functions/go/handler.ts` |
| **Vercel** | Hosts the web build at shoptrove.app (DNS at Squarespace) | none in the repo; project in Sam's Vercel account | `mobile/vercel.json`, `mobile/scripts/build-web.mjs`, `docs/website-hosting.md` | Auto-deploys `main` to production and builds a preview for every PR |

## Pipeline relationship (Exa + Anthropic + Voyage + Supabase)

`discover-brands` (Exa) finds candidate domains → fed into `catalog-intake` (Anthropic judges, then the full catalog is scraped; Voyage embeddings + Anthropic search keywords are filled in by the backfill workflow) in small batches → lands in the `brands`/`products` tables → Sam approves/rejects brands in the Table Editor. As of 2026-06-28 this runs automatically every Monday via `.github/workflows/discover-brands.yml` (also runnable on demand from the Actions tab) — the two functions are still never chained in a single request (see the comment at the top of `discover-brands/index.ts` for why), the workflow just calls them sequentially in small paced batches instead of a human doing it by hand. Once products are live, the `rank_products_for_user` Postgres function (migration 010) does the actual feed personalization at read time, using pgvector to compare each user's behavioral "taste vector" against product embeddings.

## Not yet connected

- **Skimlinks**: publisher application was rejected (2026-06-28) — the `SKIMLINKS_PUBLISHER_ID` function secret is unset, affiliate wrapping code exists but is dormant until a publisher account is approved (Skimlinks or an alternative network)
- Collaborative/"invisible social" signal (other users' behavior influencing each other) — not enough users yet for that to mean anything
