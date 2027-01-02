// Sign in with Apple token revocation, required by App Review when an app
// that offers Sign in with Apple deletes an account (Guideline 5.1.1(v)).
// https://developer.apple.com/documentation/sign_in_with_apple/revoke_tokens
//
// The app re-authenticates with Apple on the delete confirmation and sends
// the fresh authorization code. It's traded here for a refresh token, and
// that token is revoked, which ends Trove's access to the user's Apple ID
// (it disappears from Settings → Apple ID → Sign in with Apple). No Apple
// tokens are stored anywhere.
//
// Function secrets (set with `supabase secrets set`, never in the repo):
//   APPLE_TEAM_ID      10-character Team ID
//   APPLE_KEY_ID       10-character Key ID of a key with Sign in with Apple
//   APPLE_PRIVATE_KEY  the key's .p8 file contents
//   APPLE_CLIENT_ID    optional; the app's bundle id, which is the audience
//                      of a native authorization code. Defaults below.

export const DEFAULT_APPLE_CLIENT_ID = 'app.shoptrove'; // mobile/app.json ios.bundleIdentifier

export interface AppleConfig {
  clientId: string;
  teamId: string;
  keyId: string;
  privateKey: string;
}

export class AppleConfigMissing extends Error {
  constructor(missing: string[]) {
    super(`Apple secrets not set: ${missing.join(', ')}`);
    this.name = 'AppleConfigMissing';
  }
}

// Reads the secrets, or throws AppleConfigMissing naming the ones not set.
export function appleConfigFromEnv(get: (name: string) => string | undefined): AppleConfig {
  const teamId = get('APPLE_TEAM_ID')?.trim();
  const keyId = get('APPLE_KEY_ID')?.trim();
  const privateKey = get('APPLE_PRIVATE_KEY')?.trim();
  const missing = [
    !teamId && 'APPLE_TEAM_ID',
    !keyId && 'APPLE_KEY_ID',
    !privateKey && 'APPLE_PRIVATE_KEY',
  ].filter(Boolean) as string[];
  if (missing.length) throw new AppleConfigMissing(missing);
  return {
    clientId: get('APPLE_CLIENT_ID')?.trim() || DEFAULT_APPLE_CLIENT_ID,
    teamId: teamId!,
    keyId: keyId!,
    privateKey: privateKey!,
  };
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

const APPLE = 'https://appleid.apple.com';
const TIMEOUT_MS = 10_000;

// Exchanges the authorization code and revokes the resulting token.
// Throws on any failure; the message never includes a secret.
export async function revokeAppleToken(
  authorizationCode: string,
  config: AppleConfig,
  opts: { fetch?: Fetch; now?: () => number } = {},
): Promise<void> {
  const fetchFn: Fetch = opts.fetch ?? fetch;
  const clientSecret = await appleClientSecret(config, opts.now?.() ?? Date.now());

  const tokenRes = await fetchFn(`${APPLE}/auth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: config.clientId,
      client_secret: clientSecret,
      code: authorizationCode,
      grant_type: 'authorization_code',
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const tokens = await tokenRes.json().catch(() => ({}));
  // A code for a user who never granted offline access can come back with
  // only an access token; Apple accepts either kind for revoke.
  const token: string | undefined = tokens.refresh_token ?? tokens.access_token;
  if (!tokenRes.ok || !token) {
    throw new Error(`Apple token exchange failed (${tokenRes.status} ${tokens.error ?? 'no token'})`);
  }

  const revokeRes = await fetchFn(`${APPLE}/auth/revoke`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: config.clientId,
      client_secret: clientSecret,
      token,
      token_type_hint: tokens.refresh_token ? 'refresh_token' : 'access_token',
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!revokeRes.ok) {
    const body = await revokeRes.json().catch(() => ({}));
    throw new Error(`Apple revoke failed (${revokeRes.status} ${body.error ?? ''})`.trim());
  }
}

// The client secret Apple wants: an ES256 JWT signed with the .p8 key,
// valid for five minutes. Web Crypto's ECDSA signature is already the raw
// r||s form JWS expects.
export async function appleClientSecret(config: AppleConfig, nowMs: number): Promise<string> {
  const pem = config.privateKey
    .replace(/\\n/g, '\n')
    .replace(/-----(BEGIN|END) PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '');
  let der: Uint8Array<ArrayBuffer>;
  try {
    der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  } catch {
    throw new Error('APPLE_PRIVATE_KEY is not a valid .p8 key');
  }
  const key = await crypto.subtle
    .importKey('pkcs8', der, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])
    .catch(() => {
      throw new Error('APPLE_PRIVATE_KEY is not a valid .p8 key');
    });

  const iat = Math.floor(nowMs / 1000);
  const header = b64url(JSON.stringify({ alg: 'ES256', kid: config.keyId }));
  const payload = b64url(JSON.stringify({
    iss: config.teamId,
    iat,
    exp: iat + 300,
    aud: APPLE,
    sub: config.clientId,
  }));
  const sig = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    new TextEncoder().encode(`${header}.${payload}`),
  );
  return `${header}.${payload}.${b64url(new Uint8Array(sig))}`;
}

function b64url(input: string | Uint8Array): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
