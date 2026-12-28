// deno test --allow-env --allow-read mobile/src/lib/
//
// Uses the real supabase-js client with a stub fetch, so these prove the
// insert request actually goes out (#215: a supabase-js builder that's never
// awaited or then'd never sends), not just that a function was called.
import { assert, assertEquals } from 'jsr:@std/assert@1';
import { createClient } from 'npm:@supabase/supabase-js@2';
import {
  createBatcher, createDwellTimer, createVisibilityTracker, impressionRow, insertRows,
  FeedSlot, ImpressionRow, MIN_VISIBLE_MS,
} from './impressionCore.ts';

type Sent = { method: string; path: string; body: unknown };

function stubClient(status = 201) {
  const sent: Sent[] = [];
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    sent.push({ method: req.method, path: new URL(req.url).pathname, body: await req.json() });
    return status < 300
      ? new Response(null, { status })
      : new Response(JSON.stringify({ message: 'nope', code: '42501' }), { status, headers: { 'Content-Type': 'application/json' } });
  };
  const client = createClient('http://localhost:54321', 'anon-key', {
    global: { fetch },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return { client, sent };
}

const SLOT: FeedSlot = { feedId: '6f1c2b3a-1234-4abc-9def-0123456789ab', position: 0, section: 'grid' };

Deno.test('insertRows sends one POST with every row', async () => {
  const { client, sent } = stubClient();
  const rows = [impressionRow('a', SLOT), impressionRow('b', { ...SLOT, position: 1 })];
  await insertRows(client, 'impressions', rows);
  assertEquals(sent.length, 1);
  assertEquals(sent[0].method, 'POST');
  assertEquals(sent[0].path, '/rest/v1/impressions');
  assertEquals(sent[0].body, rows);
});

Deno.test('insertRows throws when the insert is refused', async () => {
  const { client } = stubClient(403);
  let threw = false;
  try { await insertRows(client, 'events', [{ type: 'dwell' }]); } catch { threw = true; }
  assert(threw);
});

Deno.test('a flushed batch goes out as a single request', async () => {
  const { client, sent } = stubClient();
  const batcher = createBatcher<ImpressionRow>({ send: rows => insertRows(client, 'impressions', rows) });
  for (let i = 0; i < 25; i++) batcher.add(impressionRow(`p${i}`, { ...SLOT, position: i }));
  assertEquals(sent.length, 0); // nothing until flushed
  await batcher.flush();
  assertEquals(sent.length, 1);
  assertEquals((sent[0].body as unknown[]).length, 25);
  assertEquals(batcher.size(), 0);
});

Deno.test('large queues split into maxBatch-sized inserts', async () => {
  const { client, sent } = stubClient();
  const batcher = createBatcher<ImpressionRow>({ send: rows => insertRows(client, 'impressions', rows), maxBatch: 10 });
  for (let i = 0; i < 23; i++) batcher.add(impressionRow(`p${i}`, SLOT));
  await batcher.flush();
  assertEquals(sent.map(s => (s.body as unknown[]).length), [10, 10, 3]);
});

Deno.test('a failed batch is kept and retried on the next flush', async () => {
  let fail = true;
  const sent: ImpressionRow[][] = [];
  const errors: unknown[] = [];
  const batcher = createBatcher<ImpressionRow>({
    send: async rows => { if (fail) throw new Error('offline'); sent.push(rows); },
    onError: e => errors.push(e),
  });
  batcher.add(impressionRow('a', SLOT));
  await batcher.flush();
  assertEquals(errors.length, 1);
  assertEquals(batcher.size(), 1);
  fail = false;
  await batcher.flush();
  assertEquals(sent.length, 1);
  assertEquals(sent[0][0].product_id, 'a');
  assertEquals(batcher.size(), 0);
});

Deno.test('a card counts once it has been half visible for 0.5s', () => {
  const shown: string[] = [];
  const t = createVisibilityTracker(id => shown.push(id));
  t.setBlockTop('grid-0', 1000);
  t.setCell('a', { blockKey: 'grid-0', top: 0, height: 200, productId: 'a', slot: SLOT });
  t.setCell('b', { blockKey: 'grid-0', top: 600, height: 200, productId: 'b', slot: SLOT });

  t.setViewport(0, 800); // a is below the fold
  assertEquals(t.evaluate(0), null);

  t.setViewport(400, 1100); // a: 100 of 200 visible = half
  assertEquals(t.evaluate(100), 100 + MIN_VISIBLE_MS);
  assertEquals(t.evaluate(400), 100 + MIN_VISIBLE_MS);
  assertEquals(shown, []);
  t.evaluate(100 + MIN_VISIBLE_MS);
  assertEquals(shown, ['a']);

  // Already logged for this feed load: never again.
  t.evaluate(5000);
  assertEquals(shown, ['a']);
});

Deno.test('scrolling a card past quickly does not count', () => {
  const shown: string[] = [];
  const t = createVisibilityTracker(id => shown.push(id));
  t.setBlockTop('g', 0);
  t.setCell('a', { blockKey: 'g', top: 1000, height: 200, productId: 'a', slot: SLOT });
  t.setViewport(900, 1700);
  t.evaluate(0);
  t.setViewport(2000, 2800); // gone after 200ms
  t.evaluate(200);
  t.setViewport(900, 1700); // back: the clock restarts
  t.evaluate(300);
  t.evaluate(700);
  assertEquals(shown, []);
  t.evaluate(800);
  assertEquals(shown, ['a']);
});

Deno.test('a card moves with its block', () => {
  const shown: string[] = [];
  const t = createVisibilityTracker(id => shown.push(id));
  t.setCell('a', { blockKey: 'g', top: 0, height: 100, productId: 'a', slot: SLOT });
  t.setViewport(0, 500);
  assertEquals(t.evaluate(0), null); // block not laid out yet
  t.setBlockTop('g', 900); // an image above loaded taller
  t.evaluate(0);
  t.evaluate(1000);
  assertEquals(shown, []);
  t.setBlockTop('g', 100);
  t.evaluate(1000);
  t.evaluate(1500);
  assertEquals(shown, ['a']);
});

Deno.test('dwell counts foreground time only, one row per stretch', () => {
  let clock = 0;
  const sent: number[] = [];
  const d = createDwellTimer(() => clock, ms => sent.push(ms));
  clock = 4000; d.pause();  // backgrounded after 4s
  clock = 60000; d.resume(); // back a minute later
  clock = 62500; d.pause();  // closed
  d.pause();                 // closing twice sends nothing more
  assertEquals(sent, [4000, 2500]);
});

Deno.test('dwell ignores a page closed almost at once', () => {
  let clock = 0;
  const sent: number[] = [];
  const d = createDwellTimer(() => clock, ms => sent.push(ms));
  clock = 100; d.pause();
  assertEquals(sent, []);
});

// The control for the tests above: the #215 shape, a builder that's built but
// never awaited, sends nothing. So the stub really does only see requests
// that went out.
Deno.test('control: an un-awaited supabase-js builder never sends', async () => {
  const { client, sent } = stubClient();
  client.from('impressions').insert([impressionRow('a', SLOT)]);
  await new Promise(r => setTimeout(r, 20));
  assertEquals(sent.length, 0);
});
