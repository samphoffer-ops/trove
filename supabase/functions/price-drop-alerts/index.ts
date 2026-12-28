import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { supabasePushDeps } from '../_shared/push.ts';
import { DropLine, sendAlerts } from './handler.ts';

// Price-drop alerts on saved products (#104). pg_cron calls this once a day
// (migration 059) with the public anon key. It asks the database who to
// tell (price_drop_notifications, which marks them told, so a second call
// sends nothing new) and sends each person one push, type 'price_drops',
// which respects their Settings switch.

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const push = supabasePushDeps(admin, Deno.env.get('EXPO_ACCESS_TOKEN') ?? undefined);

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  try {
    const { data, error } = await admin.rpc('price_drop_notifications');
    if (error) throw error;
    return json(await sendAlerts((data ?? []) as DropLine[], push));
  } catch (e) {
    console.error('price-drop-alerts failed', e);
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
