// A product's photo gallery, as the brand shows it (#248).
//
// Nothing here edits a picture: it only decides which of the brand's own
// image URLs to store, and in what order. Size variants of one file count
// once, and the full-size original wins over a shrunk rendition (#234).
import { fullSizeShopifyImage } from './shopifyimage.ts';

// Absolute https URL for a src as pages write it: protocol-relative
// (`//cdn.shopify.com/...`, what Shopify's product .js returns) or
// relative to the page. Anything that isn't an http(s) image URL is dropped.
export function absoluteImageUrl(src: unknown, pageUrl?: string): string | null {
  if (typeof src !== 'string') return null;
  const s = src.trim().replace(/&amp;/g, '&');
  if (!s || s.startsWith('data:')) return null;
  if (s.startsWith('//')) return `https:${s}`;
  if (/^https?:\/\//i.test(s)) return s;
  if (!pageUrl) return null;
  try { return new URL(s, pageUrl).href; } catch { return null; }
}

// Same file at any size: the last path segment without query/fragment
// and without a Shopify size suffix (`_small`, `_1024x1024`, `_x800`,
// `_800x@2x`, `_crop_center`). Host and folder are ignored, so the store
// domain's /cdn/shop/files/x.jpg and cdn.shopify.com/.../files/x.jpg match.
// Compared only within one product's images.
const SIZE_SUFFIX = /_(?:pico|icon|thumb|small|compact|medium|large|grande|original|master|\d+x\d*|x\d+)(?:@\dx)?(?:_crop_[a-z]+)?(?=\.[a-z0-9]+$)/i;
export function imageKey(url: string): string {
  const path = url.split(/[?#]/)[0];
  let file = path.slice(path.lastIndexOf('/') + 1);
  try { file = decodeURIComponent(file); } catch { /* keep it encoded */ }
  file = file.toLowerCase();
  return file.replace(SIZE_SUFFIX, '');
}

const hasSizeSuffix = (url: string) => {
  const path = url.split(/[?#]/)[0];
  return SIZE_SUFFIX.test(path.slice(path.lastIndexOf('/') + 1));
};
const hasSizeQuery = (url: string) => /[?&](?:width|height|w|h|sw|sh)=/i.test(url);

// The gallery to store with a product whose main image is `hero`: the hero
// first, exactly as stored in products.image (the app shows image, then
// images minus that exact URL), then every other picture once, in the
// brand's order. Returns [] when there's nothing beyond the hero, matching
// what the Shopify path has always stored for one-photo products.
export function buildGallery(hero: string, candidates: (string | null | undefined)[]): string[] {
  const heroKey = imageKey(hero);
  const order: string[] = [];
  const byKey = new Map<string, string>();
  for (const raw of candidates) {
    if (!raw) continue;
    const url = fullSizeShopifyImage(raw);
    const key = imageKey(url);
    if (!key || key === heroKey) continue;
    const seen = byKey.get(key);
    if (seen === undefined) { order.push(key); byKey.set(key, url); continue; }
    // Prefer the plain original over a sized rendition of the same file.
    const rank = (u: string) => Number(hasSizeSuffix(u)) + Number(hasSizeQuery(u));
    if (rank(url) < rank(seen)) byKey.set(key, url);
  }
  if (order.length === 0) return [];
  return [hero, ...order.map(k => byKey.get(k)!)];
}

// Every image URL a schema.org Product / ProductGroup names, in order: its
// own `image` (a string, an array, or ImageObjects), then its offers' and
// variants' images. `{"@id": ...}` references without a URL are skipped.
export function ldImages(ld: any, pageUrl?: string): string[] {
  const out: string[] = [];
  const add = (v: any) => {
    if (v == null) return;
    if (Array.isArray(v)) { for (const x of v) add(x); return; }
    if (typeof v === 'string') { const u = absoluteImageUrl(v, pageUrl); if (u) out.push(u); return; }
    if (typeof v === 'object') add(v.contentUrl ?? v.url ?? (typeof v.image === 'string' ? v.image : undefined));
  };
  add(ld?.image);
  const asList = (v: any) => (Array.isArray(v) ? v : v ? [v] : []);
  for (const o of asList(ld?.offers ?? ld?.Offers)) add(o?.image);
  for (const v of asList(ld?.hasVariant)) {
    add(v?.image);
    for (const o of asList(v?.offers)) add(o?.image);
  }
  return out;
}

// og:image tags (and their secure_url form), in page order.
export function ogImages(html: string, pageUrl?: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = m[0];
    const prop = tag.match(/\b(?:property|name)\s*=\s*["']([^"']+)["']/i)?.[1]?.toLowerCase();
    if (prop !== 'og:image' && prop !== 'og:image:secure_url' && prop !== 'og:image:url') continue;
    const content = tag.match(/\bcontent\s*=\s*["']([^"']*)["']/i)?.[1];
    const u = absoluteImageUrl(content, pageUrl);
    if (u) out.push(u);
  }
  return out;
}

// A product page served by Shopify: its /products/<handle> URL plus a
// Shopify CDN reference in the HTML. Such a page's product also answers
// at <url>.js with every image in the brand's order, which its ld+json
// usually doesn't carry (most themes list one picture).
export function shopifyProductJsUrl(pageUrl: string, html: string): string | null {
  if (!/(?:cdn\.shopify\.com|\/cdn\/shop\/|Shopify\.shop\b)/.test(html)) return null;
  const m = pageUrl.match(/^(https?:\/\/[^/?#]+(?:\/[^/?#]+)*\/products\/[^/?#]+)/i);
  return m ? `${m[1]}.js` : null;
}

// Image URLs from a Shopify product .js / .json body, in the brand's order.
export function shopifyJsImages(data: any): string[] {
  const list: any[] = data?.product?.images ?? data?.images ?? [];
  return list
    .map(i => absoluteImageUrl(typeof i === 'string' ? i : i?.src))
    .filter((u): u is string => !!u);
}
