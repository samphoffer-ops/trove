import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { blurhashMany } from './blurhash.ts';
import { authorize, liveAuthDeps, requiredAccess } from '../_shared/catalog-auth.ts';
import { checkProducts } from './linkcheck.ts';
import { fullSizeShopifyImage } from './shopifyimage.ts';
import { buildGallery, ldImages, ogImages, shopifyJsImages, shopifyProductJsUrl } from './gallery.ts';

// What createClient() returns for an untyped database. ReturnType<typeof
// createClient> infers `unknown` for the schema, which types every table
// row as `never` and made helpers taking the client fail to type-check.
type AdminClient = SupabaseClient<any, 'public', 'public', any, any>;

// Catalog intake: given a list of candidate brand domains, probes each for
// scrapeability (Shopify products.json, or sitemap + ld+json), runs a cheap
// deterministic pre-filter, then a single LLM judgment call per brand against
// the Trove taste rubric below. Every brand that passes the pre-filter lands
// in `brands` as 'pending_review' — Sam approves/rejects every one by hand in
// the Supabase Table Editor (see supabase/migrations/006_products.sql comment
// "no public insert/update policy" — writes only happen via this function's
// service-role key). Re-running against an already-`approved` brand instead
// refreshes its products (price/stale/removed) without touching brand status.
//
// NOT built here: autonomous brand *discovery* (deciding which domains to try
// in the first place) — that needs a web-search API decision Sam hasn't made
// yet. Call this function with a `domains` array; something else (Sam, or a
// future discovery step) decides what goes in that array.

const RUBRIC = `You are the brand judge for Trove, a curated shopping discovery app. Your job
is to decide whether a brand belongs in Trove's catalog. Be strict — it is better
to reject a borderline brand than to let the catalog drift generic.

━━━ WHO TROVE IS FOR ━━━

Trove's customer defines themselves through taste, not income. They'd rather be
the person who *found* a brand than the person visibly wearing the expensive one.
They discover brands through friends' closets, algorithmic feeds, and rabbit holes
— not department stores or traditional ads. Their wardrobe mixes a few real splurge
pieces ($400 boots) with thrifted finds and a $60 t-shirt from a label they love.
They read Highsnobiety, Cool Hunting, Wallpaper, and style-forward TikTok — not
Vogue runway or traditional luxury media.

Two overlapping sub-personas the catalog must serve (do not average them into a
bland middle — serve both):
• Downtown/design-forward (skews 25–40): Bode, Story Mfg., Online Ceramics,
  Imogene & Willie, 3sixteen — craft- and narrative-driven, willing to spend more
  for the story
• Streetwear/prep-adjacent (skews 18–28): Aimé Leon Dore, Rowing Blazers, Cherry
  LA, Every Other Thursday — collab-driven, slightly more price-sensitive, graphic-
  and logo-aware

━━━ THE AESTHETIC ━━━

Core words: cool, considered, downtown, off-duty, quietly confident, craft-driven,
a little irreverent. A brand with a point of view — not just clean minimalism, and
not necessarily quiet. Texture and personality (graphics, color, print) are welcome
when they're driven by identity and craft, not trend-chasing.

Think: "grew up skating or in a design studio" — not "grew up in private equity."

━━━ POSITIVE SIGNALS (each one tilts toward approve) ━━━

• Editorial-style product photography shot on location — not white-seamless studio
• A founder/small-team story on the site with a real point of view, not corporate
  mission-statement language
• Specific, idiosyncratic copy voice (a weird reference is a good sign; "elevated
  essentials for the modern woman" is a red flag)
• Limited drops / seasonal releases rather than infinite restocked SKUs
• Genuine creative collaborations with other small brands, artists, cultural figures
• Specific material/construction language: "13oz Japanese selvedge," "vegetable-
  tanned leather," "direct-trade cotton" — not vague "premium fabric"
• A founding story with real obsession: denim-obsessive, workwear-obsessive,
  moodboard-turned-brand

━━━ NEGATIVE SIGNALS (each one tilts toward reject) ━━━

• Generic template-feeling site with stock lifestyle photography
• Infinite core basics with seasonal color drops only, no design point of view
• Heavy discount/sale culture, constant promo banners
• Primarily sold through mass e-commerce aggregators (Amazon, Walmart.com)
• Marketing that leans on "as seen on" celebrity dressing rather than product story

━━━ THE SCALE RULE (apply carefully) ━━━

Scale alone does NOT disqualify a brand. Free People is large and widely distributed
but still reads as a strong yes — the photography, copy voice, and design point of
view have stayed intact as it's grown.

The question is: has scale eroded the specificity of the product, photography, and
voice — or has it stayed intact?

Reject when scale has caused the design to get safer and more generic
(Reformation, Marine Layer — both were once good fits, both drifted into wide
retail and lost their edge). Reject when corporate ownership has flattened the
aesthetic (Madewell — right price and occasional right aesthetic, but J.Crew-owned
mall brand where the point of view has been sanded down). Distribution footprint is
a signal to investigate, not an automatic disqualifier.

━━━ PRICE FLOORS & CEILINGS (by category) ━━━

If sample products are BELOW these floors, reject unless there is a clear heritage,
craft, or brand-identity story that justifies the price (e.g. a 60-year-old brand
with dominant brand equity). If products are ABOVE these ceilings, the brand likely
serves a quiet-luxury or investment-dressing customer, not Trove's.

T-shirts / basics: floor $40, typical $60–90, ceiling $120
Button-ups / shirting: floor $80, typical $120–180, ceiling $250
Denim: floor $100, typical $150–220, ceiling $300
Outerwear / jackets: floor $150, typical $250–450, ceiling $700
Footwear: floor $100, typical $180–300, ceiling $450
Boots (leather): floor $150, typical $250–400, ceiling $600
Bags / leather goods: floor $80, typical $150–300, ceiling $500
Knitwear: floor $100, typical $150–250, ceiling $400
Accessories (socks, small leather goods): floor $20, typical $30–60, ceiling $100
Jewelry / fine accessories: floor $40, typical $80–300, ceiling $600
Eyewear / sunglasses: floor $60, typical $120–250, ceiling $400
Hats / caps: floor $30, typical $50–100, ceiling $200

Note: accessories are a CORE category for Trove, not secondary. A brand whose
primary catalog is accessories (jewelry, hats, bags, belts, eyewear, scarves,
socks) should be judged on the same aesthetic and craft standards as clothing —
do not downgrade it simply because it doesn't sell apparel.

━━━ APPROVED REFERENCE BRANDS (these are YES — use as your calibration) ━━━

Aimé Leon Dore, Bode, Story Mfg., Online Ceramics, Sporty & Rich, Rowing Blazers,
Corridor NYC, Wellen, Cherry LA, Alex Crane, Kapital, Toogood, Every Other Thursday,
Free People, Imogene & Willie, Noah NYC, 3sixteen, Taylor Stitch, Jungmaven, Dôen,
Sézane, Faherty, Birdwell, Kotn, Le Bon Shoppe.

━━━ REJECT-WITH-REASON REFERENCE BRANDS (use for calibration) ━━━

The Row — right craft, wrong customer (quiet-luxury/investment-dressing, $1000+ core)
Everlane — right price, but no point of view ("transparent pricing" is a value prop
  not an aesthetic)
Reformation — was a yes; scaled into wide wholesale distribution, design got safer
Vuori, Alo Yoga — right price, but athletic/performance-first, no downtown edge
Madewell — right price, occasionally right aesthetic, but J.Crew-owned mall brand
Marine Layer — right price and casualness, but drifted to generic-comfortable

━━━ EXPLICIT REJECTIONS (hard rules — apply without exception) ━━━

• Fast fashion: Zara, H&M, Shein, Forever 21 — production cycle and quality tell
• Mass/big-box: Gap, Old Navy, Target private label
• Corporate athleisure: Lululemon, Vuori, Alo Yoga — too polished, no edge
• Big-logo hype/resale-driven: Supreme, sneaker-bot culture — different customer
  motivation (scarcity/flip value, not taste)
• Bohemian/boho-chic/cottagecore: flowy dresses, macramé, festival-market aesthetic,
  Etsy-adjacent handmade — confirmed miss for this customer
• Golf apparel as the core catalog (a brand with cultural tie to golf is fine;
  a brand whose *catalog* IS golf wear is not)
• Mainstream/mass-retail home goods recognizable from a big-box store aisle
• Unfocused "general store" catalogs (stationery + wallets + kids + candles — no
  clear identity)
• Beauty/skincare with clinical, dermatological, anti-aging-forward positioning
• Corporate-formal tailoring built for office wear — Trove skews effortless/casual
• Children's/kids' clothing as the primary catalog
• Brands narrowly tied to a single life event (wedding, baby shower)
• "Instagram ad basics" brands that exist purely as a performance-marketing funnel
  with no story`;

const MAX_DOMAINS_PER_RUN = 15;
const REQUEST_DELAY_MS = 1500;

interface ScrapedProduct {
  handle: string;
  name: string;
  price: number;                   // always USD — see migration 024
  prices: Record<string, number>;  // real (non-converted) prices by currency code
  image: string;
  images?: string[];
  ratio: number;
  url: string;
  description?: string;
}

interface ScrapeResult {
  products: ScrapedProduct[];
  platform: 'shopify' | 'ld_json';
  feedDomain: string | null;  // set when products.json lives on a different host than the brand domain
  currency: string;           // the store's base currency
  hasUsdPricing: boolean;     // store serves its own US-market prices (vs. us converting)
  // Shopify: every page of products.json was read to the end, so anything
  // not seen this run is genuinely gone from the store and safe to mark
  // removed. Never true for ld_json, which only covers a window per run.
  complete: boolean;
  nextCursor: number;
}

