// The public Board page (#230): shoptrove.app/b/<slug>, rendered on the
// server as plain HTML and CSS, with no JavaScript, so it loads fast on
// mobile data and link previews see real tags. Used by api/board.mjs;
// kept free of Vercel and Node APIs so boardPage_test.ts can run it.
//
// Everything on the page comes from shared_board(slug) (migration 066),
// which returns only the Board's name, the owner's display name, the cover
// photo and, per piece, image, brand, name, price, order and sold-out
// state. Stopped, private and unknown links all get the same page.
//
// Design: docs/design-spec.md §7 Boards and mobile/src/lib/theme.ts. The
// layout is the app's (src/lib/boardLayout.ts): the name in Young Serif,
// the owner under it, one lead, then a single piece at two-thirds width,
// switching sides, then a pair at one height. Product images are shown
// exactly as stored: never cropped, resized server-side or re-encoded.

export const SITE_URL = 'https://shoptrove.app';

// Public client values, the same ones scripts/build-web.mjs builds the site
// with (the anon key is safe to ship; RLS and 066's grants protect data).
export const SUPABASE_URL = 'https://xxyserlkigllpmtxzlsa.supabase.co';
export const SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inh4eXNlcmxraWdsbHBtdHh6bHNhIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODE2MjQ2NzEsImV4cCI6MjA5NzIwMDY3MX0.69xsoMopJi39sCbHmQZC3I-AeZiP-aKg9KQns4CS6uk';

// Trove's App Store page, once the listing is live (App Store Connect →
// App Information → Apple ID). Until then "Get Trove" goes to the site's
// home page, which says the app is coming soon.
export const APP_STORE_ID = '';
export const GET_APP_URL = APP_STORE_ID ? `https://apps.apple.com/app/id${APP_STORE_ID}` : `${SITE_URL}/`;

export const SUPPORT_EMAIL = 'support@shoptrove.app';

// Same alphabet and length as public.new_share_slug() (066).
export const SLUG = /^[a-km-np-z2-9]{12}$/;

// Theme tokens (mobile/src/lib/theme.ts). Plain values here because this
// file runs outside React Native.
const C = {
  bg: '#FFF8F0', text: '#0D1035', textMuted: '#6B6D84', accent: '#FF4422',
  stoneSoft: '#F2EBE1', surface: '#FFFFFF', border: '#EAE4DC',
};
const S = { 1: 4, 2: 6, 3: 8, 4: 12, 5: 18, 6: 28, screen: 18, gutter: 12 };

// ---------------------------------------------------------------------------
// Data

/**
 * Reads a shared Board through shared_board(slug). Returns null for a link
 * that isn't live (or a malformed slug); throws on a network or server error
 * so the caller can answer 502 rather than "not shared".
 */
export async function fetchSharedBoard(slug, fetchImpl = fetch) {
  if (!SLUG.test(slug)) return null;
  const res = await fetchImpl(`${SUPABASE_URL}/rest/v1/rpc/shared_board`, {
    method: 'POST',
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ p_slug: slug }),
  });
  if (!res.ok) throw new Error(`shared_board ${res.status}`);
  const board = await res.json();
  return board && typeof board === 'object' && Array.isArray(board.pieces) ? board : null;
}

/** Counts a page open or a "Get Trove" tap (log_board_link_event, 066). */
export async function logLinkEvent(slug, kind, fetchImpl = fetch) {
  if (!SLUG.test(slug)) return;
  await fetchImpl(`${SUPABASE_URL}/rest/v1/rpc/log_board_link_event`, {
    method: 'POST',
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ p_slug: slug, p_kind: kind }),
  });
}

// ---------------------------------------------------------------------------
// Layout: mirrors src/lib/boardLayout.ts (boardPage_test.ts checks they agree).

export const SOLO_FRACTION = 0.66;
export const SOLO_MAX_HEIGHT = 1.2;
export const FALLBACK_ASPECT = 0.8;

export function arrangeRows(rest) {
  const rows = [];
  let side = 'right';
  let slot = 0;
  let i = 0;
  while (i < rest.length) {
    const left = rest.length - i;
    const wantsSolo = slot % 2 === 0 ? left !== 2 : left === 1;
    if (wantsSolo) {
      rows.push({ kind: 'solo', side, items: [rest[i]] });
      side = side === 'right' ? 'left' : 'right';
      i += 1;
    } else {
      rows.push({ kind: 'pair', items: [rest[i], rest[i + 1]] });
      i += 2;
    }
    slot += 1;
  }
  return rows;
}

