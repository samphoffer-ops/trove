// deno test supabase/functions/report-alert/
import { assert, assertEquals, assertRejects, assertStringIncludes } from 'jsr:@std/assert@1';
import { AlertDeps, buildEmail, drainReports, Email, escapeHtml, ReportRow, resendSender } from './handler.ts';

const MSG: ReportRow = {
  id: '11111111-2222-3333-4444-555555555555',
  created_at: '2027-01-02T10:00:00Z',
  reason: 'harassment',
  details: 'keeps messaging me',
  reported_user_id: 'u-bad',
  reported_username: 'badguy',
  reporter_username: 'ada',
  share_id: 's1',
  message_id: null,
  content: { body: 'you <b>again</b>', product: { name: 'Chore Coat', brand: 'Buck Mason' }, sent_at: '2027-01-02T09:59:00Z' },
  open_reports_on_user: 3,
  attempts: 1,
};

Deno.test('email: subject names the reason and the reported user', () => {
  assertEquals(buildEmail(MSG).subject, 'Trove report: Harassment – @badguy');
});

Deno.test('email: has reason, reported username, message snapshot and report id', () => {
  const e = buildEmail(MSG);
  for (const part of ['Harassment', '@badguy', 'keeps messaging me', '"you <b>again</b>"', 'Chore Coat from Buck Mason', MSG.id, '@ada']) {
    assertStringIncludes(e.text, part);
  }
  assertStringIncludes(e.text, 'Other open reports on them: 2');
  assertStringIncludes(e.text, `where id = '${MSG.id}'`);
  assertStringIncludes(e.html, MSG.id);
  assertEquals(e.to, 'support@shoptrove.app');
  assertEquals(e.idempotencyKey, `trove-report-${MSG.id}`);
});

Deno.test('email: user-written text is escaped in the HTML', () => {
  const e = buildEmail({ ...MSG, details: '<script>x</script>' });
  assert(!e.html.includes('<script>'));
  assert(!e.html.includes('<b>again</b>'));
  assertStringIncludes(e.html, '&lt;b&gt;again&lt;/b&gt;');
  assertEquals(escapeHtml(`&"'`), '&amp;&quot;&#39;');
});

Deno.test('email: a whole-account report and deleted accounts read sensibly', () => {
  const e = buildEmail({
    ...MSG, share_id: null, content: null, details: null,
    reported_username: null, reporter_username: null, reason: 'spam', open_reports_on_user: 1,
  });
  assertEquals(e.subject, 'Trove report: Spam – a deleted account');
  assertStringIncludes(e.text, 'The account was reported, not a single message.');
  assertStringIncludes(e.text, 'Details: (none)');
  assertStringIncludes(e.text, 'Other open reports on them: 0');
});

Deno.test('email: the recipient can be changed', () => {
  assertEquals(buildEmail(MSG, 'sam@example.com').to, 'sam@example.com');
});

function fakeDeps(rows: ReportRow[], failIds: string[] = []) {
  const sent: Email[] = [];
  const finished: [string[], string | null][] = [];
  const deps: AlertDeps = {
    claim: async () => rows,
    finish: async (ids, err) => { finished.push([ids, err]); },
    send: async (e) => {
      if (failIds.some((id) => e.idempotencyKey.endsWith(id))) throw new Error('boom');
      sent.push(e);
    },
  };
  return { deps, sent, finished };
}

Deno.test('drain: one email per report, each marked sent', async () => {
  const two = { ...MSG, id: 'r2' };
  const { deps, sent, finished } = fakeDeps([MSG, two]);
  assertEquals(await drainReports(deps), { claimed: 2, sent: 2, failed: 0 });
  assertEquals(sent.length, 2);
  assertEquals(finished, [[[MSG.id], null], [['r2'], null]]);
});

Deno.test('drain: a failed send is reported back for retry and the rest still go', async () => {
  const two = { ...MSG, id: 'r2' };
  const { deps, sent, finished } = fakeDeps([MSG, two], [MSG.id]);
  assertEquals(await drainReports(deps), { claimed: 2, sent: 1, failed: 1 });
  assertEquals(sent.map((e) => e.idempotencyKey), ['trove-report-r2']);
  assertEquals(finished, [[[MSG.id], 'boom'], [['r2'], null]]);
});

Deno.test('drain: nothing waiting sends nothing', async () => {
  const { deps, sent } = fakeDeps([]);
  assertEquals(await drainReports(deps), { claimed: 0, sent: 0, failed: 0 });
  assertEquals(sent.length, 0);
});

Deno.test('resend: posts with the key, sender and idempotency key', async () => {
  let url = '';
  let init: RequestInit | undefined;
  const fakeFetch = (async (u: string, i?: RequestInit) => {
    url = u; init = i;
    return new Response('{"id":"x"}', { status: 200 });
  }) as typeof fetch;
  await resendSender('test-key', 'Trove <a@b.c>', fakeFetch)(buildEmail(MSG));
  assertEquals(url, 'https://api.resend.com/emails');
  const h = init!.headers as Record<string, string>;
  assertEquals(h['Authorization'], 'Bearer test-key');
  assertEquals(h['Idempotency-Key'], `trove-report-${MSG.id}`);
  const body = JSON.parse(init!.body as string);
  assertEquals(body.from, 'Trove <a@b.c>');
  assertEquals(body.to, ['support@shoptrove.app']);
  assertEquals(body.subject, 'Trove report: Harassment – @badguy');
});

Deno.test('resend: an error response throws with the status', async () => {
  const fakeFetch = (async () => new Response('domain not verified', { status: 403 })) as typeof fetch;
  await assertRejects(() => resendSender('k', 'f', fakeFetch)(buildEmail(MSG)), Error, 'Resend 403: domain not verified');
});
