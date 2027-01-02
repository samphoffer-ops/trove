// Emails Sam about each new DM report (#192), so reports get handled
// within App Review's 24 hours (guideline 1.2). The database queues the
// work (migration 066); this turns each report into an email.

/** One row from report_alert_claim() (migration 066). */
export interface ReportRow {
  id: string;
  created_at: string;
  reason: string;
  details: string | null;
  reported_user_id: string | null;
  reported_username: string | null;
  reporter_username: string | null;
  share_id: string | null;
  message_id: string | null;
  /** What the message said when reported: { body, product, sent_at }. */
  content: {
    body?: string | null;
    product?: { id?: string; name?: string; brand?: string } | null;
    sent_at?: string | null;
  } | null;
  open_reports_on_user: number;
  attempts: number;
}

export interface Email {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** Same report, same key: the email API drops a repeat send. */
  idempotencyKey: string;
}

export interface AlertDeps {
  claim(limit: number): Promise<ReportRow[]>;
  finish(ids: string[], error: string | null): Promise<void>;
  send(email: Email): Promise<void>;
}

export interface DrainResult { claimed: number; sent: number; failed: number }

export const DEFAULT_TO = 'support@shoptrove.app';
export const DEFAULT_FROM = 'Trove reports <reports@shoptrove.app>';
const SQL_EDITOR = 'https://supabase.com/dashboard/project/xxyserlkigllpmtxzlsa/sql/new';

const REASONS: Record<string, string> = {
  spam: 'Spam',
  harassment: 'Harassment',
  inappropriate: 'Inappropriate',
  other: 'Other',
};

function who(username: string | null, fallback: string): string {
  return username ? `@${username}` : fallback;
}

function reasonLabel(reason: string): string {
  return REASONS[reason] ?? reason;
}

/** What was reported: a message, or the account as a whole. */
function messageLines(r: ReportRow): string[] {
  if (!r.share_id && !r.message_id && !r.content) return ['(The account was reported, not a single message.)'];
  const c = r.content ?? {};
  const lines: string[] = [];
  const body = c.body?.trim();
  lines.push(body ? `"${body}"` : '(no text)');
  if (c.product?.name) {
    lines.push(`Shared piece: ${c.product.name}${c.product.brand ? ` from ${c.product.brand}` : ''}`);
  }
  if (c.sent_at) lines.push(`Sent: ${c.sent_at}`);
  if (!r.content) lines.push('(No snapshot: the message was already gone.)');
  return lines;
}

function actionSql(r: ReportRow): string {
  return [
    `-- Close after acting (see docs/moderation.md for removing the message or account):`,
    `update public.reports set status = 'actioned', action_note = 'removed message', reviewed_at = now() where id = '${r.id}';`,
    `-- Or dismiss:`,
    `update public.reports set status = 'dismissed', action_note = 'not a violation', reviewed_at = now() where id = '${r.id}';`,
  ].join('\n');
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export function buildEmail(r: ReportRow, to = DEFAULT_TO): Email {
  const reported = who(r.reported_username, 'a deleted account');
  const reporter = who(r.reporter_username, 'a deleted account');
  const subject = `Trove report: ${reasonLabel(r.reason)} – ${reported}`;

  const others = Math.max(0, r.open_reports_on_user - 1);
  const rows: [string, string][] = [
    ['Reason', reasonLabel(r.reason)],
    ['Details', r.details?.trim() || '(none)'],
    ['Reported user', `${reported}${r.reported_user_id ? ` (${r.reported_user_id})` : ''}`],
    ['Other open reports on them', String(others)],
    ['Reported by', reporter],
    ['Filed', r.created_at],
    ['Report id', r.id],
  ];
  const message = messageLines(r);
  const sql = actionSql(r);

  const text = [
    `A new report needs handling within 24 hours (App Review guideline 1.2).`,
    '',
    ...rows.map(([k, v]) => `${k}: ${v}`),
    '',
    'Message:',
    ...message.map((l) => `  ${l}`),
    '',
    `Review it in the moderation_queue view, or in the SQL editor: ${SQL_EDITOR}`,
    '',
    sql,
  ].join('\n');

  const e = escapeHtml;
  const html = `<div style="font-family:-apple-system,Helvetica,Arial,sans-serif;color:#0D1035;font-size:15px;line-height:1.45">
<p>A new report needs handling within 24 hours (App Review guideline 1.2).</p>
<table cellpadding="4" style="border-collapse:collapse">
${rows.map(([k, v]) => `<tr><td style="color:#555;vertical-align:top">${e(k)}</td><td><b>${e(v)}</b></td></tr>`).join('\n')}
</table>
<p style="margin-bottom:4px">Message:</p>
<blockquote style="margin:0 0 12px 0;padding:8px 12px;border-left:3px solid #0D1035;background:#FFF8F0">${message.map(e).join('<br>')}</blockquote>
<p>Review it in the <code>moderation_queue</code> view, or in the <a href="${SQL_EDITOR}">SQL editor</a>:</p>
<pre style="white-space:pre-wrap;font-size:12px;background:#f4f4f4;padding:8px">${e(sql)}</pre>
</div>`;

  return { to, subject, text, html, idempotencyKey: `trove-report-${r.id}` };
}

/** Emails every unsent report, one at a time, and reports each result back. */
export async function drainReports(deps: AlertDeps, to = DEFAULT_TO, limit = 20): Promise<DrainResult> {
  const rows = await deps.claim(limit);
  const result: DrainResult = { claimed: rows.length, sent: 0, failed: 0 };
  for (const r of rows) {
    try {
      await deps.send(buildEmail(r, to));
      await deps.finish([r.id], null);
      result.sent++;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error('report alert failed', r.id, msg);
      result.failed++;
      await deps.finish([r.id], msg).catch((err) => console.error('report_alert_finish failed', r.id, err));
    }
  }
  return result;
}

type Fetch = typeof fetch;

/** Sends through Resend (https://resend.com/docs/api-reference/emails/send-email). */
export function resendSender(apiKey: string, from = DEFAULT_FROM, fetchFn: Fetch = fetch) {
  return async (email: Email): Promise<void> => {
    const res = await fetchFn('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': email.idempotencyKey,
      },
      body: JSON.stringify({ from, to: [email.to], subject: email.subject, text: email.text, html: email.html }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Resend ${res.status}: ${body.slice(0, 300)}`);
    }
  };
}