export function safeAspect(aspect) {
  return aspect && Number.isFinite(aspect) && aspect > 0.1 && aspect < 10 ? aspect : FALLBACK_ASPECT;
}

/** Width over height from the stored ratio (height over width). */
export function aspectOf(piece) {
  const ratio = Number(piece.ratio);
  return safeAspect(ratio > 0 ? 1 / ratio : NaN);
}

/** A solo piece's width as a share of the column (boardLayout.sizeRow). */
export function soloWidthFraction(aspect) {
  const a = safeAspect(aspect);
  return Math.min(SOLO_FRACTION, SOLO_MAX_HEIGHT * a);
}

/** The lead: the cover piece, else the newest (boardLayout.arrangeBoard). */
export function splitLead(pieces, leadId) {
  if (pieces.length === 0) return { lead: null, rest: [] };
  const found = leadId ? pieces.findIndex(p => p.product_id === leadId) : -1;
  const index = Math.max(0, found);
  return { lead: pieces[index], rest: pieces.filter((_, i) => i !== index) };
}

// ---------------------------------------------------------------------------
// HTML

export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
  ));
}

/** Only http(s) image URLs reach the page; anything else shows no image. */
export function safeImageUrl(url) {
  try {
    const u = new URL(String(url));
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : '';
  } catch {
    return '';
  }
}

export function formatPrice(price) {
  const n = Number(price);
  if (!Number.isFinite(n) || n <= 0) return '';
  return new Intl.NumberFormat('en-US', {
    style: 'currency', currency: 'USD', maximumFractionDigits: n % 1 === 0 ? 0 : 2,
  }).format(n);
}

/** The go redirect, credited to the Board's owner by slug (no user id). */
export function goUrl(productId, slug) {
  const params = new URLSearchParams({ p: productId, b: slug });
  return `${SUPABASE_URL}/functions/v1/go?${params.toString()}`;
}

const FONT_FACE = `@font-face{font-family:"Young Serif";src:url(/fonts/YoungSerif-Regular.ttf) format("truetype");font-weight:400;font-style:normal;font-display:swap}`;

const BASE_CSS = `${FONT_FACE}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:${C.bg};color:${C.text};font:16px/1.45 -apple-system,BlinkMacSystemFont,"SF Pro Text","Helvetica Neue",Arial,sans-serif}
a{color:inherit}
.page{max-width:640px;margin:0 auto;padding-bottom:${S[6] * 2}px}
.bar{display:flex;align-items:center;justify-content:space-between;padding:${S[4]}px ${S.screen}px}
.bar .logo img{display:block;height:30px;width:auto}
.get{display:inline-flex;align-items:center;height:36px;padding:0 ${S[5]}px;border-radius:999px;background:${C.accent};color:${C.text};font-weight:600;font-size:15px;text-decoration:none}
.serif{font-family:"Young Serif",Georgia,serif;font-weight:400;font-style:normal}
.footer{padding:${S[6] * 2}px ${S.screen}px 0;color:${C.textMuted};font-size:13px;line-height:1.5}
.footer p{margin:0 0 ${S[3]}px}
.footer a{color:${C.textMuted}}`;

function head({ title, description, url, image, status }) {
  const tags = [
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">',
    `<title>${esc(title)}</title>`,
    `<meta name="description" content="${esc(description)}">`,
    // Shared Boards are for the people they're sent to, not search engines.
    '<meta name="robots" content="noindex,nofollow">',
    `<meta name="theme-color" content="${C.bg}">`,
    '<link rel="icon" href="/favicon.ico">',
  ];
  if (status === 200) {
    tags.push(
      '<meta property="og:type" content="website">',
      '<meta property="og:site_name" content="Trove">',
      `<meta property="og:title" content="${esc(title)}">`,
      `<meta property="og:description" content="${esc(description)}">`,
      `<meta property="og:url" content="${esc(url)}">`,
      `<meta property="og:image" content="${esc(image)}">`,
      '<meta property="og:image:width" content="1200">',
      '<meta property="og:image:height" content="630">',
      `<meta property="og:image:alt" content="${esc(title)}">`,
      '<meta name="twitter:card" content="summary_large_image">',
      `<meta name="twitter:title" content="${esc(title)}">`,
      `<meta name="twitter:description" content="${esc(description)}">`,
      `<meta name="twitter:image" content="${esc(image)}">`,
      `<link rel="canonical" href="${esc(url)}">`,
    );
    if (APP_STORE_ID) tags.push(`<meta name="apple-itunes-app" content="app-id=${APP_STORE_ID}, app-argument=${esc(url)}">`);
  }
  return tags.join('\n');
}

