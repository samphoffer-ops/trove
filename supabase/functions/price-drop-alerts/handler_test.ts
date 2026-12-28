// deno test supabase/functions/price-drop-alerts/
import { assertEquals } from 'jsr:@std/assert@1';
import type { ExpoMessage, PushDeps } from '../_shared/push.ts';
import { buildAlert, DropLine, sendAlerts } from './handler.ts';

const ONE: DropLine = { user_id: 'u1', products: 1, product_id: 'coat', product_name: 'Chore Coat', brand: 'Buck Mason', percent_off: 30 };

Deno.test('one piece: names it and opens it', () => {
  const a = buildAlert(ONE);
  assertEquals(a.title, 'Price drop');
  assertEquals(a.body, 'Chore Coat from Buck Mason is 30% off now.');
  assertEquals(a.url, '/product/coat');
  assertEquals(a.type, 'price_drops');
});

Deno.test('several pieces: one push, opens boards', () => {
  assertEquals(buildAlert({ ...ONE, products: 2 }).body, 'Chore Coat is 30% off, and 1 more piece you saved dropped too.');
  const a = buildAlert({ ...ONE, products: 4 });
  assertEquals(a.body, 'Chore Coat is 30% off, and 3 more pieces you saved dropped too.');
  assertEquals(a.url, '/boards');
});

Deno.test('send: one push per person, through the price_drops switch', async () => {
  const types: string[] = [];
  const posted: ExpoMessage[][] = [];
  const push: PushDeps = {
    recipients: async (ids, type) => { types.push(type); return ids.map(id => ({ user_id: id, token: `ExponentPushToken[${id}]` })); },
    removeTokens: async () => {},
    post: async (b) => { posted.push(b); return b.map(() => ({ status: 'ok' as const, id: 'x' })); },
  };
  const r = await sendAlerts([ONE, { ...ONE, user_id: 'u2' }], push);
  assertEquals(r, { people: 2, sent: 2, failed: 0 });
  assertEquals(types, ['price_drops', 'price_drops']);
  assertEquals(posted.length, 2);
});
