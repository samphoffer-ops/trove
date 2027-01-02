import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { AlertDeps, DEFAULT_FROM, DEFAULT_TO, drainReports, ReportRow, resendSender } from './handler.ts';

// Report alerts (#192): emails each new DM report so Sam can act on it
// within 24 hours. POST { "action": "drain" }.
//
// The database pokes this through pg_net with the public anon key when a
// report is inserted, and pg_cron pokes it every minute while one is still
// unsent (migration 066). Any caller may poke: it only emails reports that
// are in the table and not yet emailed, so a poke can't send anything new.
// The gateway's JWT check stays on (deploy-functions.yml).
//
// Secrets (supabase secrets set …, docs/moderation.md):
//   RESEND_API_KEY      required
//   REPORT_ALERT_TO     optional, default support@shoptrove.app
//   REPORT_ALERT_FROM   optional, default "Trove reports <reports@shoptrove.app>"

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const apiKey = Deno.env.get('RESEND_API_KEY');
const to = Deno.env.get('REPORT_ALERT_TO') || DEFAULT_TO;
const from = Deno.env.get('REPORT_ALERT_FROM') || DEFAULT_FROM;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  // Without a key, leave the reports unclaimed so no retries are used up:
  // they go out on the first poke after the secret is set.
  if (!apiKey) return json({ error: 'RESEND_API_KEY is not set' }, 503);

  const deps: AlertDeps = {
    async claim(limit) {
      const { data, error } = await admin.rpc('report_alert_claim', { p_limit: limit });
      if (error) throw error;
      return (data ?? []) as ReportRow[];
    },
    async finish(ids, err) {
      const { error } = await admin.rpc('report_alert_finish', { p_ids: ids, p_error: err });
      if (error) throw error;
    },
    send: resendSender(apiKey, from),
  };

  try {
    return json(await drainReports(deps, to));
  } catch (e) {
    console.error('report-alert failed', e);
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
