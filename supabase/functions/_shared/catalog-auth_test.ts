// deno test supabase/functions/_shared/
import { assertEquals } from 'jsr:@std/assert@1';
import { ADMIN_EMAIL, AuthDeps, authorize, CRON_SECRET_HEADER, requiredAccess } from './catalog-auth.ts';

const ANON_KEY = 'anon.jwt.key';
const SAM_JWT = 'sam.session.jwt';
const OTHER_JWT = 'someone.else.jwt';
const UNCONFIRMED_JWT = 'unconfirmed.sam.email.jwt';
const SECRET = 'a3f9c2e17b4d8e05a6c1f9b2d7e4a8c3';

const deps: AuthDeps = {
  // The anon key isn't a user token, so Supabase Auth resolves it to nothing.
  getUser: async (jwt) =>
    jwt === SAM_JWT ? { id: 'sam-id', email: ADMIN_EMAIL, email_confirmed_at: '2026-11-01T00:00:00Z' }
    : jwt === UNCONFIRMED_JWT ? { id: 'imposter-id', email: ADMIN_EMAIL, email_confirmed_at: null }
    : jwt === OTHER_JWT ? { id: 'other-id', email: 'someone@example.com', email_confirmed_at: '2026-11-01T00:00:00Z' }
    : null,
  cronSecret: SECRET,
};

function request(jwt: string, secret?: string) {
  const headers: Record<string, string> = { Authorization: `Bearer ${jwt}`, apikey: ANON_KEY };
  if (secret !== undefined) headers[CRON_SECRET_HEADER] = secret;
  return new Request('http://localhost/catalog-intake', { method: 'POST', headers });
}

async function statusFor(body: Record<string, unknown>, req: Request, d = deps) {
  const result = await authorize(req, requiredAccess(body), d);
  return 'status' in result ? result.status : result.caller.kind;
}

// Every body catalog-intake accepts today, plus discover-brands' empty body.
const CRON_BODIES: Record<string, unknown>[] = [
  { domains: ['brand.example'] },
  { action: 'refresh_all', refresh_offset: 0, refresh_limit: 1 },
  { action: 'backfill_embeddings' },
  { action: 'backfill_search_keywords' },
  { action: 'backfill_blurhash', limit: 80 },
  { action: 'backfill_audience' },
  { action: 'backfill_categories' },
  { action: 'coverage_report' },
  { action: 'summary' },
  { action: 'rename', renames: { 'brand.example': 'Brand' } },
  { action: 'embedding_coverage' },
  { action: 'refresh_start' },
  { action: 'refresh_status' },
  {},
];
// pg_cron sends these with the anon key (migrations 053, 054, 061).
const PUBLIC_BODIES: Record<string, unknown>[] = [
  { action: 'refresh_next' },
  { action: 'refresh_next', wait: true },
  { action: 'check_links' },
];
const ADMIN_BODIES: Record<string, unknown>[] = [
  { domains: ['brand.example'], auto_approve: true },
  { action: 'refresh_all', auto_approve: true },
  { action: 'list_pending' },
  { action: 'review_decision', brand_id: 'b1', decision: 'approve' },
];

Deno.test('anon key alone: 401 for every action, including intake and auto_approve', async () => {
  for (const body of [...CRON_BODIES, ...ADMIN_BODIES]) {
    assertEquals(await statusFor(body, request(ANON_KEY)), 401, JSON.stringify(body));
  }
});

Deno.test('missing Authorization header: 401', async () => {
  const req = new Request('http://localhost/catalog-intake', { method: 'POST' });
  assertEquals(await statusFor({ domains: ['brand.example'] }, req), 401);
});

Deno.test('Sam signed in: every action allowed', async () => {
  for (const body of [...CRON_BODIES, ...ADMIN_BODIES]) {
    assertEquals(await statusFor(body, request(SAM_JWT)), 'admin', JSON.stringify(body));
  }
});

Deno.test('another signed-in user: 403', async () => {
  for (const body of [...CRON_BODIES, ...ADMIN_BODIES]) {
    assertEquals(await statusFor(body, request(OTHER_JWT)), 403, JSON.stringify(body));
  }
});

Deno.test('cron secret: allowed for the scheduled actions', async () => {
  for (const body of CRON_BODIES) {
    assertEquals(await statusFor(body, request(ANON_KEY, SECRET)), 'cron', JSON.stringify(body));
  }
});

Deno.test('cron secret: 403 for auto_approve and the review queue', async () => {
  for (const body of ADMIN_BODIES) {
    assertEquals(await statusFor(body, request(ANON_KEY, SECRET)), 403, JSON.stringify(body));
  }
});

Deno.test('wrong, truncated or empty secret: 401', async () => {
  for (const secret of ['wrong', SECRET.slice(0, -1), SECRET + 'x', '']) {
    assertEquals(await statusFor({ action: 'refresh_all' }, request(ANON_KEY, secret)), 401, secret);
  }
});

Deno.test('secret unset on the function: cron path is closed, not open', async () => {
  const noSecret = { ...deps, cronSecret: undefined };
  assertEquals(await statusFor({ action: 'refresh_all' }, request(ANON_KEY, ''), noSecret), 401);
  assertEquals(await statusFor({ action: 'refresh_all' }, request(ANON_KEY, SECRET), noSecret), 401);
  assertEquals(await statusFor({ action: 'refresh_all' }, request(SAM_JWT), noSecret), 'admin');
});

Deno.test('pg_cron actions: open to the anon key', async () => {
  for (const body of PUBLIC_BODIES) {
    assertEquals(await statusFor(body, request(ANON_KEY)), 'public', JSON.stringify(body));
  }
});

Deno.test('auto_approve on a pg_cron action still needs Sam', async () => {
  assertEquals(await statusFor({ action: 'refresh_next', auto_approve: true }, request(ANON_KEY)), 401);
});

Deno.test("Sam's email without a confirmed address: not admin", async () => {
  for (const body of [...CRON_BODIES, ...ADMIN_BODIES]) {
    assertEquals(await statusFor(body, request(UNCONFIRMED_JWT)), 403, JSON.stringify(body));
  }
});

Deno.test('requiredAccess: only auto_approve and the review queue are admin-only', () => {
  for (const body of CRON_BODIES) assertEquals(requiredAccess(body), 'admin_or_cron', JSON.stringify(body));
  for (const body of ADMIN_BODIES) assertEquals(requiredAccess(body), 'admin', JSON.stringify(body));
  assertEquals(requiredAccess({ domains: ['brand.example'], auto_approve: false }), 'admin_or_cron');
  for (const body of PUBLIC_BODIES) assertEquals(requiredAccess(body), 'public', JSON.stringify(body));
});