function bar(getHref) {
  return `<header class="bar">
<a class="logo" href="/" aria-label="Trove"><img src="/site/trove-lockup.svg" alt="Trove" width="97" height="30"></a>
${getHref ? `<a class="get" href="${esc(getHref)}">Get Trove</a>` : ''}
</header>`;
}

function pieceHtml(piece, slug, { widthPct, lead = false }) {
  const aspect = aspectOf(piece);
  const img = safeImageUrl(piece.image);
  const brand = piece.brand || '';
  const name = piece.name || '';
  const price = formatPrice(piece.price);
  const soldOut = !!piece.sold_out;
  const alt = [brand, name].filter(Boolean).join(', ');
  const caption = soldOut
    ? `<span class="brand">${esc(brand)}</span><span class="sold">Sold out</span>`
    : `<span class="brand">${esc(brand)}</span>${price ? `<span class="price">${esc(price)}</span>` : ''}`;
  // width/height attributes give the browser the stored shape before the
  // image arrives; CSS then keeps the image's own proportions (no crop).
  const w = 600;
  const h = Math.round(w / aspect);
  const image = img
    ? `<img src="${esc(img)}" alt="${esc(alt)}" width="${w}" height="${h}" loading="${lead ? 'eager' : 'lazy'}" decoding="async"${lead ? ' fetchpriority="high"' : ''} referrerpolicy="no-referrer">`
    : '';
  const frame = `<span class="frame${soldOut ? ' soldout' : ''}" style="aspect-ratio:${aspect.toFixed(4)}">${image}</span>`;
  const body = soldOut
    ? `<div class="piece-in" aria-label="${esc(alt)}, sold out">${frame}<span class="cap">${caption}</span></div>`
    : `<a class="piece-in" href="${esc(goUrl(piece.product_id, slug))}" rel="nofollow noopener">${frame}<span class="cap">${caption}</span></a>`;
  const style = widthPct != null ? ` style="flex:${aspect.toFixed(4)} 1 0%"` : '';
  return `<div class="piece${lead ? ' lead' : ''}"${style}>${body}</div>`;
}

function rowHtml(row, slug) {
  if (row.kind === 'solo') {
    const [p] = row.items;
    const pct = (soloWidthFraction(aspectOf(p)) * 100).toFixed(3);
    return `<div class="row solo ${row.side}"><div class="solo-w" style="width:${pct}%">${pieceHtml(p, slug, {})}</div></div>`;
  }
  // A pair shares one height: flex-grow in proportion to each image's
  // aspect, from a zero basis, fills the column exactly (boardLayout.sizeRow).
  return `<div class="row pair">${row.items.map(p => pieceHtml(p, slug, { widthPct: 0 })).join('')}</div>`;
}

// Progressive: the stored ratio lays the page out before images arrive, and
// once each image loads its real shape takes over, as in the app (the
// catalog's stored ratio is sometimes off). Without JavaScript the page still
// works; an image then sits whole inside a frame of the stored shape.
const SHAPE_SCRIPT = `(function(){
function fit(img){var w=img.naturalWidth,h=img.naturalHeight;if(!w||!h)return;var a=w/h;if(a<0.1||a>10)return;
var f=img.parentNode;f.style.aspectRatio=String(a);var p=f.closest('.piece');if(!p)return;
if(p.parentNode.classList.contains('pair'))p.style.flex=a+' 1 0%';
var s=p.closest('.solo-w');if(s)s.style.width=Math.min(${SOLO_FRACTION * 100},${SOLO_MAX_HEIGHT * 100}*a)+'%';}
document.querySelectorAll('.frame img').forEach(function(img){if(img.complete)fit(img);else img.addEventListener('load',function(){fit(img)});});
})();`;