function sleep(ms: number) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// Several brand sites silently hang instead of erroring (confirmed via direct
// test: blundstoneusa.com and commonprojects.com never respond at all to a
// plain products.json request, no timeout, no 403 — just nothing). Plain
// `fetch()` has no timeout of its own, so one unresponsive site can eat the
// function's entire ~150s execution budget by itself and take the whole
// batch down with it (this is what WORKER_RESOURCE_LIMIT actually was, not
// a memory problem). Every external fetch in this file goes through this
// wrapper so a hung site fails fast instead.
const FETCH_TIMEOUT_MS = 10000;
function fetchWithTimeout(url: string, init: RequestInit = {}) {
  return fetch(url, { ...init, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
}

// Takes unknown, not string: JSON-LD productGroupID/sku can be a number
// (hutch-design.com's are), which crashed the whole refresh (#164).
function slugify(s: unknown) {
  return String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
}

// decodeURIComponent throws on a malformed escape; one bad URL mustn't
// fail a brand's whole scrape.
function safeDecode(s: string) {
  try { return decodeURIComponent(s); } catch { return s; }
}

async function isDisallowed(domain: string): Promise<boolean> {
  try {
    const res = await fetchWithTimeout(`https://${domain}/robots.txt`, { headers: { 'User-Agent': 'TroveCatalogBot/1.0' } });
    if (!res.ok) return false;
    const text = await res.text();
    const lines = text.split('\n').map(l => l.trim());
    let underWildcard = false;
    for (const line of lines) {
      if (/^user-agent:\s*\*/i.test(line)) { underWildcard = true; continue; }
      if (/^user-agent:/i.test(line)) { underWildcard = false; continue; }
      if (underWildcard && /^disallow:\s*\/(products\.json)?\s*$/i.test(line)) return true;
    }
    return false;
  } catch {
    return false; // unreachable robots.txt — don't block on a network blip
  }
}

const BOT_HEADERS = { 'User-Agent': 'TroveCatalogBot/1.0' };

async function fetchJson(url: string): Promise<any | null> {
  try {
    const res = await fetchWithTimeout(url, { headers: BOT_HEADERS });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

// ── Currency ────────────────────────────────────────────────────────────
// Daily ECB rates via frankfurter.dev (free, no key), cached in fx_rates so
// the app can read the same numbers and so a frankfurter outage doesn't
// stop scraping — yesterday's rate is fine, a missing rate is not.
// rates[X] = units of X per 1 USD.
let fxCache: { rates: Record<string, number>; at: number } | null = null;
const FX_MAX_AGE_MS = 20 * 60 * 60 * 1000;

async function getUsdRates(admin: AdminClient): Promise<Record<string, number>> {
  if (fxCache && Date.now() - fxCache.at < FX_MAX_AGE_MS) return fxCache.rates;
  const rates: Record<string, number> = { USD: 1 };
  let newest = 0;
  const { data: stored } = await admin.from('fx_rates').select('currency, rate, updated_at');
  for (const r of stored ?? []) {
    rates[r.currency] = Number(r.rate);
    newest = Math.max(newest, new Date(r.updated_at).getTime());
  }
  if (Date.now() - newest > FX_MAX_AGE_MS) {
    const fresh = await fetchJson('https://api.frankfurter.dev/v1/latest?base=USD');
    if (fresh?.rates) {
      Object.assign(rates, fresh.rates);
      const now = new Date().toISOString();
      await admin.from('fx_rates').upsert(
        Object.entries(fresh.rates).map(([currency, rate]) => ({ currency, rate, updated_at: now })),
      );
    }
  }
  fxCache = { rates, at: Date.now() };
  return rates;
}

function toUsd(amount: number, currency: string, fx: Record<string, number>): number | null {
  if (currency === 'USD') return amount;
  const rate = fx[currency];
  return rate ? Math.round((amount / rate) * 100) / 100 : null;
}

// ── Shopify ─────────────────────────────────────────────────────────────
// products.json caps at 250 per page (Shopify's own maximum). This used to
// read only page one, so every brand with a bigger catalog was silently
// truncated (106 of 190 approved brands, measured 2026-09-26). Now it reads
// every page — the largest approved store (Stag Provisions, 12,320 products,
// 50 pages) takes ~42s. SHOPIFY_MAX_PAGES is only a runaway guard; a brand
// that hits it is reported as incomplete in brand_coverage, not truncated
// silently.
const SHOPIFY_PAGE_SIZE = 250;
const SHOPIFY_MAX_PAGES = 100;

// Headless Shopify stores (custom front end, e.g. aetherapparel.com) 404 on
// /products.json at the brand domain but still serve it from the Shopify
// host behind the front end, conventionally a shop./store. subdomain.
async function findShopifyFeedHost(domain: string, known: string | null): Promise<string | null> {
  const hosts = [...new Set([known, domain, `shop.${domain}`, `store.${domain}`].filter(Boolean) as string[])];
  for (const host of hosts) {
    // limit=10, not 1 — some stores answer limit=1 with an empty list
    // (saltmurphy.com does, presumably a hidden first product) while
    // serving their full catalog on any larger page.
    const data = await fetchJson(`https://${host}/products.json?limit=10`);
    if (Array.isArray(data?.products) && data.products.length > 0) return host;
  }
  return null;
}

function mapShopifyProduct(p: any, domain: string) {
  // First in-stock variant's price, not variants[0] — the first variant is
  // often a sold-out size with a stale price.
  const variants: any[] = p.variants ?? [];
  const variant = variants.find(v => v.available !== false) ?? variants[0];
  const img = p.images?.[0];
  const allImages: string[] = (p.images ?? []).map((i: any) => i?.src).filter(Boolean);
  return {
    id: p.id as number,
    // Shopify's own gift card product type, for ones whose title doesn't
    // say so (#134).
    giftCard: /gift\s*-?\s*card/i.test(p.product_type ?? ''),
    inStock: variants.some(v => v.available !== false),
    price: parseFloat(variant?.price ?? '0'),
    product: {
      handle: p.handle,
      name: p.title,
      image: img?.src ?? '',
      images: allImages.length > 1 ? allImages : undefined,
      ratio: img?.width && img?.height ? img.height / img.width : 1.25,
      // Always the brand's own domain, never the feed host — a headless
      // store's shop. subdomain is a backend, not where shoppers should land.
      url: `https://${domain}/products/${p.handle}`,
      description: (p.body_html ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300),
    },
  };
}

async function readShopifyPages(host: string, currencyParam: string, maxPages: number) {
  const raw: any[] = [];
  let complete = false;
  for (let page = 1; page <= maxPages; page++) {
    if (page > 1) await sleep(300);
    const data = await fetchJson(`https://${host}/products.json?limit=${SHOPIFY_PAGE_SIZE}&page=${page}${currencyParam}`);
    if (!Array.isArray(data?.products)) return { raw, complete: false }; // a failed page means we can't vouch for what's missing
    raw.push(...data.products);
    if (data.products.length < SHOPIFY_PAGE_SIZE) { complete = true; break; }
  }
  return { raw, complete };
}

async function probeShopify(
  domain: string,
  fx: Record<string, number>,
  opts: { feedDomain?: string | null; maxPages?: number } = {},
): Promise<ScrapeResult | null> {
  const host = await findShopifyFeedHost(domain, opts.feedDomain ?? null);
  if (!host) return null;
  const maxPages = opts.maxPages ?? SHOPIFY_MAX_PAGES;

  // US site first, always. /meta.json gives the store's base currency; a
  // store with Shopify Markets set up for the US answers /cart.js?currency=USD
  // with "USD" and then serves its real US prices on ?currency=USD (which
  // are often NOT a straight conversion — Story mfg.'s £370 piece is $409,
  // not the ~$490 the exchange rate implies, since UK prices include VAT).
  const meta = await fetchJson(`https://${host}/meta.json`);
  const currency: string = (meta?.currency ?? 'USD').toUpperCase();
  let hasUsdPricing = currency === 'USD';
  if (!hasUsdPricing) {
    const cart = await fetchJson(`https://${host}/cart.js?currency=USD`);
    hasUsdPricing = cart?.currency === 'USD';
  }

  // Always name the currency explicitly, even the base one: with no
  // ?currency= Shopify Markets picks one from the requester's geo/headers,
  // so the same request returns GBP from one machine and USD from another.
  const main = await readShopifyPages(host, `&currency=${hasUsdPricing ? 'USD' : currency}`, maxPages);
  // Also keep the base-currency price for non-US stores, so the country
  // picker can show e.g. a UK shopper the brand's real GBP price.
  const basePrices = new Map<number, number>();
  if (currency !== 'USD' && hasUsdPricing) {
    const base = await readShopifyPages(host, `&currency=${currency}`, maxPages);
    for (const p of base.raw) basePrices.set(p.id, mapShopifyProduct(p, domain).price);
  }

  const products: ScrapedProduct[] = [];
  for (const p of main.raw) {
    const m = mapShopifyProduct(p, domain);
    if (m.giftCard || !m.inStock || !m.product.image || !(m.price > 0)) continue;
    let price: number | null;
    const prices: Record<string, number> = {};
    if (hasUsdPricing) {
      price = m.price;
      prices.USD = m.price;
      const basePrice = basePrices.get(m.id);
      if (currency !== 'USD' && basePrice) prices[currency] = basePrice;
    } else {
      price = toUsd(m.price, currency, fx);
      prices[currency] = m.price;
    }
    if (price === null) continue; // no FX rate for this currency — never show an unconverted price as USD
    products.push({ ...m.product, price, prices });
  }
  if (products.length === 0) return null;

  return {
    products,
    platform: 'shopify',
    feedDomain: host === domain ? null : host,
    currency,
    hasUsdPricing,
    complete: main.complete,
    nextCursor: 0,
  };
}

// ── Sitemap + ld+json (non-Shopify) ─────────────────────────────────────
// One page fetch per product, so a big catalog can't fit in one run. Each
// run takes the next LD_PAGES_PER_RUN product URLs from brands.scrape_cursor,
// so daily refreshes walk the whole catalog over several days.
const LD_PAGES_PER_RUN = 40; // ~2s/page measured, keeps a run well inside the ~150s limit
const LD_REQUEST_DELAY_MS = 1000;

async function fetchText(url: string): Promise<string | null> {
  try {
    const res = await fetchWithTimeout(url, { headers: BOT_HEADERS });
    return res.ok ? await res.text() : null;
  } catch {
    return null;
  }
}

const locs = (xml: string) => [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map(m => m[1].replace(/&amp;/g, '&'));

// Prefer the US storefront's sitemap when a site publishes one per locale
// (e.g. selected.com's /en-us/sitemap/root), then any English one.
function rankLocale(url: string): number {
  if (/[/_.-]en[-_]us\b|\/us\//i.test(url)) return 0;
  if (/[/_.-]en[-_](gb|int|eu)\b|\/en\//i.test(url)) return 1;
  if (/[/_.-][a-z]{2}[-_][a-z]{2}\b/i.test(url)) return 3; // some other locale
  return 2; // no locale in the URL
}

async function collectSitemapUrls(domain: string): Promise<string[]> {
  // robots.txt's Sitemap: lines first — plenty of stores (Selected included)
  // don't serve anything at /sitemap.xml at all.
  const robots = await fetchText(`https://${domain}/robots.txt`) ?? '';
  const declared = [...robots.matchAll(/^\s*sitemap:\s*(\S+)/gim)].map(m => m[1]);
  const roots = [...new Set([...declared, `https://${domain}/sitemap.xml`])]
    .sort((a, b) => rankLocale(a) - rankLocale(b));

  for (const root of roots.slice(0, 3)) {
    const xml = await fetchText(root);
    if (!xml) continue;
    if (!/<sitemapindex/i.test(xml)) return locs(xml);
    // Index: follow product-looking children first ("products", "pdp"), then
    // whatever else, capped so a sprawling index can't eat the run.
    const children = locs(xml).sort((a, b) =>
      Number(!/product|pdp/i.test(a)) - Number(!/product|pdp/i.test(b)) || rankLocale(a) - rankLocale(b));
    const urls: string[] = [];
    for (const child of children.slice(0, 3)) {
      await sleep(300);
      const childXml = await fetchText(child);
      if (!childXml) continue;
      // One level deeper for index-of-indexes (locale index → type index)
      if (/<sitemapindex/i.test(childXml)) {
        const grand = locs(childXml).find(u => /product|pdp/i.test(u));
        const grandXml = grand ? await fetchText(grand) : null;
        if (grandXml) urls.push(...locs(grandXml));
      } else {
        urls.push(...locs(childXml));
      }
      if (urls.some(looksLikeProductUrl)) break;
    }
    if (urls.length > 0) return urls;
  }
  return [];
}

function looksLikeProductUrl(u: string): boolean {
  return /\/(products?|product-page|shop|item|p)\//i.test(u); // product-page: Wix
}

// One entry per product rather than per colourway — /p/<slug>/<sku_color>
// style URLs (Selected, lots of Salesforce Commerce stores) otherwise spend
// the whole run fetching the same shirt in six colours.
function productGroupKey(u: string): string {
  const m = u.match(/^(.*\/p\/[^/]+)\/[^/]+\/?$/i);
  return m ? m[1] : u;
}

function findLdProduct(html: string): any | null {
  // A page routinely carries several ld+json blocks (Organization,
  // BreadcrumbList, WebSite, then Product) — scan all of them, tolerate
  // attribute order/quote style, and unwrap @graph (common from SEO plugins).
  const blocks = [...html.matchAll(/<script[^>]*\btype=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)].map(m => m[1]);
  let group: any = null;
  for (const block of blocks) {
    let parsed: any;
    try { parsed = JSON.parse(block); } catch { continue; }
    const nodes = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.['@graph']) ? parsed['@graph'] : [parsed]);
    for (const n of nodes) {
      const type = n?.['@type'];
      const is = (t: string) => type === t || (Array.isArray(type) && type.includes(t));
      if (is('Product')) return n;
      if (is('ProductGroup') && !group) group = n;
    }
  }
  // ProductGroup carries the name/description; price lives on its variants.
  if (group) return { ...group, offers: group.offers ?? group.hasVariant?.[0]?.offers, image: group.image ?? group.hasVariant?.[0]?.image };
  return null;
}

function ldOffer(ld: any): { price: number; currency: string } | null {
  const raw = ld.offers ?? ld.Offers;
  const offers: any[] = Array.isArray(raw) ? raw : raw ? [raw] : [];
  for (const o of offers) {
    const price = parseFloat(o?.price ?? o?.lowPrice ?? o?.priceSpecification?.price ?? '0');
    const currency = String(o?.priceCurrency ?? o?.priceSpecification?.priceCurrency ?? 'USD').toUpperCase();
    if (price > 0) return { price, currency };
  }
  return null;
}

// Every picture of the product on its page, in the brand's order (#248).
// Shopify-hosted pages: the product's own .js, since most themes put one
// image in ld+json. Otherwise ld+json's images, then og:image tags when
// ld+json has no more than one. The main image stays ld+json's first.
async function pageGallery(url: string, html: string, ld: any): Promise<{ hero: string | null; images: string[] }> {
  const fromLd = ld ? ldImages(ld, url) : [];
  const og = ogImages(html, url);
  const hero = fromLd[0] ?? og[0] ?? null;
  if (!hero) return { hero: null, images: [] };
  const jsUrl = shopifyProductJsUrl(url, html);
  if (jsUrl) {
    const fromJs = shopifyJsImages(await fetchJson(jsUrl));
    if (fromJs.length > 0) return { hero, images: fromJs };
  }
  const ldGallery = buildGallery(hero, fromLd);
  return { hero, images: ldGallery.length > 0 ? fromLd : [...fromLd, ...og] };
}

async function probeLdJson(
  domain: string,
  fx: Record<string, number>,
  opts: { cursor?: number; maxPages?: number } = {},
): Promise<ScrapeResult | null> {
  const rawUrls = await collectSitemapUrls(domain);
  // When the sitemap mixes page types, keep only product-looking URLs. When
  // nothing matches we're guessing blind across whatever pages exist, so cap
  // that case tighter.
  const filtered = rawUrls.filter(looksLikeProductUrl);
  const seen = new Set<string>();
  const productUrls = (filtered.length > 0 ? filtered : rawUrls.slice(0, 15)).filter(u => {
    const key = productGroupKey(u);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (productUrls.length === 0) return null;

  const pageCount = Math.min(opts.maxPages ?? LD_PAGES_PER_RUN, productUrls.length);
  const start = (opts.cursor ?? 0) < productUrls.length ? (opts.cursor ?? 0) : 0;
  const window = [...productUrls.slice(start, start + pageCount), ...productUrls.slice(0, Math.max(0, start + pageCount - productUrls.length))];

  const products: ScrapedProduct[] = [];
  const currencies = new Map<string, number>();
  for (const url of window) {
    await sleep(LD_REQUEST_DELAY_MS);
    const html = await fetchText(url);
    if (!html) continue;
    const ld = findLdProduct(html);
    const offer = ld ? ldOffer(ld) : null;
    if (!ld || !offer || !ld.name) continue;
    const { hero: image, images } = await pageGallery(url, html, ld);
    if (!image) continue;
    const price = toUsd(offer.price, offer.currency, fx);
    if (price === null) continue;
    currencies.set(offer.currency, (currencies.get(offer.currency) ?? 0) + 1);
    // The page's Shopify handle when the URL has one, so this scrape and
    // probeShopify give a product the same id. productGroupID/SKU ids
    // stored every product twice for brands scraped both ways (#134).
    const urlHandle = url.match(/\/products\/([^/?#]+)/)?.[1];
    products.push({
      handle: slugify(urlHandle ? safeDecode(urlHandle) : (ld.productGroupID ?? ld.sku ?? ld.name ?? url)),
      name: ld.name,
      price,
      prices: { [offer.currency]: offer.price },
      image,
      images,
      ratio: 1.25,
      url,
      description: String(ld.description ?? '').replace(/\s+/g, ' ').trim().slice(0, 300),
    });
  }
  if (products.length === 0) return null;

  const currency = [...currencies.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'USD';
  return {
    products,
    platform: 'ld_json',
    feedDomain: null,
    currency,
    hasUsdPricing: currency === 'USD',
    complete: false,
    nextCursor: (start + pageCount) % productUrls.length,
  };
}

// Scrapes a brand's full current catalog and writes it in bulk.
//
// This used to embed (Voyage) and keyword (Anthropic) every product inline,
// then upsert one row at a time — for a 250-product brand that's hundreds of
// sequential round-trips, which routinely ran past the Edge Function's time
// limit and got killed partway (Taylor Stitch had 45 of 2,000+ products,
// Schott 2 of 439). Now products land in a few bulk upserts and leave
// embedding / search_keywords empty; the backfill-catalog workflow (every
// 20 min) fills those in, which it was already built to do. Omitted columns
// aren't touched on conflict, so existing products keep theirs.
//
// Chunks are small because an upsert that updates an existing row writes a
// new row version into every index on products — including the pgvector
// index on embedding, which is slow to insert into. 500-row chunks hit the
// statement timeout on the first live backfill (Drake's, Cubitts, Anna
// Sui...). 100 is the starting size; a chunk that still times out is split
// in half and retried rather than failing the brand.
const PRODUCT_UPSERT_CHUNK = 100;
const MIN_UPSERT_CHUNK = 10;

async function upsertProducts(admin: AdminClient, rows: Record<string, unknown>[]): Promise<{ saved: number; error: string | null }> {
  let saved = 0;
  const queue: Record<string, unknown>[][] = [];
  for (let i = 0; i < rows.length; i += PRODUCT_UPSERT_CHUNK) queue.push(rows.slice(i, i + PRODUCT_UPSERT_CHUNK));
  while (queue.length > 0) {
    const chunk = queue.shift()!;
    const { error } = await admin.from('products').upsert(chunk, { onConflict: 'id' });
    if (!error) { saved += chunk.length; continue; }
    if (/statement timeout/i.test(error.message) && chunk.length > MIN_UPSERT_CHUNK) {
      const half = Math.ceil(chunk.length / 2);
      queue.unshift(chunk.slice(0, half), chunk.slice(half));
      continue;
    }
    return { saved, error: error.message };
  }
  return { saved, error: null };
}

async function refreshBrand(admin: AdminClient, brand: any, fx: Record<string, number>) {
  const runStart = new Date().toISOString();
  const shopify = () => probeShopify(brand.domain, fx, { feedDomain: brand.feed_domain });
  const ld = () => probeLdJson(brand.domain, fx, { cursor: brand.scrape_cursor ?? 0 });
  // Try the platform we last saw first, then the other — stores do migrate.
  // A feed_domain means a Shopify backend is known (hand-set for a headless
  // store, or detected earlier), so Shopify through it always goes first.
  const shopifyFirst = !!brand.feed_domain || brand.platform !== 'ld_json';
  const scrape = shopifyFirst ? (await shopify() ?? await ld()) : (await ld() ?? await shopify());
  // Every outcome is recorded on the brand — brand_coverage (migration 025)
  // reads these to flag approved brands whose products aren't making it in.
  const recordHealth = (found: number, saved: number, error: string | null, extra: Record<string, unknown> = {}) =>
    admin.from('brands').update({
      last_scrape_at: new Date().toISOString(), last_scrape_found: found, last_scrape_saved: saved, last_scrape_error: error, ...extra,
    }).eq('id', brand.id);
  if (!scrape) {
    await recordHealth(0, 0, 'unscrapeable');
    return { count: 0, removed: 0, error: 'unscrapeable' };
  }

  const now = new Date().toISOString();
  const rows = new Map<string, Record<string, unknown>>();
  for (const p of scrape.products) {
    if (isExcludedProduct(p.name)) continue;
    const id = `${slugify(brand.name)}-${slugify(p.handle)}`;
    rows.set(id, { // Map, not array — a duplicate id within one upsert statement is a hard Postgres error
      id, brand_id: brand.id, brand: brand.name, name: p.name, price: p.price, prices: p.prices,
      // Full-size originals, not Shopify's 100px `_small` renditions (#234).
      // Gallery: the hero first, then each other photo once (#248).
      image: fullSizeShopifyImage(p.image), images: buildGallery(fullSizeShopifyImage(p.image), p.images ?? []), ratio: p.ratio, url: p.url, description: p.description,
      category: classifyCategory(p.name, brand.matched_categories?.[0] ?? null),
      source: 'auto_scrape', status: 'active', removed_at: null, last_seen_at: now,
    });
  }
  const all = [...rows.values()];

  // Write only what changed. Every refresh used to upsert every product —
  // ~46k rows a night, plus the full-catalog backfill — and Postgres never
  // updates in place: each write leaves a dead row version and adds fresh
  // entries to every index, including the expensive HNSW vector index. The
  // resulting bloat kept feed queries slow for hours after writes stopped
  // (2026-09-26). Unchanged products are now left alone entirely.
  const existing = await loadExistingProducts(admin, brand.id);
  if (typeof existing === 'string') {
    const message = `could not read existing products: ${existing}`;
    await recordHealth(all.length, 0, message);
    return { count: 0, removed: 0, error: message };
  }
  // A 'stale' product was hidden by the dead-link check (#35, migration
  // 054). The store still listing it doesn't mean its page works, so it
  // stays hidden unless its URL or image changed; the check brings it
  // back once the link works again.
  for (const r of all) {
    const e = existing.get(r.id as string);
    if (e?.status === 'stale' && e.url === r.url && e.image === r.image) r.status = 'stale';
  }
  const changed = all.filter(r => {
    const e = existing.get(r.id as string);
    return !e || e.status !== r.status || productFingerprint(e) !== productFingerprint(r);
  });
  await setBlurhashes(changed, existing);
  const { saved, error } = await upsertProducts(admin, changed);
  // Stop before the removal step — a half-written catalog must never be
  // read as "everything else is gone".
  if (error) {
    await recordHealth(all.length, saved, `upsert failed: ${error}`);
    return { count: saved, removed: 0, error };
  }

  // Only a complete read of the store can say what's gone: sold out, or
  // taken down. Decided by id (in the store now vs. active in our table)
  // rather than by last_seen_at, since unchanged rows no longer get
  // last_seen_at bumped.
  let removed = 0;
  // Any other active row for a page this scrape just wrote is a duplicate
  // under an older id (an ld_json productGroupID/SKU id, see probeLdJson).
  // Safe on partial scrapes too, since it only touches pages seen this run.
  const idByUrl = new Map(all.map(r => [r.url as string, r.id as string]));
  const superseded = [...existing.values()]
    .filter(e => isListed(e) && idByUrl.has(e.url) && idByUrl.get(e.url) !== e.id)
    .map(e => e.id);
  removed += await retireProducts(admin, superseded, now);
  if (scrape.complete) {
    const gone = [...existing.values()].filter(e => isListed(e) && !rows.has(e.id)).map(e => e.id);
    removed += await retireProducts(admin, gone, now);
  }

  const incomplete = scrape.platform === 'shopify' && !scrape.complete;
  await recordHealth(all.length, all.length, incomplete ? 'products.json read stopped early (page error or page guard)' : null, {
    // A non-null feed_domain is never overwritten: a hand-set headless feed
    // host (#183) must survive a run where Shopify failed and ld_json won.
    // That also pins platform, so a fallback run doesn't flip the brand off
    // shopify; a fresh shopify scrape may still update both.
    ...(brand.feed_domain && scrape.platform !== 'shopify' ? {} : {
      platform: scrape.platform,
      feed_domain: brand.feed_domain ?? scrape.feedDomain,
    }),
    currency: scrape.currency,
    has_usd_pricing: scrape.hasUsdPricing,
    scrape_cursor: scrape.nextCursor,
  });

  return { count: all.length, written: changed.length, removed, currency: scrape.currency, usd_pricing: scrape.hasUsdPricing };
}

// Active, or hidden by the dead-link check: either way still a product
// the store had, so one it no longer lists is archived.
const isListed = (e: { status: string }) => e.status === 'active' || e.status === 'stale';

// Retired products move to products_archive (migration 046, #178) rather
// than staying in products as status 'removed', so live queries and
// indexes stop carrying them. Boards keep their own snapshot and show the
// item as sold out. If a store restocks one, the next refresh re-inserts
// it and 046's trigger restores it from the archive. Falls back to the
// old status update if archive_products isn't there yet (046 not run).
async function retireProducts(admin: AdminClient, ids: string[], now: string): Promise<number> {
  let retired = 0;
  for (let i = 0; i < ids.length; i += 200) {
    const batch = ids.slice(i, i + 200);
    const { data, error } = await admin.rpc('archive_products', { p_ids: batch });
    if (!error) { retired += (data as number) ?? 0; continue; }
    console.error('[refresh] archive_products failed, marking removed instead:', error.message);
    const { count } = await admin.from('products')
      .update({ status: 'removed', removed_at: now }, { count: 'exact' })
      .in('id', batch);
    retired += count ?? 0;
  }
  return retired;
}

// A brand's current rows, without the embedding. Paged: PostgREST caps a
// response at 1,000 rows and big brands have several thousand.
// Keyset-paged on (brand_id, id) (migration 043). Offset paging re-sorted
// every row of the brand per page, which timed out for Sabre Paris's
// 5,600 products (#164). Returns the error message on failure.
async function loadExistingProducts(admin: AdminClient, brandId: string): Promise<Map<string, any> | string> {
  const out = new Map<string, any>();
  let after = '';
  while (true) {
    const { data, error } = await admin.from('products')
      .select('id, brand, name, price, prices, image, images, ratio, url, description, category, status, blurhash')
      .eq('brand_id', brandId).gt('id', after).order('id').limit(1000);
    if (error) return error.message;
    for (const row of data ?? []) out.set(row.id, row);
    if (!data || data.length < 1000) return out;
    after = data[data.length - 1].id;
  }
}

// Everything a refresh writes, normalized the way the columns store it
// (price numeric(10,2), ratio numeric(5,3), jsonb key order), so an
// unchanged product compares equal to its stored row.
function productFingerprint(r: any): string {
  const sortKeys = (o: Record<string, number> | null | undefined) =>
    Object.keys(o ?? {}).sort().map(k => `${k}:${Number(o![k]).toFixed(2)}`).join(',');
  return JSON.stringify([
    r.brand, r.name, Number(r.price).toFixed(2), sortKeys(r.prices), r.image, r.images ?? [],
    Number(r.ratio).toFixed(3), r.url, r.description ?? '', r.category,
  ]);
}

// Every changed row gets a blurhash value, because a bulk upsert nulls any
// column some of its rows omit. A row whose image is the same as the stored
// one keeps its stored hash. Up to REFRESH_BLURHASH_MAX new images are
// hashed now, within a time budget, so a brand's first scrape (thousands of
// new products) still fits in one refresh call's time and CPU. Anything not
// reached stays null and backfill_blurhash picks it up. '' means "tried, no hash" (dead link, WebP-only host) so the
// backfill doesn't retry it forever. A new image clears that.
const REFRESH_BLURHASH_BUDGET_MS = 20000;
const REFRESH_BLURHASH_MAX = 60;
async function setBlurhashes(rows: Record<string, unknown>[], existing: Map<string, any>) {
  const toHash: string[] = [];
  for (const r of rows) {
    const e = existing.get(r.id as string);
    if (e && e.image === r.image) r.blurhash = e.blurhash ?? null;
    else toHash.push(r.image as string);
  }
  const hashes = await blurhashMany(toHash.slice(0, REFRESH_BLURHASH_MAX), Date.now() + REFRESH_BLURHASH_BUDGET_MS);
  for (const r of rows) {
    if (r.blurhash !== undefined) continue;
    const h = hashes.get(r.image as string);
    r.blurhash = h === undefined ? null : (h ?? '');
  }
}

function passesPreFilter(domain: string, products: ScrapedProduct[]): boolean {
  const blockedPatterns = ['amazon.', 'aliexpress.', 'temu.', 'wish.com'];
  if (blockedPatterns.some(p => domain.includes(p))) return false;
  if (domain.includes('.myshopify.com')) return false; // no custom domain — not a real indie brand site
  if (products.length > 500) return false; // dropshipper-scale catalog
  return true;
}

async function judgeBrand(anthropicKey: string, domain: string, products: ScrapedProduct[]) {
  const sample = products.slice(0, 8).map(p => `${p.name} — $${p.price}${p.description ? ' — ' + p.description.slice(0, 120) : ''}`).join('\n');
  const prompt = `${RUBRIC}

Brand domain: ${domain}
Sample products from this brand:
${sample}

Respond with ONLY a JSON object, no other text:
{"brand_name": "<the brand's actual display name, properly spaced and capitalized — infer it from the domain and product copy, e.g. 'leftfieldnyc.com' -> 'Left Field NYC', not a literal transcription of the domain>", "verdict": "approve"|"reject"|"uncertain", "confidence": <0-100>, "matched_categories": [...], "matched_styles": [...], "audience": "mens"|"womens"|"unisex", "reasoning": "<one or two sentences>"}`;

  const res = await fetchWithTimeout('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': anthropicKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 500,
      messages: [{ role: 'user', content: prompt }],
    }),
  });
  if (!res.ok) throw new Error(`Anthropic API ${res.status}: ${await res.text()}`);
  const data = await res.json();
  const text = data.content?.[0]?.text ?? '{}';
  const jsonMatch = text.match(/\{[\s\S]*\}/);
  return JSON.parse(jsonMatch ? jsonMatch[0] : '{}');
}

// Semantic embeddings for products (brand + name + description) — lets
// ranking compare products by what they actually are, not just shared
// category/style tags. voyage-4-lite, 1024 dimensions — must match the
// `vector(1024)` column in migration 010 exactly, or inserts fail.
//
// One request embeds a whole page (up to 1,000 texts / 120k tokens on
// Voyage's paid tier). The free tier (3 requests and 10k tokens a minute)
// is what stalled the first backfill at 23% (#216): with 20 texts a call
// every 500 ms, most calls came back 429 and counted as failures.
// A 429 or 5xx is retried with backoff; anything else is an error the
// caller reports. Returns the vectors in input order (null where Voyage
// left one out) and the tokens Voyage billed.
const VOYAGE_TIMEOUT_MS = 60_000;
async function generateEmbeddings(voyageKey: string, texts: string[]): Promise<{ embeddings: (number[] | null)[]; tokens: number }> {
  let lastError = '';
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt > 0) await sleep(2000 * 2 ** (attempt - 1));
    let res: Response;
    try {
      res = await fetch('https://api.voyageai.com/v1/embeddings', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'Authorization': `Bearer ${voyageKey}` },
        body: JSON.stringify({ input: texts, model: 'voyage-4-lite', input_type: 'document' }),
        signal: AbortSignal.timeout(VOYAGE_TIMEOUT_MS),
      });
    } catch (e) {
      lastError = `Voyage fetch: ${e instanceof Error ? e.message : String(e)}`;
      continue;
    }
    if (res.status === 429 || res.status >= 500) {
      lastError = `Voyage ${res.status}: ${(await res.text()).slice(0, 200)}`;
      continue;
    }
    if (!res.ok) throw new Error(`Voyage ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const data = await res.json();
    const embeddings: (number[] | null)[] = texts.map(() => null);
    for (const item of data.data ?? []) {
      if (typeof item.index === 'number') embeddings[item.index] = item.embedding ?? null;
    }
    return { embeddings, tokens: Number(data.usage?.total_tokens) || 0 };
  }
  throw new Error(lastError || 'Voyage failed');
}

// The text a product is embedded from. Unchanged from the first backfill so
// new vectors sit on the same map as the 27k already stored; the cap only
// bounds request size for a pathological scraped description (Voyage would
// truncate it at its 32k-token context anyway).
function embeddingText(r: { brand: string; name: string; description: string | null }) {
  return `${r.brand} ${r.name} ${r.description ?? ''}`.trim().slice(0, 32_000);
}

// Search keywords a shopper might actually type — distinct from category/
// style, and deliberately an LLM call rather than a keyword dictionary:
// product copy frequently never uses the obvious term at all (a swimwear
// brand's products described only by cut/seam details, never "swim"), so
// this needs to infer intent from brand + name + description, not match
// literal substrings.
//
// Batched like generateEmbeddings, for the same reason: one call per
// product meant a 250-product brand made 250 sequential Anthropic
// round-trips, which reliably ran past the Edge Function's execution
// time limit and got the run killed mid-brand — Jungmaven ended up with
// 7 of its 250 real products in the catalog before the kill. Chunked at
// 20 products per call keeps each prompt/response small enough to be
// reliable, while cutting a 250-product brand from 250 calls to ~13.
const SEARCH_KEYWORDS_BATCH_SIZE = 20;

async function generateSearchKeywordsBatch(
  anthropicKey: string,
  brand: string,
  items: { name: string; description?: string }[],
): Promise<string[][]> {
  const results: string[][] = items.map(() => []);

  for (let start = 0; start < items.length; start += SEARCH_KEYWORDS_BATCH_SIZE) {
    const chunk = items.slice(start, start + SEARCH_KEYWORDS_BATCH_SIZE);
    const list = chunk
      .map((p, i) => `${i}. ${p.name} — ${(p.description ?? '').slice(0, 160) || 'no description'}`)
      .join('\n');
    const prompt = `Brand: ${brand}

For each numbered product below, list 3-6 generic search terms a shopper
might type to find that product type — words for the item TYPE, not the
brand or styling details (e.g. for a bikini top: "swim", "swimwear",
"bikini"; for a chore coat: "jacket", "coat", "outerwear").

Products:
${list}

Respond with ONLY a JSON array of ${chunk.length} arrays of lowercase
strings, one per product in the same order as above, no other text.
Example shape: [["jacket","coat"],["shoe","sneaker"]]`;

    try {
      const res = await fetchWithTimeout('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': anthropicKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model: 'claude-haiku-4-5-20251001', max_tokens: 120 * chunk.length, messages: [{ role: 'user', content: prompt }] }),
      });
      if (res.ok) {
        const data = await res.json();
        const text = data.content?.[0]?.text ?? '[]';
        const match = text.match(/\[[\s\S]*\]/);
        const parsed = match ? JSON.parse(match[0]) : [];
        chunk.forEach((_, i) => {
          if (Array.isArray(parsed[i])) results[start + i] = parsed[i];
        });
      }
    } catch {
      // Leave this chunk's entries as [] — a bad chunk shouldn't fail the whole brand.
    }
  }

  return results;
}

// Cheap per-product category classification — no extra LLM call. Falls back
// to the brand's own judge-assigned matched_categories[0] when no keyword
// hits, since a brand-level category is still far better than NULL (which
// silently excludes a product from every category filter in the app).
const CATEGORY_KEYWORDS: Record<string, string[]> = {
  shoes:       ['shoe', 'sneaker', 'boot', 'sandal', 'loafer', 'slipper', 'heel', 'flat', 'moccasin', 'clog', 'espadrille'],
  bags:        ['bag', 'tote', 'backpack', 'pouch', 'wallet', 'clutch', 'satchel', 'duffel'],
  accessories: ['sunglass', 'eyewear', 'glasses', 'hat', 'cap', 'beanie', 'scarf', 'belt', 'jewelry', 'necklace', 'earring', 'bracelet', 'ring', 'watch', 'sock', 'tie'],
  home:        ['mug', 'candle', 'vase', 'pillow', 'blanket', 'throw', 'plate', 'bowl', 'rug', 'sheet', 'towel', 'ceramic', 'glassware', 'tray'],
  beauty:      ['serum', 'cream', 'lotion', 'fragrance', 'perfume', 'cologne', 'skincare', 'cleanser', 'lip', 'balm', 'oil', 'shampoo', 'soap'],
};

// products.category has a check constraint (migration 006) allowing only
// these six. The fallback is the judge's free-text matched_categories[0] —
// "fashion", "shirting", "denim", "footwear", "outerwear / jackets"... —
// which used to be written as-is, so every product that didn't hit a
// keyword failed the constraint. The old one-row-at-a-time upsert never
// checked its errors, so those products were silently dropped: a large
// part of why brands like Schott sat at 2 products.
const PRODUCT_CATEGORIES = new Set(['clothing', 'shoes', 'bags', 'accessories', 'home', 'beauty']);

function normalizeBrandCategory(raw: string | null): string {
  const lower = (raw ?? '').toLowerCase();
  if (PRODUCT_CATEGORIES.has(lower)) return lower;
  if (/foot|shoe|boot|sneaker/.test(lower)) return 'shoes';
  if (/beauty|skin|fragrance|cosmetic/.test(lower)) return 'beauty';
  if (/\bbag|leather goods/.test(lower)) return 'bags';
  if (/home|ceramic|furniture|interior/.test(lower)) return 'home';
  if (/access|eyewear|sunglass|jewel|hat|cap/.test(lower)) return 'accessories';
  return 'clothing';
}

function classifyCategory(productName: string, fallback: string | null): string {
  const lower = productName.toLowerCase();
  for (const [category, words] of Object.entries(CATEGORY_KEYWORDS)) {
    if (words.some(w => lower.includes(w))) return category;
  }
  return normalizeBrandCategory(fallback);
}

// Excludes two kinds of scraped "products" that aren't real catalog items:
// checkout add-ons that show up in products.json alongside real merchandise
// (shipping protection, warranties, gift wrap — found via Rikumo's "Free
// returns + package protection" at $1), and literal books, which don't fit
// a fashion/home/beauty catalog regardless of which brand happens to sell
// them (found via Tanner Goods and Orée New York both carrying books).
// Gift cards in any spelling too (#134): "Gift Card", "GIFTCARD",
// "E-Gift Card", "Gift Certificate $75", "Gift Voucher ~ hard copy".
const EXCLUDED_PRODUCT_PATTERNS = [
  /package protection/i, /shipping protection/i, /extended warranty/i,
  /gift wrap/i, /\bdonation\b/i,
  /\bbook\b/i,
  /gift\s*-?\s*cards?\b/i, /\be-?gift\b/i, /gift certificates?\b/i, /gift vouchers?\b/i,
];

function isExcludedProduct(productName: string): boolean {
  return EXCLUDED_PRODUCT_PATTERNS.some(p => p.test(productName));
}

// Self-check action: { "action": "summary" } returns recent brand decisions
// (with Sam's actual status, not just the judge's verdict) so judging
// patterns can be reviewed and the RUBRIC corrected without needing a
// dashboard screenshot each time. Uses the service-role key internally, so
// this bypasses RLS the same way writes already do — which is why it needs
// Sam's session or the cron secret, like the rest of this function.
async function getSummary(admin: AdminClient) {
  const { data } = await admin
    .from('brands')
    .select('name, domain, status, judge_confidence, judge_reasoning, matched_categories, matched_styles, created_at')
    .order('created_at', { ascending: false })
    .limit(100);
  const rows = data ?? [];

  // by_status above only reflects the most-recent-100 sample, which
  // undercounts once total brand rows exceed 100 (older pending/rejected
  // rows age out of the window even though they still exist). true_total
  // is a real count across the whole table, for tracking actual progress
  // during a long discovery run.
  const [approvedCount, rejectedCount, pendingCount] = await Promise.all([
    admin.from('brands').select('*', { count: 'exact', head: true }).eq('status', 'approved'),
    admin.from('brands').select('*', { count: 'exact', head: true }).eq('status', 'rejected'),
    admin.from('brands').select('*', { count: 'exact', head: true }).eq('status', 'pending_review'),
  ]);

  return {
    total: rows.length,
    by_status: {
      approved: rows.filter(r => r.status === 'approved').length,
      rejected: rows.filter(r => r.status === 'rejected').length,
      pending_review: rows.filter(r => r.status === 'pending_review').length,
    },
    true_total: {
      approved: approvedCount.count ?? null,
      rejected: rejectedCount.count ?? null,
      pending_review: pendingCount.count ?? null,
    },
    rejected: rows.filter(r => r.status === 'rejected'),
    pending: rows.filter(r => r.status === 'pending_review'),
  };
}


declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

type RefreshClaim = { run_id: number; brand_id: string; domain: string; attempt: number };

// Refreshes one claimed brand and reports back, whatever happens. A worker
// killed before it reports is caught by the claim's 10-minute lease.
async function refreshClaimed(admin: AdminClient, claim: RefreshClaim) {
  const finish = (status: 'done' | 'failed', r: { found?: number; written?: number; removed?: number; error?: string | null }) =>
    admin.rpc('catalog_refresh_finish', {
      p_run: claim.run_id, p_brand: claim.brand_id, p_status: status,
      p_found: r.found ?? null, p_written: r.written ?? null, p_removed: r.removed ?? null, p_error: r.error ?? null,
    });
  try {
    const { data: brand, error } = await admin.from('brands').select('*').eq('id', claim.brand_id).maybeSingle();
    if (error || !brand) {
      const message = error?.message ?? 'brand not found';
      await finish('failed', { error: message });
      return { status: 'failed', error: message };
    }
    const fx = await getUsdRates(admin);
    const result: { count: number; written?: number; removed: number; error?: string } = await refreshBrand(admin, brand, fx);
    const status = result.error ? 'failed' : 'done';
    const { error: finishError } = await finish(status, { found: result.count, written: result.written, removed: result.removed, error: result.error });
    if (finishError) console.error('[refresh_next] catalog_refresh_finish failed:', finishError.message);
    return { status, ...result };
  } catch (err) {
    await finish('failed', { error: String(err) });
    return { status: 'failed', error: String(err) };
  }
}

// See the backfill_gallery action. Rows per call, and the wall-clock budget
// that keeps a call well inside the Edge Function's ~150s.
const GALLERY_BACKFILL_ROWS = 2000;
const GALLERY_BACKFILL_BUDGET_MS = 100_000;
const GALLERY_WRITE_CONCURRENCY = 4;

async function backfillGallery(admin: AdminClient, brandId: string, after: string, maxPages: number) {
  const deadline = Date.now() + GALLERY_BACKFILL_BUDGET_MS;
  const { data: brand, error: brandError } = await admin.from('brands')
    .select('id, name, domain, feed_domain').eq('id', brandId).maybeSingle();
  if (brandError || !brand) return { error: brandError?.message ?? 'brand not found' };

  let query = admin.from('products').select('id, url, image')
    .eq('brand_id', brandId).in('status', ['active', 'stale']).eq('images', '{}');
  if (after) query = query.gt('id', after);
  const { data: rows, error } = await query.order('id').limit(GALLERY_BACKFILL_ROWS);
  if (error) return { brand: brand.name, error: error.message };
  if (!rows || rows.length === 0) return { brand: brand.name, checked: 0, updated: 0, next: null };

  // Shopify-backed store: every product's images by handle, all pages
  // (sold-out products too, since they may still be listed here).
  const byHandle = new Map<string, string[]>();
  const host = await findShopifyFeedHost(brand.domain, brand.feed_domain ?? null);
  if (host) {
    const { raw } = await readShopifyPages(host, '', SHOPIFY_MAX_PAGES);
    for (const p of raw) {
      const imgs = (p.images ?? []).map((i: any) => i?.src).filter(Boolean);
      if (p.handle && imgs.length > 0) byHandle.set(String(p.handle).toLowerCase(), imgs);
    }
  }

  const writes: { id: string; images: string[] }[] = [];
  let checked = 0, single = 0, unreachable = 0, pages = 0;
  let lastDone = after;
  for (const r of rows) {
    if (Date.now() > deadline) break;
    const handle = r.url.match(/\/products\/([^/?#]+)/)?.[1];
    let candidates = handle ? byHandle.get(safeDecode(handle).toLowerCase()) : undefined;
    if (!candidates) {
      // Not in the feed: the page itself, at the ld_json pace.
      if (pages >= maxPages) break;
      pages++;
      await sleep(LD_REQUEST_DELAY_MS);
      const html = await fetchText(r.url);
      if (html) candidates = (await pageGallery(r.url, html, findLdProduct(html))).images;
      else unreachable++;
    }
    checked++;
    lastDone = r.id;
    const gallery = buildGallery(r.image, candidates ?? []);
    if (gallery.length > 0) writes.push({ id: r.id, images: gallery });
    else single++;
  }

  let updated = 0;
  const writeErrors: string[] = [];
  const writeStart = Date.now();
  for (let i = 0; i < writes.length; i += GALLERY_WRITE_CONCURRENCY) {
    const results = await Promise.all(writes.slice(i, i + GALLERY_WRITE_CONCURRENCY).map(w =>
      admin.from('products').update({ images: w.images }, { count: 'exact' }).eq('id', w.id).eq('images', '{}')));
    for (const res of results) {
      if (res.error) writeErrors.push(res.error.message);
      else updated += res.count ?? 0;
    }
    if (writeErrors.length > 0) break; // stop rather than skip past rows that weren't written
  }

  const finished = checked === rows.length && rows.length < GALLERY_BACKFILL_ROWS;
  return {
    brand: brand.name, source: host ? 'shopify' : 'pages', checked, updated, single, unreachable, pages,
    write_ms: Date.now() - writeStart,
    error: writeErrors[0] ?? null,
    // Resume from the last row checked; null when the brand is done. On a
    // write error, resume from where this call started.
    next: writeErrors.length > 0 ? (after || null) : finished ? null : lastDone,
  };
}

// 15 products a minute, 3 at a time: gentle enough that Shopify's
// per-IP limit doesn't start answering 429 (a 250-request burst did).
const LINK_CHECK_BATCH = 15;
const LINK_CHECK_CONCURRENCY = 3;

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
function respond(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...corsHeaders },
  });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return respond({}, 200);
  try {
    const body = await req.json();

    // Every action needs Sam's session or the scheduled jobs' secret, apart
    // from the two pg_cron pokes; see _shared/catalog-auth.ts.
    const authAdmin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const auth = await authorize(req, requiredAccess(body ?? {}), liveAuthDeps(authAdmin.auth));
    if ('status' in auth) return respond({ error: 'Unauthorized' }, auth.status);
    const caller = auth.caller;

    if (body.action === 'summary') {
      const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
      return respond(await getSummary(admin));
    }

    // List brands awaiting review — used by the in-app review queue.
    if (body.action === 'list_pending') {
      const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

      const { data, error } = await admin
        .from('brands')
        .select('id, name, domain, platform, judge_confidence, judge_reasoning, matched_categories, matched_styles, audience, created_at')
        .eq('status', 'pending_review')
        .order('created_at', { ascending: false });
      if (error) return respond({ error: error.message }, 500);
      return respond({ brands: data ?? [] });
    }

    // Approve or reject a pending brand from the review queue. The
    // status='pending_review' guard on the update means a double-tap or a
    // stale client list can't re-decide something already resolved.
    if (body.action === 'review_decision') {
      const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

      const { brand_id, decision, note } = body;
      if (!brand_id || (decision !== 'approve' && decision !== 'reject')) {
        return respond({ error: 'Provide brand_id and decision ("approve"|"reject")' }, 400);
      }

      const status = decision === 'approve' ? 'approved' : 'rejected';
      const { data, error } = await admin
        .from('brands')
        .update({
          status,
          approved_by: decision === 'approve' && caller.kind === 'admin' ? caller.id : null,
          approved_at: decision === 'approve' ? new Date().toISOString() : null,
          // The real reason a human overrode the queue, distinct from
          // judge_reasoning (the AI's own reasoning at judgment time, which
          // for a queued/approve-verdict brand argues FOR it, not against).
          rejection_note: decision === 'reject' && note ? String(note).slice(0, 500) : null,
        })
        .eq('id', brand_id)
        .eq('status', 'pending_review')
        .select()
        .maybeSingle();
      if (error) return respond({ error: error.message }, 500);
      if (!data) return respond({ error: 'Brand was already decided or not found' }, 409);
      return respond({ ok: true, status });
    }

    // One-off cleanup action for brands named before the judge started
    // returning a proper brand_name: { "action": "rename", "renames": {
    // "domain.com": "Correct Name" } }. Not part of the normal intake flow.
    if (body.action === 'rename') {
      const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
      const renames: Record<string, string> = body.renames ?? {};
      const results = [];
      for (const [domain, name] of Object.entries(renames)) {
        const { data: brand, error } = await admin.from('brands').update({ name }).eq('domain', domain).select().single();
        if (brand) {
          // products.brand is denormalized at scrape time, not a live join — has to be fixed separately.
          await admin.from('products').update({ brand: name }).eq('brand_id', brand.id);
        }
        results.push({ domain, name, ok: !error, error: error?.message });
      }
      return respond({ results }, 200);
    }

    // One-off backfill for products inserted before classifyCategory existed,
    // or whose row was never touched by a later refresh (each refresh only
    // re-fetches the brand's current top ~20 items, so older accumulated
    // rows outside that window keep whatever category they were inserted
    // with — including null, from before this function set one at all).
    if (body.action === 'backfill_categories') {
      const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
      const { data: brands } = await admin.from('brands').select('id, matched_categories');
      const brandCategory = new Map<string, string | null>((brands ?? []).map((b: any) => [b.id, b.matched_categories?.[0] ?? null]));

      let updated = 0;
      let removed = 0;
      const pageSize = 500;
      // Each row processed below either gets a non-null category or gets
      // deleted, so it drops out of this same `is('category', null)` filter
      // on the next loop — re-querying range(0, pageSize-1) every time (no
      // incrementing offset) is what makes this converge instead of
      // skipping rows as the filtered set shrinks underneath an offset.
      while (true) {
        const { data: rows } = await admin
          .from('products').select('id, name, brand_id, category')
          .is('category', null)
          .range(0, pageSize - 1);
        if (!rows || rows.length === 0) break;
        for (const row of rows) {
          if (isExcludedProduct(row.name)) {
            await admin.from('products').delete().eq('id', row.id);
            removed++;
            continue;
          }
          const category = classifyCategory(row.name, brandCategory.get(row.brand_id as string) ?? null);
          await admin.from('products').update({ category }).eq('id', row.id);
          updated++;
        }
        if (rows.length < pageSize) break;
      }
      return respond({ updated, removed }, 200);
    }

    // Embeds active products that don't have an embedding yet (#216): new
    // intake (which leaves embedding empty) and the backlog. One page per
    // call, walked forward by id like backfill_blurhash: pass the response's
    // `next` as `after`, and start again without it once `next` is null.
    // Rows come from products_embedding_todo_idx (migration 062), so finding
    // them costs nothing however far the backfill has got.
    //
    // A page is one Voyage request (at most `limit` texts and ~100k tokens,
    // under the paid tier's 1,000 / 120k per request), then writes of
    // EMBED_WRITE_CHUNK rows through set_product_embeddings. Every written
    // row is inserted into two HNSW indexes (halfvec and embedding_bq),
    // which is the expensive part for the database, so chunks stay small and
    // the caller paces the calls (see backfill-embeddings.yml). `write_ms`
    // in the response is the database's share, to watch for slowdowns.
    // { "action": "backfill_embeddings", "limit": 300, "after": "<id>" }
    if (body.action === 'backfill_embeddings') {
      const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
      const voyageKey = Deno.env.get('VOYAGE_API_KEY');
      if (!voyageKey) {
        return respond({ error: 'VOYAGE_API_KEY secret not configured' }, 500);
      }
      const limit = Math.min(Math.max(Number(body.limit) || 300, 1), 1000);
      const TOKEN_BUDGET = 100_000; // estimated at 3 characters a token, which over-counts English
      const EMBED_WRITE_CHUNK = 50;

      let query = admin
        .from('products').select('id, brand, name, description')
        .is('embedding', null).eq('status', 'active');
      if (typeof body.after === 'string' && body.after) query = query.gt('id', body.after);
      const { data: rows, error } = await query.order('id').limit(limit);
      if (error) return respond({ error: error.message }, 500);
      if (!rows || rows.length === 0) return respond({ embedded: 0, failed: 0, tokens: 0, next: null }, 200);

      // Fill the page up to the token budget; the rest waits for the next call.
      const page: typeof rows = [];
      const texts: string[] = [];
      let estimated = 0;
      for (const r of rows) {
        const text = embeddingText(r);
        const cost = Math.ceil(text.length / 3) + 1;
        if (page.length > 0 && estimated + cost > TOKEN_BUDGET) break;
        page.push(r);
        texts.push(text);
        estimated += cost;
      }

      const t0 = Date.now();
      let result: Awaited<ReturnType<typeof generateEmbeddings>>;
      try {
        result = await generateEmbeddings(voyageKey, texts);
      } catch (e) {
        // Cursor doesn't move: the caller retries this page.
        return respond({ error: e instanceof Error ? e.message : String(e), next: body.after ?? '' }, 502);
      }
      const voyageMs = Date.now() - t0;

      let embedded = 0;
      let failed = 0;
      const t1 = Date.now();
      for (let i = 0; i < page.length; i += EMBED_WRITE_CHUNK) {
        const ids: string[] = [];
        const vectors: string[] = [];
        for (let j = i; j < Math.min(i + EMBED_WRITE_CHUNK, page.length); j++) {
          const v = result.embeddings[j];
          if (v && v.length === 1024) { ids.push(page[j].id); vectors.push(`[${v.join(',')}]`); }
          else failed++; // still null, so the next pass over the queue retries it
        }
        if (ids.length === 0) continue;
        const { data: n, error: writeError } = await admin.rpc('set_product_embeddings', { p_ids: ids, p_vectors: vectors });
        // Rows written before this chunk stay written; resume from there.
        if (writeError) return respond({ error: writeError.message, embedded, next: i > 0 ? page[i - 1].id : (body.after ?? '') }, 500);
        embedded += Number(n) || 0;
      }
      const writeMs = Date.now() - t1;

      const last = page[page.length - 1].id;
      const next = page.length < rows.length || rows.length === limit ? last : null;
      return respond({ embedded, failed, tokens: result.tokens, voyage_ms: voyageMs, write_ms: writeMs, next }, 200);
    }

    // Embedding coverage of the active catalog, for the backfill workflow's
    // log and for checking progress without SQL. Counts only, no product data.
    if (body.action === 'embedding_coverage') {
      const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
      const [all, missing] = await Promise.all([
        admin.from('products').select('id', { count: 'exact', head: true }).eq('status', 'active'),
        admin.from('products').select('id', { count: 'exact', head: true }).eq('status', 'active').is('embedding', null),
      ]);
      if (all.error || missing.error) return respond({ error: (all.error ?? missing.error)!.message }, 500);
      const active = all.count ?? 0;
      const without = missing.count ?? 0;
      return respond({ active, embedded: active - without, missing: without, coverage: active ? Math.round((1 - without / active) * 10000) / 100 : 0 }, 200);
    }

    // Blurhash for every active product that doesn't have one (#108): the
    // catalog that predates the column, and anything a refresh ran out of
    // time to hash. Rows come from the partial index in migration 033
    // (blurhash is null), walked forward by id: pass the response's `next`
    // as `after` on the following call, and start again without `after` once
    // `next` is null. Always reading the front of the index stalled the first
    // live backfill: every hashed row leaves a dead index entry there until
    // vacuum, and after ~30k the query hit the statement timeout.
    // One small page per call, written through set_product_blurhashes in
    // one statement: decoding is CPU, and a call that runs past the ~2s CPU
    // limit is killed before it writes anything.
    // { "action": "backfill_blurhash", "limit": 80, "after": "<id>" }
    if (body.action === 'backfill_blurhash') {
      const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
      const limit = Math.min(Math.max(Number(body.limit) || 80, 1), 300);
      let hashed = 0;
      let failed = 0;
      let query = admin
        .from('products').select('id, image')
        .is('blurhash', null).eq('status', 'active');
      if (typeof body.after === 'string' && body.after) query = query.gt('id', body.after);
      const { data: rows, error } = await query.order('id').limit(limit);
      if (error) return respond({ error: error.message }, 500);
      if (!rows || rows.length === 0) return respond({ hashed, failed, next: null }, 200);
      const hashes = await blurhashMany(rows.map(r => r.image), Date.now() + 60_000, 12);
      const done = rows.filter(r => hashes.has(r.image));
      const { error: writeError } = await admin.rpc('set_product_blurhashes', {
        p_hashes: Object.fromEntries(done.map(r => [r.id, hashes.get(r.image) ?? ''])),
      });
      if (writeError) return respond({ error: writeError.message }, 500);
      for (const r of done) hashes.get(r.image) ? hashed++ : failed++;
      // The cursor only moves past rows actually tried: if the decode budget
      // stopped the page early, the next call picks up the rest. The first
      // row is always tried (workers start before any decode time is spent).
      const firstUntried = rows.findIndex(r => !hashes.has(r.image));
      const next = firstUntried > 0 ? rows[firstUntried - 1].id
        : firstUntried === 0 ? rows[0].id
        : rows.length === limit ? rows[rows.length - 1].id : null;
      return respond({ hashed, failed, next }, 200);
    }

    // One-off backfill: classifies audience for every approved brand that
    // predates the audience field, using only what's already stored (name +
    // judge_reasoning + matched_categories/styles) — no re-scraping.
    if (body.action === 'backfill_audience') {
      const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
      const anthropicKeyLocal = Deno.env.get('ANTHROPIC_API_KEY');
      if (!anthropicKeyLocal) {
        return respond({ error: 'ANTHROPIC_API_KEY secret not configured' }, 500);
      }
      const { data: brands } = await admin
        .from('brands').select('id, name, judge_reasoning, matched_categories, matched_styles')
        .eq('status', 'approved')
        .is('audience', null);

      let updated = 0;
      let failed = 0;
      for (const brand of brands ?? []) {
        const prompt = `Brand: ${brand.name}
Categories: ${(brand.matched_categories ?? []).join(', ')}
Styles: ${(brand.matched_styles ?? []).join(', ')}
Notes: ${brand.judge_reasoning ?? 'none'}

Based on this brand's name and product focus, classify its primary customer audience.
Respond with ONLY a JSON object, no other text: {"audience": "mens"|"womens"|"unisex"}`;
        try {
          const res = await fetchWithTimeout('https://api.anthropic.com/v1/messages', {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-api-key': anthropicKeyLocal, 'anthropic-version': '2023-06-01' },
            body: JSON.stringify({ model: 'claude-haiku-4-5-20251001', max_tokens: 50, messages: [{ role: 'user', content: prompt }] }),
          });
          const data = await res.json();
          const text = data.content?.[0]?.text ?? '{}';
          const match = text.match(/\{[\s\S]*\}/);
          const audience = match ? JSON.parse(match[0]).audience : null;
          if (audience) {
            await admin.from('brands').update({ audience }).eq('id', brand.id);
            updated++;
          } else {
            failed++;
          }
        } catch {
          failed++;
        }
        await sleep(300);
      }
      return respond({ updated, failed }, 200);
    }

    // One-off backfill: generates search keywords for every product that
    // predates this field. No re-scraping — uses what's already stored.
    if (body.action === 'backfill_search_keywords') {
      const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
      const anthropicKeyLocal = Deno.env.get('ANTHROPIC_API_KEY');
      if (!anthropicKeyLocal) {
        return respond({ error: 'ANTHROPIC_API_KEY secret not configured' }, 500);
      }
      let updated = 0;
      let failed = 0;
      const pageSize = 200;
      while (true) {
        const { data: rows } = await admin
          .from('products').select('id, brand, name, description')
          .eq('search_keywords', '{}')
          .range(0, pageSize - 1);
        if (!rows || rows.length === 0) break;

        // Group by brand — one batched call per brand in this page, not
        // one call per product (see generateSearchKeywordsBatch).
        const byBrand = new Map<string, typeof rows>();
        for (const row of rows) {
          byBrand.set(row.brand, [...(byBrand.get(row.brand) ?? []), row]);
        }

        for (const [brand, brandRows] of byBrand) {
          const keywordsList = await generateSearchKeywordsBatch(anthropicKeyLocal, brand, brandRows);
          for (let i = 0; i < brandRows.length; i++) {
            const keywords = keywordsList[i];
            if (keywords.length > 0) {
              await admin.from('products').update({ search_keywords: keywords }).eq('id', brandRows[i].id);
              updated++;
            } else {
              failed++;
            }
          }
        }
        if (rows.length < pageSize) break;
        if (failed > 30) break;
      }
      return respond({ updated, failed }, 200);
    }

    // Approved brands whose products aren't all making it into the catalog —
    // see brand_coverage in migration 025 for the rules. Checked at the end
    // of the daily refresh workflow (fails the run so GitHub emails Sam) and
    // from the admin section in Settings.
    if (body.action === 'coverage_report') {
      const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
      const { data, error } = await admin.from('brand_coverage')
        .select('name, domain, platform, active_count, last_scrape_found, last_scrape_at, problem')
        .not('problem', 'is', null).order('name');
      if (error) return respond({ error: error.message }, 500);
      return respond({ flagged: data ?? [] });
    }

    // Scheduled refresh (#34, migration 053). pg_cron calls this every
    // minute while the day's run has brands left. Each call claims one
    // brand, answers 202 straight away, and refreshes it in the
    // background, so the caller (pg_net) never waits on a scrape.
    // { "action": "refresh_next" }               — background
    // { "action": "refresh_next", "wait": true }  — waits and returns the result
    if (body.action === 'refresh_next') {
      const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
      const { data: claims, error } = await admin.rpc('catalog_refresh_claim');
      if (error) return respond({ error: error.message }, 500);
      const claim = (claims as RefreshClaim[] | null)?.[0];
      if (!claim) return respond({ claimed: null }, 200);
      const work = refreshClaimed(admin, claim);
      if (body.wait) return respond({ claimed: claim, result: await work }, 200);
      if (typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(work);
      return respond({ claimed: claim }, 202);
    }

    // Starts a run by hand (the GitHub workflow's manual trigger). Refused
    // while a run is open, so it can't cut one short.
    if (body.action === 'refresh_start') {
      const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
      const { data: open } = await admin.from('catalog_refresh_runs').select('id').eq('status', 'running').maybeSingle();
      if (open) return respond({ error: `run ${open.id} is still open`, run_id: open.id }, 409);
      const { data, error } = await admin.rpc('catalog_refresh_start', { p_trigger: 'manual' });
      if (error) return respond({ error: error.message }, 500);
      return respond({ run_id: data }, 200);
    }

    // The latest runs, and the brands that didn't refresh in the newest
    // one. Read by the daily GitHub check.
    if (body.action === 'refresh_status') {
      const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
      const { data: runs, error } = await admin.from('catalog_refresh_summary').select('*').limit(body.limit ?? 5);
      if (error) return respond({ error: error.message }, 500);
      const latest = runs?.[0];
      const { data: problems } = latest
        ? await admin.from('catalog_refresh_brands').select('domain, status, attempts, error')
          .eq('run_id', latest.id).in('status', ['failed', 'timed_out']).order('domain')
        : { data: [] };
      return respond({ runs: runs ?? [], problems: problems ?? [] }, 200);
    }

    // One-off gallery backfill (#248): products stored before the scraper
    // kept every photo have an empty `images`. One brand per call, walked
    // by id; writes only `images`, only on rows still empty, so a refresh
    // landing in between always wins. Shopify-backed stores answer from
    // products.json (250 products a request); the rest page by page at one
    // request a second. Products with a single photo stay empty.
    // { "action": "backfill_gallery", "brand_id": "<uuid>", "after": "<id>", "pages": 40 }
    if (body.action === 'backfill_gallery') {
      const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
      if (typeof body.brand_id !== 'string') return respond({ error: 'brand_id required' }, 400);
      return respond(await backfillGallery(admin, body.brand_id, typeof body.after === 'string' ? body.after : '', Math.min(Math.max(Number(body.pages) || 40, 1), 60)), 200);
    }

    // Dead-link check (#35, migration 054). pg_cron calls this every
    // minute. Claims a batch of products (one per brand), answers 202,
    // and checks their page and image links in the background.
    // { "action": "check_links" }                — background
    // { "action": "check_links", "wait": true }   — waits and returns the results
    if (body.action === 'check_links') {
      const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
      const { data: batch, error } = await admin.rpc('link_check_claim', {
        p_limit: Math.min(body.limit ?? LINK_CHECK_BATCH, LINK_CHECK_BATCH), p_per_brand: 1,
      });
      if (error) return respond({ error: error.message }, 500);
      const products = (batch ?? []) as { id: string; url: string; image: string }[];
      if (products.length === 0) return respond({ claimed: 0 }, 200);
      const work = (async () => {
        const results = await checkProducts(fetch, products, LINK_CHECK_CONCURRENCY);
        const { data, error } = await admin.rpc('link_check_report', { p_results: results });
        if (error) console.error('[check_links] link_check_report failed:', error.message);
        return { results, ...(data?.[0] ?? {}), error: error?.message };
      })();
      if (body.wait) return respond({ claimed: products.length, ...await work }, 200);
      if (typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(work);
      return respond({ claimed: products.length }, 202);
    }

    // Convenience action: re-scrape currently-approved brands.
    // Supports optional offset + limit for paginated batching from the
    // GitHub Actions workflow — calling this in one shot on a large catalog
    // hits Supabase's 150s idle timeout.
    // { "action": "refresh_all", "refresh_offset": 0, "refresh_limit": 5 }
    if (body.action === 'refresh_all') {
      const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
      const offset = body.refresh_offset ?? 0;
      const limit  = body.refresh_limit  ?? 5;
      // id breaks created_at ties. Brands seeded together share a timestamp,
      // and without a tie-break their order changed between calls, so some
      // were refreshed twice a run and others never (#164).
      const { data: approved } = await admin.from('brands').select('domain').eq('status', 'approved')
        .order('created_at', { ascending: true }).order('id', { ascending: true })
        .range(offset, offset + limit - 1);
      body.domains = (approved ?? []).map((b: { domain: string }) => b.domain);
    }

    const { domains } = body;
    if (!Array.isArray(domains) || domains.length === 0) {
      return respond({ error: 'Provide a non-empty "domains" array' }, 400);
    }

    const anthropicKey = Deno.env.get('ANTHROPIC_API_KEY');
    if (!anthropicKey) {
      return respond({ error: 'ANTHROPIC_API_KEY secret not configured' }, 500);
    }

    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const fx = await getUsdRates(admin);
    const results: Record<string, unknown>[] = [];

    for (const domain of domains.slice(0, MAX_DOMAINS_PER_RUN)) {
      await sleep(REQUEST_DELAY_MS);

      // Skip brands already evaluated (respecting rejected_until cooldown).
      const { data: existing, error: lookupError } = await admin.from('brands').select('*').eq('domain', domain).maybeSingle();
      if (lookupError) {
        // Never treat a failed lookup as "brand not found" — that path re-judges
        // and overwrites via onConflict:'domain', which would silently revert an
        // already-approved/rejected brand back to pending_review on a transient blip.
        results.push({ domain, action: 'skipped_lookup_error', error: lookupError.message });
        continue;
      }
      if (existing) {
        if (existing.status === 'approved') {
          // Re-scrape products for an already-approved brand — no LLM call, no new review.
          results.push({ domain, action: 'refreshed_products', ...await refreshBrand(admin, existing, fx) });
          continue;
        }
        if (existing.status === 'rejected' && existing.rejected_until && new Date(existing.rejected_until) > new Date()) {
          results.push({ domain, action: 'skipped_cooldown' });
          continue;
        }
        if (existing.status === 'pending_review') {
          if (!body.auto_approve) {
            results.push({ domain, action: 'skipped_already_pending' });
            continue;
          }
          // Hand-picked path: promote straight to approved and scrape products now.
          const { error: promoteError } = await admin.from('brands').update({ status: 'approved', hand_picked: true }).eq('id', existing.id);
          if (promoteError) {
            results.push({ domain, action: 'db_error_promote', error: promoteError.message });
            continue;
          }
          results.push({ domain, action: 'auto_approved', ...await refreshBrand(admin, existing, fx) });
          continue;
        }
      }

      if (await isDisallowed(domain)) {
        results.push({ domain, action: 'skipped_robots_disallowed' });
        continue;
      }

      // Judging only needs a sample, so a single page here — the full
      // catalog is scraped by refreshBrand below once a brand is approved.
      const sample = await probeShopify(domain, fx, { maxPages: 1, feedDomain: existing?.feed_domain }) ?? await probeLdJson(domain, fx, { maxPages: 12 });
      if (!sample) {
        results.push({ domain, action: 'skipped_unscrapeable' });
        continue;
      }
      if (!passesPreFilter(domain, sample.products)) {
        results.push({ domain, action: 'rejected_pre_filter' });
        continue;
      }

      const judgment = await judgeBrand(anthropicKey, domain, sample.products);
      const brandName = judgment.brand_name || domain.replace(/\.(com|co|net|store)$/, '').replace(/[-_]/g, ' ')
        .replace(/\b\w/g, (c: string) => c.toUpperCase());

      // The judge's verdict used to be computed and thrown away — every brand
      // landed in pending_review regardless of whether the judge said approve,
      // reject, or uncertain, so a confident reject (e.g. an explicit
      // boho-chic or over-ceiling-luxury match) sat in the same queue as a
      // genuine approve call, forcing a manual re-decision of something
      // already decided. Only high-confidence rejects skip review — approve
      // and uncertain verdicts still go to pending_review as before.
      const REJECT_AUTO_CONFIDENCE = 70;
      const finalStatus = body.auto_approve
        ? 'approved'
        : judgment.verdict === 'reject' && (judgment.confidence ?? 0) >= REJECT_AUTO_CONFIDENCE
          ? 'rejected'
          : 'pending_review';
      const { data: brandRow, error: upsertError } = await admin.from('brands').upsert({
        name: brandName,
        domain,
        status: finalStatus,
        // Keep a hand-set feed_domain (and its platform) when re-judging an
        // existing brand; the upsert would otherwise reset both.
        platform: existing?.feed_domain && sample.platform !== 'shopify' ? existing.platform : sample.platform,
        feed_domain: existing?.feed_domain ?? sample.feedDomain,
        currency: sample.currency,
        has_usd_pricing: sample.hasUsdPricing,
        judge_confidence: judgment.confidence ?? null,
        judge_reasoning: judgment.reasoning ?? null,
        matched_categories: judgment.matched_categories ?? [],
        matched_styles: judgment.matched_styles ?? [],
        audience: judgment.audience ?? null,
        hand_picked: !!body.auto_approve,
      }, { onConflict: 'domain' }).select().single();

      if (upsertError) {
        results.push({ domain, action: 'db_error_upsert', error: upsertError.message });
        continue;
      }

      if (body.auto_approve && brandRow) {
        results.push({ domain, action: 'auto_approved', verdict: judgment.verdict, confidence: judgment.confidence, brand_id: brandRow.id, ...await refreshBrand(admin, brandRow, fx) });
      } else {
        const action = finalStatus === 'rejected' ? 'auto_rejected' : 'queued_for_review';
        results.push({ domain, action, verdict: judgment.verdict, confidence: judgment.confidence, brand_id: brandRow?.id });
      }
    }

    return respond({ results }, 200);
  } catch (err) {
    return respond({ error: String(err) }, 500);
  }
});
