// Shopify's CDN serves a file at many sizes, picked by a suffix before the
// extension: `tee_small.jpg` is a 100px rendition of `tee.jpg`. Some stores
// put those tiny renditions in their page ld+json (Marine Layer lists
// `_small`, so every one of its photos was 84×100, #234). Dropping the
// suffix asks the same CDN for the brand's original upload: the picture is
// the brand's own and is not edited, only no longer shrunk.
//
// Only the legacy named sizes that are too small for a feed card are
// removed. Larger or explicit sizes (`_grande`, `_1024x`, `_800x1000`) are
// left as the brand chose them.
const TINY_SIZE = /_(?:pico|icon|thumb|small|compact|medium)(?=\.[a-z0-9]+$)/i;

// Works on the string rather than rebuilding it through URL, so nothing
// else in the address (encoding, query, fragment) can change.
export function fullSizeShopifyImage(url: string): string {
  const cut = url.search(/[?#]/);
  const path = cut < 0 ? url : url.slice(0, cut);
  const rest = cut < 0 ? '' : url.slice(cut);
  const host = path.match(/^(?:https?:)?\/\/([^/]+)/i)?.[1]?.toLowerCase();
  if (!host) return url;
  if (host !== 'cdn.shopify.com' && !path.includes('/cdn/shop/')) return url;
  return path.replace(TINY_SIZE, '') + rest;
}
