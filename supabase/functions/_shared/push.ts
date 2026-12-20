// Sending push notifications through the Expo push service (#102).
//
// Two ways in:
//   * From another Edge Function (price drops in the catalog refresh, #104):
//     import { sendPush } from '../_shared/push.ts' and call it with a
//     service-role client.
//   * From anywhere else (a database webhook on new messages or follows,
//     #103, or a script): POST to the send-push function with the service
//     role key. See send-push/index.ts.
//
// Who gets what is decided in the database: push_recipients() (migration
// 052) returns the devices of the given users who have that type switched
// on in Settings → Notifications.

export type PushType = 'messages' | 'followers' | 'price_drops';
export const PUSH_TYPES: PushType[] = ['messages', 'followers', 'price_drops'];

export interface PushRequest {
  userIds: string[];
  type: PushType;
  title: string;
  body: string;
  /**
   * Opened when the notification is tapped: an in-app path such as
   * '/inbox/<userId>' or '/product/<id>'. The app ignores anything that
   * isn't a path.
   */
  url?: string;
  /** Extra data passed through to the app. */
  data?: Record<string, unknown>;
}

export interface PushResult {
  sent: number;
  failed: number;
  removedTokens: number;
}

interface Recipient { user_id: string; token: string }

export interface ExpoMessage {
  to: string;
  title: string;
  body: string;
  sound: 'default';
  data: Record<string, unknown>;
  // iOS 15+ grouping in Notification Center, one thread per type.
  threadId?: string;
}

export type ExpoTicket =
  | { status: 'ok'; id: string }
  | { status: 'error'; message: string; details?: { error?: string } };

export interface PushDeps {
  recipients(userIds: string[], type: PushType): Promise<Recipient[]>;
  removeTokens(tokens: string[]): Promise<void>;
  /** Posts one batch (at most 100) to Expo and returns its tickets, in order. */
  post(messages: ExpoMessage[]): Promise<ExpoTicket[]>;
}

export const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
const BATCH = 100; // Expo's limit per request

export function validatePushRequest(input: unknown): PushRequest | string {
  if (!input || typeof input !== 'object') return 'Body must be a JSON object';
  const r = input as Record<string, unknown>;
  if (!Array.isArray(r.userIds) || r.userIds.length === 0 || !r.userIds.every(id => typeof id === 'string')) {
    return 'userIds must be a non-empty array of user ids';
  }
  if (typeof r.type !== 'string' || !PUSH_TYPES.includes(r.type as PushType)) {
    return `type must be one of ${PUSH_TYPES.join(', ')}`;
  }
  if (typeof r.title !== 'string' || !r.title.trim()) return 'title is required';
  if (typeof r.body !== 'string' || !r.body.trim()) return 'body is required';
  if (r.url !== undefined && (typeof r.url !== 'string' || !r.url.startsWith('/'))) {
    return 'url must be an in-app path starting with /';
  }
  if (r.data !== undefined && (typeof r.data !== 'object' || r.data === null || Array.isArray(r.data))) {
    return 'data must be an object';
  }
  return {
    userIds: [...new Set(r.userIds as string[])],
    type: r.type as PushType,
    title: r.title,
    body: r.body,
    url: r.url as string | undefined,
    data: r.data as Record<string, unknown> | undefined,
  };
}

export function buildMessages(req: PushRequest, tokens: string[]): ExpoMessage[] {
  const data = { ...(req.data ?? {}), type: req.type, ...(req.url ? { url: req.url } : {}) };
  return tokens.map(to => ({ to, title: req.title, body: req.body, sound: 'default', data, threadId: req.type }));
}

export async function sendPush(deps: PushDeps, req: PushRequest): Promise<PushResult> {
  const recipients = await deps.recipients(req.userIds, req.type);
  const tokens = [...new Set(recipients.map(r => r.token))];
  const messages = buildMessages(req, tokens);

  let sent = 0;
  let failed = 0;
  const dead: string[] = [];
  for (let i = 0; i < messages.length; i += BATCH) {
    const batch = messages.slice(i, i + BATCH);
    let tickets: ExpoTicket[];
    try {
      tickets = await deps.post(batch);
    } catch (e) {
      console.error('expo push batch failed', e);
      failed += batch.length;
      continue;
    }
    batch.forEach((m, j) => {
      const t = tickets[j];
      if (t?.status === 'ok') { sent++; return; }
      failed++;
      // The app was deleted or notifications were turned off at the OS
      // level: Expo will never deliver to this token again.
      if (t?.status === 'error' && t.details?.error === 'DeviceNotRegistered') dead.push(m.to);
    });
  }

  if (dead.length) await deps.removeTokens(dead);
  return { sent, failed, removedTokens: dead.length };
}

// deno-lint-ignore no-explicit-any
type Admin = { rpc: any; from: any };

/** Deps backed by Supabase (service role) and the real Expo service. */
export function supabasePushDeps(admin: Admin, expoAccessToken?: string): PushDeps {
  return {
    async recipients(userIds, type) {
      const { data, error } = await admin.rpc('push_recipients', { p_user_ids: userIds, p_type: type });
      if (error) throw error;
      return (data ?? []) as Recipient[];
    },
    async removeTokens(tokens) {
      const { error } = await admin.from('push_tokens').delete().in('token', tokens);
      if (error) console.error('removing dead push tokens failed', error);
    },
    async post(messages) {
      const res = await fetch(EXPO_PUSH_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          ...(expoAccessToken ? { Authorization: `Bearer ${expoAccessToken}` } : {}),
        },
        body: JSON.stringify(messages),
      });
      if (!res.ok) throw new Error(`Expo push ${res.status}: ${await res.text()}`);
      const json = await res.json();
      return (json.data ?? []) as ExpoTicket[];
    },
  };
}
