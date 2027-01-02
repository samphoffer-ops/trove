// shoptrove.app/b/<slug> (#230), a Vercel Function. vercel.json rewrites
//   /b/<slug>       → /api/board?slug=<slug>           the page
//   /b/<slug>/get   → /api/board?slug=<slug>&a=get     "Get Trove", counted
//   /b/<slug>/seen  → /api/board?slug=<slug>&a=seen    page-open beacon
// The preview image is api/board-og.mjs.
//
// Page opens are counted by the beacon, an <img> at the end of the page,
// not by serving the HTML: link-preview crawlers (iMessage, WhatsApp,
// Instagram) fetch the HTML but not its images, and the HTML can be cached.
import {
  GET_APP_URL, SLUG, fetchSharedBoard, logLinkEvent, renderBoardPage, renderGonePage,
} from './_lib/boardPage.mjs';

// Short, so "Stop sharing" takes effect within about a minute everywhere.
const PAGE_CACHE = 'public, max-age=0, s-maxage=30';

function html(status, body, method) {
  return new Response(method === 'HEAD' ? null : body, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': PAGE_CACHE,
      'X-Robots-Tag': 'noindex, nofollow',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

async function quietly(work) {
  try { await work; } catch (e) { console.error('[board] event not logged:', e); }
}

export async function GET(request) {
  const params = new URL(request.url).searchParams;
  const slug = (params.get('slug') ?? '').trim();
  const action = params.get('a');

  if (action === 'get') {
    if (SLUG.test(slug) && request.method === 'GET') await quietly(logLinkEvent(slug, 'board_link_get_app'));
    return new Response(null, { status: 302, headers: { Location: GET_APP_URL, 'Cache-Control': 'no-store' } });
  }
  if (action === 'seen') {
    if (SLUG.test(slug) && request.method === 'GET') await quietly(logLinkEvent(slug, 'board_link_open'));
    return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
  }

  let board = null;
  try {
    board = await fetchSharedBoard(slug);
  } catch (e) {
    console.error('[board] read failed:', e);
    return new Response('Something went wrong. Try again in a moment.', {
      status: 502, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }
  return board
    ? html(200, renderBoardPage(board, slug), request.method)
    : html(404, renderGonePage(), request.method);
}

export const HEAD = GET;
