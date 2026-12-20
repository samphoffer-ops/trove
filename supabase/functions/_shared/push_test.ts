// deno test supabase/functions/_shared/
import { assertEquals } from 'jsr:@std/assert@1';
import { ExpoMessage, ExpoTicket, PushDeps, sendPush, validatePushRequest } from './push.ts';

function fakeDeps(tokens: string[], ticketFor: (to: string) => ExpoTicket) {
  const posted: ExpoMessage[][] = [];
  const removed: string[] = [];
  const deps: PushDeps = {
    recipients: async () => tokens.map((token, i) => ({ user_id: `u${i}`, token })),
    removeTokens: async (t) => { removed.push(...t); },
    post: async (batch) => { posted.push(batch); return batch.map(m => ticketFor(m.to)); },
  };
  return { deps, posted, removed };
}

const REQ = { userIds: ['u0'], type: 'messages' as const, title: 'Ada', body: 'sent you a piece', url: '/inbox/u9' };

Deno.test('validate: accepts a good request and dedupes users', () => {
  const r = validatePushRequest({ ...REQ, userIds: ['a', 'a', 'b'] });
  assertEquals(typeof r === 'object' && r.userIds, ['a', 'b']);
});

Deno.test('validate: rejects bad input', () => {
  assertEquals(typeof validatePushRequest(null), 'string');
  assertEquals(typeof validatePushRequest({ ...REQ, userIds: [] }), 'string');
  assertEquals(typeof validatePushRequest({ ...REQ, type: 'marketing' }), 'string');
  assertEquals(typeof validatePushRequest({ ...REQ, title: ' ' }), 'string');
  assertEquals(typeof validatePushRequest({ ...REQ, url: 'https://evil.example' }), 'string');
  assertEquals(typeof validatePushRequest({ ...REQ, data: [1] }), 'string');
});

Deno.test('send: one message per device, with type and url in data', async () => {
  const { deps, posted } = fakeDeps(['ExponentPushToken[a]', 'ExponentPushToken[b]'], () => ({ status: 'ok', id: 'x' }));
  const result = await sendPush(deps, REQ);
  assertEquals(result, { sent: 2, failed: 0, removedTokens: 0 });
  assertEquals(posted[0][0].data, { type: 'messages', url: '/inbox/u9' });
  assertEquals(posted[0][0].threadId, 'messages');
});

Deno.test('send: batches of 100', async () => {
  const tokens = Array.from({ length: 250 }, (_, i) => `ExponentPushToken[${i}]`);
  const { deps, posted } = fakeDeps(tokens, () => ({ status: 'ok', id: 'x' }));
  const result = await sendPush(deps, REQ);
  assertEquals(posted.map(b => b.length), [100, 100, 50]);
  assertEquals(result.sent, 250);
});

Deno.test('send: removes tokens Expo says are gone', async () => {
  const { deps, removed } = fakeDeps(['ExponentPushToken[live]', 'ExponentPushToken[dead]'], (to) =>
    to.includes('dead')
      ? { status: 'error', message: 'gone', details: { error: 'DeviceNotRegistered' } }
      : { status: 'ok', id: 'x' });
  const result = await sendPush(deps, REQ);
  assertEquals(result, { sent: 1, failed: 1, removedTokens: 1 });
  assertEquals(removed, ['ExponentPushToken[dead]']);
});

Deno.test('send: a failed batch counts as failed and keeps going', async () => {
  const tokens = Array.from({ length: 150 }, (_, i) => `ExponentPushToken[${i}]`);
  let calls = 0;
  const { deps } = fakeDeps(tokens, () => ({ status: 'ok', id: 'x' }));
  const post = deps.post;
  deps.post = async (b) => { if (calls++ === 0) throw new Error('503'); return post(b); };
  const result = await sendPush(deps, REQ);
  assertEquals(result, { sent: 50, failed: 100, removedTokens: 0 });
});

Deno.test('send: nobody opted in sends nothing', async () => {
  const { deps, posted } = fakeDeps([], () => ({ status: 'ok', id: 'x' }));
  assertEquals(await sendPush(deps, REQ), { sent: 0, failed: 0, removedTokens: 0 });
  assertEquals(posted.length, 0);
});
