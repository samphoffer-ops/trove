// deno test --allow-env --allow-read mobile/api/_lib/
import { assert, assertEquals, assertStringIncludes } from 'jsr:@std/assert@1';
import * as app from '../../src/lib/boardLayout.ts';
// @ts-ignore: plain JS module
import * as page from './boardPage.mjs';

const SLUG = 'abcdefghjkmn';

function piece(id: string, extra: Record<string, unknown> = {}) {
  return {
    product_id: id, image: `https://img.test/${id}.jpg`, brand: 'Brand', name: `Item ${id}`,
    price: 120, prices: null, ratio: 1.25, blurhash: '', sold_out: false, ...extra,
  };
}

Deno.test('rows match the app layout for every Board size up to 20', () => {
  for (let n = 0; n <= 20; n++) {
    const items = Array.from({ length: n }, (_, i) => i);
    assertEquals(page.arrangeRows(items), app.arrangeRows(items), `n=${n}`);
  }
});

Deno.test('constants and solo width match the app', () => {
  assertEquals(page.SOLO_FRACTION, app.SOLO_FRACTION);
  assertEquals(page.SOLO_MAX_HEIGHT, app.SOLO_MAX_HEIGHT);
  assertEquals(page.FALLBACK_ASPECT, app.FALLBACK_ASPECT);
  for (const aspect of [0.3, 0.5, 0.8, 1, 1.5, 3]) {
    const sized = app.sizeRow({ kind: 'solo', side: 'left', items: [0] }, 1000, 12, () => aspect);
    assert(Math.abs(sized.pieces[0].width / 1000 - page.soloWidthFraction(aspect)) < 1e-9, `aspect ${aspect}`);
  }
});

Deno.test('lead is the cover piece, else the newest', () => {
  const ps = [piece('a'), piece('b'), piece('c')];
  assertEquals(page.splitLead(ps, 'b').lead.product_id, 'b');
  assertEquals(page.splitLead(ps, 'gone').lead.product_id, 'a');
  assertEquals(page.splitLead(ps, null).rest.map((p: { product_id: string }) => p.product_id), ['b', 'c']);
});

Deno.test('page: names are escaped, pieces go through go with the slug only', () => {
  const html = page.renderBoardPage({
    name: '<script>alert(1)</script>', owner_name: 'Sam & co', cover_image_url: null, lead_product_id: null,
    pieces: [piece('p1'), piece('p2', { sold_out: true }), piece('p3', { image: 'javascript:alert(1)' })],
  }, SLUG);
  assert(!html.includes('<script>alert(1)'));
  assertStringIncludes(html, '&lt;script&gt;');
  assertStringIncludes(html, 'Sam &amp; co');
  assertStringIncludes(html, `/functions/v1/go?p=p1&amp;b=${SLUG}`);
  assert(!html.includes('go?p=p2'), 'a sold-out piece has no shop link');
  assertStringIncludes(html, 'Sold out');
  assert(!html.includes('javascript:alert'), 'only http(s) images');
  assert(!/[?&]u=/.test(html), 'no user id in any link');
  assertStringIncludes(html, '<meta name="robots" content="noindex,nofollow">');
  assertStringIncludes(html, `<meta property="og:image" content="https://shoptrove.app/b/${SLUG}/og.png">`);
  assertStringIncludes(html, `href="/b/${SLUG}/get"`);
  assertStringIncludes(html, 'Report this Board');
  assert(!/commission|affiliate/i.test(html), 'no commission copy until affiliate links are live');
});

Deno.test('page: product photos are never cropped', () => {
  const html = page.renderBoardPage({
    name: 'B', owner_name: null, cover_image_url: null, lead_product_id: null,
    pieces: [piece('a'), piece('b'), piece('c'), piece('d')],
  }, SLUG);
  assertStringIncludes(html, 'object-fit:contain');
  assert(!html.includes('object-fit:cover'));
});

Deno.test('gone page is the same for every dead link and says nothing about the Board', () => {
  const html = page.renderGonePage();
  assertEquals(html, page.renderGonePage());
  assert(!html.includes('og:image'));
  assertStringIncludes(html, 'noindex');
});

Deno.test('fetchSharedBoard: malformed slugs never reach the database', async () => {
  let called = false;
  const fake = () => { called = true; return Promise.resolve(new Response('null')); };
  assertEquals(await page.fetchSharedBoard('../etc', fake), null);
  assertEquals(await page.fetchSharedBoard('ABCDEFGHJKMN', fake), null);
  assertEquals(called, false);
  assertEquals(await page.fetchSharedBoard(SLUG, fake), null);
  assertEquals(called, true);
});
