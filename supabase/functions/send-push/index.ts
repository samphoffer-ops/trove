import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { sendPush, supabasePushDeps, validatePushRequest } from '../_shared/push.ts';

// Sends a push notification to one or more users (#102).
//
//   POST /functions/v1/send-push
//   Authorization: Bearer <service role key>
//   { "userIds": ["…"], "type": "messages" | "followers" | "price_drops",
//     "title": "…", "body": "…", "url": "/inbox/<userId>", "data": {…} }
//
// → { "sent": 2, "failed": 0, "removedTokens": 0 }
//
// Server-only: the caller must present the service role key, so the app
// can't notify arbitrary people. Users who switched the type off in
// Settings → Notifications are skipped (push_recipients, migration 052).
// Optional secret EXPO_ACCESS_TOKEN, if Expo's enhanced push security is
// turned on for the project.

const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const admin = createClient(Deno.env.get('SUPABASE_URL')!, SERVICE_KEY);
const deps = supabasePushDeps(admin, Deno.env.get('EXPO_ACCESS_TOKEN') ?? undefined);

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  const bearer = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
  if (!bearer || bearer !== SERVICE_KEY) return json({ error: 'Service role only' }, 403);

  const parsed = validatePushRequest(await req.json().catch(() => null));
  if (typeof parsed === 'string') return json({ error: parsed }, 400);

  try {
    return json(await sendPush(deps, parsed));
  } catch (e) {
    console.error('send-push failed', e);
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
