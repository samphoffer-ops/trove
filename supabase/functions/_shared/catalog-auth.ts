// Who may call catalog-intake and discover-brands. Both functions run with the
// service-role key: they write the catalog, add and approve brands, and spend
// Anthropic, Voyage and Exa budget. The anon key ships inside the app and the
// web bundle, so it is never enough on its own.
//
// Three kinds of caller:
// - Sam, signed in: his own session JWT, checked against Supabase Auth (the
//   Settings admin section and the brand review screen). The email must be
//   confirmed, so an unconfirmed sign-up can't pass as him.
// - The scheduled GitHub workflows: an `x-cron-secret` header matching the
//   CATALOG_CRON_SECRET function secret. They still send the anon key as
//   Authorization, which only gets them past the gateway's JWT check.
// - pg_cron, through pg_net with the anon key: only refresh_next and
//   check_links. Each one works through a queue the database already decided
//   (today's refresh run, the link-check queue), so a stranger calling them
//   only makes scheduled work happen a little sooner. Keeping them open means
//   no secret has to live in the database.
//
// Actions that put a brand in front of users or decide the review queue
// (auto_approve, review_decision, list_pending) are Sam's alone: no
// scheduled job does them, so the cron secret doesn't cover them.

export const ADMIN_EMAIL = 'samphoffer@gmail.com';
export const CRON_SECRET_HEADER = 'x-cron-secret';

export type Caller = { kind: 'admin'; id: string } | { kind: 'cron' } | { kind: 'public' };
export type Access = 'admin' | 'admin_or_cron' | 'public';

export type AuthUser = { id: string; email?: string | null; email_confirmed_at?: string | null };

export type AuthDeps = {
  // Resolves a JWT to its user via Supabase Auth; null for an invalid token
  // or a non-user token such as the anon key.
  getUser: (jwt: string) => Promise<AuthUser | null>;
  // CATALOG_CRON_SECRET; unset turns the cron path off rather than open.
  cronSecret: string | undefined;
};

const ADMIN_ONLY_ACTIONS = new Set(['review_decision', 'list_pending']);
const PUBLIC_ACTIONS = new Set(['refresh_next', 'check_links']);

export function requiredAccess(body: Record<string, unknown>): Access {
  if (body.auto_approve) return 'admin';
  if (typeof body.action === 'string' && ADMIN_ONLY_ACTIONS.has(body.action)) return 'admin';
  if (typeof body.action === 'string' && PUBLIC_ACTIONS.has(body.action)) return 'public';
  return 'admin_or_cron';
}

// Constant-time so the secret can't be recovered a byte at a time from
// response timing.
function secretsMatch(given: string, expected: string): boolean {
  const a = new TextEncoder().encode(given);
  const b = new TextEncoder().encode(expected);
  let diff = a.length ^ b.length;
  for (let i = 0; i < b.length; i++) diff |= (a[i] ?? 0) ^ b[i];
  return diff === 0;
}

function isAdmin(user: AuthUser | null): user is AuthUser {
  return !!user && user.email === ADMIN_EMAIL && !!user.email_confirmed_at;
}

// Returns the caller, or the 401/403 response to send back. 401 when there's
// no admin session or valid secret at all (the anon key alone); 403 when a
// real user who isn't Sam is signed in, or the cron secret is used for an
// admin-only action.
export async function authorize(
  req: Request,
  access: Access,
  deps: AuthDeps,
): Promise<{ caller: Caller } | { status: 401 | 403 }> {
  if (access === 'public') return { caller: { kind: 'public' } };

  const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  const user = jwt ? await deps.getUser(jwt) : null;
  if (isAdmin(user)) return { caller: { kind: 'admin', id: user.id } };

  const secret = req.headers.get(CRON_SECRET_HEADER);
  const validSecret = !!secret && !!deps.cronSecret && secretsMatch(secret, deps.cronSecret);
  if (validSecret && access === 'admin_or_cron') return { caller: { kind: 'cron' } };

  return { status: user || validSecret ? 403 : 401 };
}

// The deps for a deployed function: Supabase Auth through the service-role
// client, and the secret from the function's environment.
export function liveAuthDeps(
  auth: { getUser: (jwt: string) => Promise<{ data: { user: AuthUser | null }; error: unknown }> },
): AuthDeps {
  return {
    getUser: async (jwt) => {
      const { data, error } = await auth.getUser(jwt);
      return error || !data.user ? null : data.user;
    },
    cronSecret: Deno.env.get('CATALOG_CRON_SECRET') || undefined,
  };
}