const BOARD_CSS = `
.mast{padding:${S[5]}px ${S.screen}px 0}
.mast h1{margin:0;font-size:48px;line-height:52px;letter-spacing:-1.68px;overflow-wrap:anywhere}
.mast .owner{margin:${S[2]}px 0 0;font-size:15px;font-weight:600;line-height:20px}
.leadwrap{margin-top:${S[6]}px}
.cover img{display:block;width:100%;height:auto;background:${C.stoneSoft}}
.rows{padding:${S[6]}px ${S.screen}px 0;display:flex;flex-direction:column;gap:${S[6]}px}
.row{display:flex}
.row.pair{gap:${S.gutter}px;align-items:flex-start}
.row.solo.right{justify-content:flex-end}
.piece{min-width:0}
.piece-in{display:block;text-decoration:none;color:inherit}
.frame{display:block;width:100%;border-radius:5px;overflow:hidden;background:${C.stoneSoft}}
.frame img{display:block;width:100%;height:100%;object-fit:contain}
.frame.soldout img{opacity:.45}
.lead .frame{border-radius:0}
.cap{display:flex;gap:${S[3]}px;align-items:baseline;padding:${S[3]}px 0 0;font-size:13px;line-height:17px}
.lead .cap{padding:${S[3]}px ${S.screen}px 0}
.cap .brand{font-weight:600;color:${C.text};overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.cap .price,.cap .sold{color:${C.textMuted};white-space:nowrap}
.empty{padding:${S[6]}px ${S.screen}px 0;color:${C.textMuted};max-width:340px}
@media (min-width:700px){.mast h1{font-size:64px;line-height:68px;letter-spacing:-2.24px}}`;

/**
 * The page for a live Board. `pageUrl` is its canonical URL; `getHref` and
 * `seenHref` are the counted "Get Trove" link and the page-open beacon.
 */
export function renderBoardPage(board, slug) {
  const pageUrl = `${SITE_URL}/b/${slug}`;
  const name = String(board.name || 'A Board');
  const owner = board.owner_name ? String(board.owner_name) : '';
  const pieces = board.pieces || [];
  const cover = safeImageUrl(board.cover_image_url);
  const { lead, rest } = cover ? { lead: null, rest: pieces } : splitLead(pieces, board.lead_product_id);
  const rows = arrangeRows(rest);

  const title = `${name} · Trove`;
  const description = owner
    ? `A Board by ${owner} on Trove: clothing from independent brands.`
    : 'A Board on Trove: clothing from independent brands.';

  const leadHtml = cover
    ? `<div class="leadwrap cover"><img src="${esc(cover)}" alt="Cover photo for ${esc(name)}" loading="eager" fetchpriority="high"></div>`
    : lead ? `<div class="leadwrap">${pieceHtml(lead, slug, { lead: true })}</div>` : '';

  const body = pieces.length === 0
    ? '<p class="empty">Nothing saved here yet.</p>'
    : `${leadHtml}${rows.length ? `<div class="rows">${rows.map(r => rowHtml(r, slug)).join('')}</div>` : ''}`;

  const report = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent('Report a Board')}&body=${encodeURIComponent(`Board link: ${pageUrl}\n\nWhat's wrong with it:\n`)}`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
${head({ title, description, url: pageUrl, image: `${pageUrl}/og.png`, status: 200 })}
<style>${BASE_CSS}${BOARD_CSS}</style>
</head>
<body>
<div class="page">
${bar(`/b/${slug}/get`)}
<main>
<div class="mast">
<h1 class="serif">${esc(name)}</h1>
${owner ? `<p class="owner">${esc(owner)}</p>` : ''}
</div>
${body}
</main>
<footer class="footer">
<p>Made on <a href="/">Trove</a>, for finding clothes from independent brands. Tapping a piece takes you to the brand's own site.</p>
<p><a href="${esc(report)}">Report this Board</a></p>
</footer>
</div>
<script>${SHAPE_SCRIPT}</script>
<img src="/b/${slug}/seen" alt="" width="1" height="1" style="position:absolute;left:-9999px" aria-hidden="true">
</body>
</html>`;
}

// When affiliate links go live (#249), the footer's line about brand sites
// gains the commission disclosure. Skimlinks isn't live, so there is none now.

/** The one page for a stopped, private or unknown link. */
export function renderGonePage() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
${head({ title: 'This Board isn\u2019t shared · Trove', description: 'This link isn\u2019t active.', status: 404 })}
<style>${BASE_CSS}
.gone{padding:${S[6] * 2}px ${S.screen}px 0;max-width:420px}
.gone h1{margin:0 0 ${S[4]}px;font-size:40px;line-height:44px;letter-spacing:-1.4px}
.gone p{margin:0 0 ${S[6]}px;color:${C.textMuted}}</style>
</head>
<body>
<div class="page">
${bar(null)}
<main class="gone">
<h1 class="serif">This Board isn\u2019t shared</h1>
<p>The link may have been turned off, or it isn\u2019t quite right.</p>
<a class="get" href="/">Discover Trove</a>
</main>
</div>
</body>
</html>`;
}
