// deno test supabase/functions/delete-account/
// Uses a freshly generated P-256 key, never a real Apple key.
import { assertEquals, assertRejects } from 'jsr:@std/assert@1';
import {
  AppleConfig,
  AppleConfigMissing,
  appleClientSecret,
  appleConfigFromEnv,
  DEFAULT_APPLE_CLIENT_ID,
  revokeAppleToken,
} from './apple.ts';

async function testKey() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const der = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
  let bin = '';
  for (const b of der) bin += String.fromCharCode(b);
  const b64 = btoa(bin).match(/.{1,64}/g)!.join('\n');
  const p8 = `-----BEGIN PRIVATE KEY-----\n${b64}\n-----END PRIVATE KEY-----\n`;
  return { p8, publicKey: pair.publicKey };
}

function fromB64url(s: string): Uint8Array<ArrayBuffer> {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

const NOW = Date.UTC(2027, 0, 8, 12, 0, 0);

async function config(): Promise<{ cfg: AppleConfig; publicKey: CryptoKey }> {
  const { p8, publicKey } = await testKey();
  return { cfg: { clientId: 'app.shoptrove', teamId: 'TEAM123456', keyId: 'KEY1234567', privateKey: p8 }, publicKey };
}

Deno.test('client secret is an ES256 JWT Apple accepts, and verifies with the public key', async () => {
  const { cfg, publicKey } = await config();
  const jwt = await appleClientSecret(cfg, NOW);
  const [h, p, sig] = jwt.split('.');
  assertEquals(JSON.parse(new TextDecoder().decode(fromB64url(h))), { alg: 'ES256', kid: 'KEY1234567' });
  const iat = NOW / 1000;
  assertEquals(JSON.parse(new TextDecoder().decode(fromB64url(p))), {
    iss: 'TEAM123456', iat, exp: iat + 300, aud: 'https://appleid.apple.com', sub: 'app.shoptrove',
  });
  const ok = await crypto.subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' }, publicKey, fromB64url(sig), new TextEncoder().encode(`${h}.${p}`),
  );
  assertEquals(ok, true);
});

Deno.test('a key pasted with literal \\n (one line) still works', async () => {
  const { cfg } = await config();
  const oneLine = { ...cfg, privateKey: cfg.privateKey.replace(/\n/g, '\\n') };
  assertEquals((await appleClientSecret(oneLine, NOW)).split('.').length, 3);
});

Deno.test('a broken key fails with a message that holds no key material', async () => {
  const { cfg } = await config();
  const err = await assertRejects(() => appleClientSecret({ ...cfg, privateKey: 'not a key' }, NOW));
  assertEquals((err as Error).message, 'APPLE_PRIVATE_KEY is not a valid .p8 key');
});

Deno.test('config: names every missing secret; client id defaults to the bundle id', () => {
  const err = (() => {
    try {
      appleConfigFromEnv(() => undefined);
    } catch (e) {
      return e;
    }
  })();
  assertEquals(err instanceof AppleConfigMissing, true);
  assertEquals((err as Error).message, 'Apple secrets not set: APPLE_TEAM_ID, APPLE_KEY_ID, APPLE_PRIVATE_KEY');

  const env: Record<string, string> = { APPLE_TEAM_ID: 'T', APPLE_KEY_ID: 'K', APPLE_PRIVATE_KEY: 'P' };
  assertEquals(appleConfigFromEnv((n) => env[n]).clientId, DEFAULT_APPLE_CLIENT_ID);
  assertEquals(appleConfigFromEnv((n) => ({ ...env, APPLE_CLIENT_ID: 'x.y' })[n]).clientId, 'x.y');
});

type Call = { url: string; form: Record<string, string> };
function fakeApple(responses: Response[]) {
  const calls: Call[] = [];
  const fetch = async (url: string, init?: RequestInit) => {
    calls.push({ url, form: Object.fromEntries(new URLSearchParams(String(init?.body))) });
    return responses.shift()!;
  };
  return { fetch, calls };
}
const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

Deno.test('exchanges the code, then revokes the refresh token', async () => {
  const { cfg } = await config();
  const apple = fakeApple([ok({ access_token: 'at', refresh_token: 'rt' }), new Response('', { status: 200 })]);
  await revokeAppleToken('code-abc', cfg, { fetch: apple.fetch, now: () => NOW });

  assertEquals(apple.calls.map((c) => c.url), ['https://appleid.apple.com/auth/token', 'https://appleid.apple.com/auth/revoke']);
  const [token, revoke] = apple.calls;
  assertEquals(token.form.grant_type, 'authorization_code');
  assertEquals(token.form.code, 'code-abc');
  assertEquals(token.form.client_id, 'app.shoptrove');
  assertEquals(token.form.client_secret.split('.').length, 3);
  assertEquals(revoke.form.token, 'rt');
  assertEquals(revoke.form.token_type_hint, 'refresh_token');
  assertEquals(revoke.form.client_id, 'app.shoptrove');
});

Deno.test('no refresh token in the exchange: revokes the access token', async () => {
  const { cfg } = await config();
  const apple = fakeApple([ok({ access_token: 'at' }), new Response('', { status: 200 })]);
  await revokeAppleToken('code-abc', cfg, { fetch: apple.fetch, now: () => NOW });
  assertEquals(apple.calls[1].form.token, 'at');
  assertEquals(apple.calls[1].form.token_type_hint, 'access_token');
});

Deno.test('an expired or used code fails before any revoke', async () => {
  const { cfg } = await config();
  const apple = fakeApple([new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 })]);
  const err = await assertRejects(() => revokeAppleToken('old', cfg, { fetch: apple.fetch, now: () => NOW }));
  assertEquals((err as Error).message, 'Apple token exchange failed (400 invalid_grant)');
  assertEquals(apple.calls.length, 1);
});

Deno.test('revoke rejected by Apple throws', async () => {
  const { cfg } = await config();
  const apple = fakeApple([
    ok({ refresh_token: 'rt' }),
    new Response(JSON.stringify({ error: 'invalid_client' }), { status: 400 }),
  ]);
  const err = await assertRejects(() => revokeAppleToken('c', cfg, { fetch: apple.fetch, now: () => NOW }));
  assertEquals((err as Error).message, 'Apple revoke failed (400 invalid_client)');
});
