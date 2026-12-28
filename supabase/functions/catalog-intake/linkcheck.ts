// Dead-link check (#35). Decides whether a product's page and image still
// work. Only an unambiguous answer hides a product:
//   * the page or image answers 404 or 410, or
//   * the page redirects to the store's home page (what many stores do
//     with a product they've taken down), or
//   * the image URL now serves a web page instead of an image.
// Anything else that goes wrong (403 or 429 from bot protection, 5xx, a
// timeout, a network error) is "unknown": it's recorded but changes
// nothing, so a store having a bad minute never empties its listings.
//
// Kept free of Deno/Supabase globals so linkcheck_test.ts can run it
// against a stub fetch.

export type LinkVerdict = 'ok' | 'dead' | 'unknown';
export type LinkResult = { verdict: LinkVerdict; status: number | null; reason: string | null };
export type ProductLinks = { id: string; url: string; image: string };
export type ProductCheck = {
  id: string;
  verdict: LinkVerdict;
  page_status: number | null;
  image_status: number | null;
  reason: string | null;
};

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

// Deno's fetch sends `Accept-Language: *` unless told otherwise, and
// Shopify answers that with a 302 to the home page: for a product that's
// gone (a plain 404 to a browser) and for some that are live (#211). So
// ask the way a browser does.
export const HEADERS = {
  'User-Agent': 'TroveCatalogBot/1.0',
  'Accept': 'text/html,application/xhtml+xml,image/avif,image/webp,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
};
// Some stores refuse HEAD but serve GET; retry those with GET.
const RETRY_WITH_GET = new Set([400, 403, 405, 501]);

async function request(fetchFn: Fetch, url: string, method: 'HEAD' | 'GET', timeoutMs: number) {
  const res = await fetchFn(url, { method, redirect: 'follow', headers: HEADERS, signal: AbortSignal.timeout(timeoutMs) });
  // Never read a body; release it so the connection is freed.
  await res.body?.cancel().catch(() => {});
  return res;
}

// Some stores' images are protocol-relative (//cdn.shop/...); browsers
// and the app load those over https.
export function absoluteUrl(url: string): string {
  return url.startsWith('//') ? `https:${url}` : url;
}

async function fetchStatus(fetchFn: Fetch, rawUrl: string, timeoutMs: number): Promise<Response | string> {
  const url = absoluteUrl(rawUrl);
  try {
    const head = await request(fetchFn, url, 'HEAD', timeoutMs);
    if (!RETRY_WITH_GET.has(head.status)) return head;
    return await request(fetchFn, url, 'GET', timeoutMs);
  } catch (err) {
    return err instanceof Error && err.name === 'TimeoutError' ? 'timeout' : `network error: ${String(err).slice(0, 200)}`;
  }
}

function isHomePage(original: string, final: string): boolean {
  try {
    const a = new URL(original), b = new URL(final);
    const path = (u: URL) => u.pathname.replace(/\/+$/, '');
    return path(a) !== '' && path(b) === '';
  } catch {
    return false;
  }
}

export async function checkPage(fetchFn: Fetch, url: string, timeoutMs = 10000): Promise<LinkResult> {
  const res = await fetchStatus(fetchFn, url, timeoutMs);
  if (typeof res === 'string') return { verdict: 'unknown', status: null, reason: res };
  if (res.status === 404 || res.status === 410) return { verdict: 'dead', status: res.status, reason: `page ${res.status}` };
  if (res.ok) {
    if (res.url && isHomePage(url, res.url)) return { verdict: 'dead', status: res.status, reason: 'page redirects to the home page' };
    return { verdict: 'ok', status: res.status, reason: null };
  }
  return { verdict: 'unknown', status: res.status, reason: `page ${res.status}` };
}

export async function checkImage(fetchFn: Fetch, url: string, timeoutMs = 10000): Promise<LinkResult> {
  const res = await fetchStatus(fetchFn, url, timeoutMs);
  if (typeof res === 'string') return { verdict: 'unknown', status: null, reason: `image ${res}` };
  if (res.status === 404 || res.status === 410) return { verdict: 'dead', status: res.status, reason: `image ${res.status}` };
  if (res.ok) {
    const type = res.headers.get('content-type') ?? '';
    if (type.startsWith('text/html')) return { verdict: 'dead', status: res.status, reason: 'image URL serves a web page' };
    return { verdict: 'ok', status: res.status, reason: null };
  }
  return { verdict: 'unknown', status: res.status, reason: `image ${res.status}` };
}

// Page and image both have to work. Dead beats unknown beats ok.
export async function checkProduct(fetchFn: Fetch, p: ProductLinks, timeoutMs = 10000): Promise<ProductCheck> {
  const [page, image] = await Promise.all([checkPage(fetchFn, p.url, timeoutMs), checkImage(fetchFn, p.image, timeoutMs)]);
  const order: LinkVerdict[] = ['dead', 'unknown', 'ok'];
  const worst = order.find(v => page.verdict === v || image.verdict === v)!;
  const reason = [page, image].filter(r => r.verdict === worst && r.reason).map(r => r.reason).join('; ') || null;
  return { id: p.id, verdict: worst, page_status: page.status, image_status: image.status, reason };
}

// Checks a batch with at most `concurrency` products in flight.
export async function checkProducts(fetchFn: Fetch, products: ProductLinks[], concurrency = 8, timeoutMs = 10000): Promise<ProductCheck[]> {
  const out: ProductCheck[] = [];
  let next = 0;
  const worker = async () => {
    while (next < products.length) {
      const p = products[next++];
      out.push(await checkProduct(fetchFn, p, timeoutMs));
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, products.length) }, worker));
  return out;
}
