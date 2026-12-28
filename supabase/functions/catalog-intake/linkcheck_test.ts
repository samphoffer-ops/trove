// deno test supabase/functions/catalog-intake/linkcheck_test.ts
import { assertEquals } from 'jsr:@std/assert@1';
import { checkImage, checkPage, checkProduct, checkProducts, HEADERS } from './linkcheck.ts';

type Route = { status: number; finalUrl?: string; type?: string; headStatus?: number; throws?: string };

function stub(routes: Record<string, Route>) {
  const calls: string[] = [];
  const fetchFn = (url: string, init: RequestInit) => {
    calls.push(`${init.method} ${url}`);
    const r = routes[url];
    if (!r) return Promise.reject(new TypeError('no route'));
    if (r.throws) {
      const e = new Error(r.throws); e.name = r.throws;
      return Promise.reject(e);
    }
    const status = init.method === 'HEAD' && r.headStatus ? r.headStatus : r.status;
    const res = new Response(status === 204 || status === 304 ? null : 'x', { status, headers: { 'content-type': r.type ?? 'text/html' } });
    Object.defineProperty(res, 'url', { value: r.finalUrl ?? url });
    return Promise.resolve(res);
  };
  return { fetchFn, calls };
}

const P = 'https://shop.test/products/tee';
const I = 'https://cdn.test/tee.jpg';

Deno.test('a working page is ok', async () => {
  const { fetchFn } = stub({ [P]: { status: 200 } });
  assertEquals((await checkPage(fetchFn, P)).verdict, 'ok');
});

Deno.test('404 and 410 pages are dead', async () => {
  for (const status of [404, 410]) {
    const { fetchFn } = stub({ [P]: { status } });
    assertEquals(await checkPage(fetchFn, P), { verdict: 'dead', status, reason: `page ${status}` });
  }
});

Deno.test('a product page that redirects home is dead', async () => {
  const { fetchFn } = stub({ [P]: { status: 200, finalUrl: 'https://shop.test/' } });
  assertEquals((await checkPage(fetchFn, P)).verdict, 'dead');
});

Deno.test('a redirect to another product page is fine', async () => {
  const { fetchFn } = stub({ [P]: { status: 200, finalUrl: 'https://shop.test/products/tee-2' } });
  assertEquals((await checkPage(fetchFn, P)).verdict, 'ok');
});

Deno.test('bot protection, server errors and timeouts are unknown', async () => {
  for (const r of [{ status: 403 }, { status: 429 }, { status: 503 }, { status: 0, throws: 'TimeoutError' }]) {
    const { fetchFn } = stub({ [P]: r });
    assertEquals((await checkPage(fetchFn, P)).verdict, 'unknown');
  }
});

Deno.test('HEAD refused, GET works: ok, and GET was used', async () => {
  const { fetchFn, calls } = stub({ [P]: { status: 200, headStatus: 405 } });
  assertEquals((await checkPage(fetchFn, P)).verdict, 'ok');
  assertEquals(calls, [`HEAD ${P}`, `GET ${P}`]);
});

Deno.test('an image that serves a web page is dead; a real image is ok', async () => {
  let { fetchFn } = stub({ [I]: { status: 200, type: 'text/html; charset=utf-8' } });
  assertEquals((await checkImage(fetchFn, I)).verdict, 'dead');
  ({ fetchFn } = stub({ [I]: { status: 200, type: 'image/jpeg' } }));
  assertEquals((await checkImage(fetchFn, I)).verdict, 'ok');
});

Deno.test('a product is dead if either link is dead, unknown before ok', async () => {
  let { fetchFn } = stub({ [P]: { status: 200 }, [I]: { status: 404, type: 'image/jpeg' } });
  const dead = await checkProduct(fetchFn, { id: 'a', url: P, image: I });
  assertEquals([dead.verdict, dead.reason, dead.page_status, dead.image_status], ['dead', 'image 404', 200, 404]);
  ({ fetchFn } = stub({ [P]: { status: 503 }, [I]: { status: 200, type: 'image/jpeg' } }));
  assertEquals((await checkProduct(fetchFn, { id: 'a', url: P, image: I })).verdict, 'unknown');
  ({ fetchFn } = stub({ [P]: { status: 200 }, [I]: { status: 200, type: 'image/png' } }));
  assertEquals((await checkProduct(fetchFn, { id: 'a', url: P, image: I })).verdict, 'ok');
});

Deno.test('checkProducts checks every product', async () => {
  const routes: Record<string, Route> = {};
  const products = Array.from({ length: 20 }, (_, i) => {
    routes[`${P}${i}`] = { status: i % 5 === 0 ? 404 : 200 };
    routes[`${I}${i}`] = { status: 200, type: 'image/jpeg' };
    return { id: `p${i}`, url: `${P}${i}`, image: `${I}${i}` };
  });
  const { fetchFn } = stub(routes);
  const out = await checkProducts(fetchFn, products, 4);
  assertEquals(out.length, 20);
  assertEquals(out.filter(r => r.verdict === 'dead').map(r => r.id).sort(), ['p0', 'p10', 'p15', 'p5']);
});

Deno.test('protocol-relative image URLs are fetched over https', async () => {
  const { fetchFn, calls } = stub({ 'https://cdn.test/a.jpg': { status: 200, type: 'image/jpeg' } });
  assertEquals((await checkImage(fetchFn, '//cdn.test/a.jpg')).verdict, 'ok');
  assertEquals(calls, ['HEAD https://cdn.test/a.jpg']);
});

Deno.test('asks with a real Accept-Language, not the "*" Deno sends by default', async () => {
  const seen: HeadersInit[] = [];
  const fetchFn = (_url: string, init: RequestInit) => {
    seen.push(init.headers!);
    return Promise.resolve(new Response('x', { status: 200 }));
  };
  await checkPage(fetchFn, P);
  assertEquals(new Headers(seen[0]).get('accept-language'), 'en-US,en;q=0.9');
  assertEquals(HEADERS['Accept-Language'].includes('*'), false);
});
