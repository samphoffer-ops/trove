// The single click-out endpoint (#27). Every "Shop at [Brand]" tap opens
// GET /functions/v1/go?p=<productId>&u=<userId> in the browser, and this
// answers with a 302 to the brand's site. Links shared from the app add
// s=share (#138), so a friend's tap is logged apart from the sharer's own.
// Taps on a public Board page (#230) carry b=<share_slug> instead of a user
// id: the tap is credited to the Board's owner, looked up server-side, so
// the page never exposes who that is.
//
// Never an open redirect: the destination is always products.url for an
// active product, read server-side. Nothing in the request picks where the
// redirect goes; any url=/redirect= params are simply ignored.
//
// This is also the one source of truth for click_out events. The app no
// longer logs them itself, so each tap is counted exactly once, here.
//
// Kept free of Deno/Supabase globals so it can be tested with stubs
// (handler_test.ts); index.ts wires in the real database.

export type ActiveProduct = { id: string; url: string };

// via is set only for shared links; u is then the sharer, not the tapper.
// feedId is the app's feed request id (f=, #226) when the tap started from
// a feed card, so the click-out joins to that feed's impressions.
export type ClickOut = {
  userId: string; productId: string; url: string;
  via?: 'share' | 'board_link'; feedId?: string; boardId?: string;
};

// The owner of the live shared Board with this slug, if the product is on
// it (board_link_credit, migration 066); else null.
export type BoardCredit = { userId: string; boardId: string };

export type Deps = {
  // Returns the product only if it exists and is active, else null.
  findActiveProduct: (id: string) => Promise<ActiveProduct | null>;
  // True if the id was retired to products_archive (#178): the brand sold
  // out of it or took it down. Optional so a lookup failure here never
  // blocks the plain not-found answer.
  isArchived?: (id: string) => Promise<boolean>;
  logClickOut: (click: ClickOut) => Promise<void>;
  // Optional so a deploy without it still redirects; b= is then ignored.
  findBoardCredit?: (slug: string, productId: string) => Promise<BoardCredit | null>;
  // Keeps logging alive after the response is sent (EdgeRuntime.waitUntil).
  defer: (work: Promise<unknown>) => void;
  skimlinksPublisherId?: string;
};

const MAX_ID_LENGTH = 200;
const SLUG = /^[a-km-np-z2-9]{12}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Same Skimlinks server-side wrapper the app used to build client-side:
// https://go.skimresources.com/?id=<publisherId>&url=<destination>&xcust=<tracking>
// Without a publisher ID it's a no-op and the raw brand URL is used.
export function affiliateUrl(product: ActiveProduct, publisherId?: string): string {
  if (!publisherId) return product.url;
  const xcust = product.id.replace(/[^a-zA-Z0-9]/g, '').slice(0, 50);
  const params = new URLSearchParams({ id: publisherId, url: product.url, xcust });
  return `https://go.skimresources.com/?${params.toString()}`;
}

function isHttpUrl(value: string): boolean {
  try {
    const { protocol } = new URL(value);
    return protocol === 'https:' || protocol === 'http:';
  } catch {
    return false;
  }
}

function text(status: number, body: string): Response {
  return new Response(body, {
    status,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

// A product that's gone gets a small page instead of a bare error, since
// the person tapping is usually on a phone, from a link shared before the
// product sold out. Static text only: nothing from the request is echoed.
// Colors are Trove's bg and ink (mobile/src/lib/theme.ts).
function gonePage(status: 404 | 410, method: string): Response {
  const [title, body] = status === 410
    ? ['Sold out', 'This piece has sold out at the brand, so there\u2019s nothing to shop here any more.']
    : ['Not found', 'We couldn\u2019t find this piece. It may have been taken down by the brand.'];
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · Trove</title>
<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#FFF8F0;color:#0D1035;font:17px/1.45 -apple-system,system-ui,sans-serif}
main{max-width:320px;padding:28px;text-align:center}h1{font:400 28px/1.15 Georgia,serif;margin:0 0 12px}p{margin:0;color:#6B6D84}</style>
</head><body><main><h1>${title}</h1><p>${body}</p></main></body></html>`;
  return new Response(method === 'HEAD' ? null : html, {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

export function createHandler(deps: Deps) {
  return async (req: Request): Promise<Response> => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return text(405, 'Method not allowed');

    const params = new URL(req.url).searchParams;
    const productId = params.get('p')?.trim() ?? '';
    if (!productId || productId.length > MAX_ID_LENGTH) return text(400, 'Missing product');

    let product: ActiveProduct | null;
    try {
      product = await deps.findActiveProduct(productId);
    } catch (e) {
      console.error('[go] product lookup failed:', e);
      return text(502, 'Could not look up product');
    }
    // A stored URL that isn't http(s) is treated like a missing product
    // rather than handed to the browser.
    if (!product || !isHttpUrl(product.url)) {
      let archived = false;
      if (!product && deps.isArchived) {
        try { archived = await deps.isArchived(productId); }
        catch (e) { console.error('[go] archive lookup failed:', e); }
      }
      return gonePage(archived ? 410 : 404, req.method);
    }

    const destination = affiliateUrl(product, deps.skimlinksPublisherId);

    // Only real taps count: HEAD (link checkers, previews) redirects
    // without logging. Signed-out taps aren't logged, same as the app's
    // own event logger, since events.user_id is required.
    const userId = params.get('u') ?? '';
    const slug = params.get('b') ?? '';
    if (req.method === 'GET' && SLUG.test(slug) && deps.findBoardCredit) {
      const credit = deps.findBoardCredit;
      deps.defer(
        credit(slug, product.id)
          .then(c => c && deps.logClickOut({
            userId: c.userId, productId: product!.id, url: destination, via: 'board_link', boardId: c.boardId,
          }))
          .catch(e => console.error('[go] board click_out not logged:', e)),
      );
    } else if (req.method === 'GET' && UUID.test(userId)) {
      const click: ClickOut = { userId, productId: product.id, url: destination };
      if (params.get('s') === 'share') click.via = 'share';
      const feedId = params.get('f') ?? '';
      if (UUID.test(feedId)) click.feedId = feedId;
      deps.defer(
        deps.logClickOut(click)
          .catch(e => console.error('[go] click_out not logged:', e)),
      );
    }

    return new Response(null, {
      status: 302,
      headers: { Location: destination, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' },
    });
  };
}
