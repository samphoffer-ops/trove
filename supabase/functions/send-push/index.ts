import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import {
  drainOutbox, sendPush, supabaseOutboxDeps, supabasePushDeps, validatePushRequest,
} from '../_shared/push.ts';

// Push notifications (#102, #103). Two actions:
//
// 1. Drain the outbox (#103): POST { "action": "drain" }
//    Sends what database triggers queued in push_outbox (new DMs, new
//    followers; migration 058). Any valid project key may ask, the anon key
//    included: the database pokes this through pg_net with the public anon
//    key, and draining only sends what the database itself queued.
//
// 2. Send directly (#102), service role key only:
//    POST { "userIds": ["…"], "type": "messages" | "followers" | "price_drops",
//           "title": "…", "body": "…", "url": "/inbox/<userId>", "data": {…} }
//    → { "sent": 2, "failed": 0, "removedTokens": 0 }
//
// Users who switched a type off in Settings → Notifications are skipped
// (push_recipients, migration 052). Optional secret EXPO_ACCESS_TOKEN, if
// Expo's enhanced push security is turned on for the project.
//
// The gateway's JWT check stays on (see deploy-functions.yml), so every
// caller holds a key for this project.

const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const admin = createClient(Deno.env.get('SUPABASE_URL')!, SERVICE_KEY);
const push = supabasePushDeps(admin, Deno.env.get('EXPO_ACCESS_TOKEN') ?? undefined);
const outbox = supabaseOutboxDeps(admin);

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  const input = await req.json().catch(() => null);

  try {
    if (input?.action === 'drain') {
      return json(await drainOutbox(outbox, push));
    }

    const bearer = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
    if (!bearer || bearer !== SERVICE_KEY) return json({ error: 'Service role only' }, 403);

    const parsed = validatePushRequest(input);
    if (typeof parsed === 'string') return json({ error: parsed }, 400);
    return json(await sendPush(push, parsed));
  } catch (e) {
    console.error('send-push failed', e);
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
