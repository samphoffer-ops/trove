// Deletes the calling user's account and everything that belongs to it.
//
// Database rows: deleting the auth.users row cascades to every table
// that holds the user's data (profiles, boards, board_items, follows,
// shares, messages, events, impressions, product_views, push_tokens, ...)
// via the "on delete cascade" foreign keys in supabase/schema.sql and the
// migrations. Reports are the exception: they keep their snapshot and
// clear the account link ("on delete set null", 048_dm_report_block.sql).
//
// Files: Storage objects don't cascade, so they're removed here first,
// while the board ids are still readable. The two buckets with user
// files (mobile/src/lib/uploadImage.ts) are keyed by folder:
//   avatars/<user id>/avatar.<ext>
//   board-covers/<board id>/cover.<ext>   (boards the user owns)
// Files go through the Storage API, never by deleting storage.objects rows,
// so the stored bytes are removed too.
//
// If removing files fails, the account is left in place and an error is
// returned, so the user can try again and the retry finishes the job
// instead of orphaning photos. Every step is safe to repeat.
//
// Sign in with Apple (apple.ts): for a user with an Apple identity, the
// app sends a fresh authorization code and the token is revoked, after the
// files and before the account. A failed revoke (secrets not set, no code
// from an older app build, Apple down) is logged and the account is still
// deleted: the person asked to be deleted, and that must not hang on Apple.
//
// The privacy policy (mobile/app/privacy-policy.tsx) and the Settings
// warning (mobile/app/settings.tsx) describe this; keep the three in step.

export interface StorageFile {
  name: string;
  // null for a sub-folder in a Storage list result.
  id: string | null;
}

export interface Deps {
  // The user the bearer token belongs to, or null if it isn't valid.
  getUser(jwt: string): Promise<{ id: string; hasAppleIdentity: boolean } | null>;
  // Ids of the boards the user owns.
  listBoardIds(userId: string): Promise<string[]>;
  // One page of the objects directly inside a folder of a bucket.
  listFiles(bucket: string, folder: string, offset: number, limit: number): Promise<StorageFile[]>;
  removeFiles(bucket: string, paths: string[]): Promise<void>;
  deleteUser(userId: string): Promise<void>;
  // Revokes the Sign in with Apple token for this authorization code.
  revokeApple(authorizationCode: string): Promise<void>;
  logError?(message: string, error: unknown): void;
}

export const PAGE_SIZE = 1000;

// Every file path directly inside each folder of a bucket, paged through.
async function listAll(deps: Deps, bucket: string, folders: string[]): Promise<string[]> {
  const paths: string[] = [];
  for (const folder of folders) {
    for (let offset = 0; ; offset += PAGE_SIZE) {
      const page = await deps.listFiles(bucket, folder, offset, PAGE_SIZE);
      for (const file of page) {
        // Uploads never make sub-folders; skip any rather than guess at them.
        if (file.id !== null) paths.push(`${folder}/${file.name}`);
      }
      if (page.length < PAGE_SIZE) break;
    }
  }
  return paths;
}

async function removeAll(deps: Deps, bucket: string, folders: string[]) {
  const paths = await listAll(deps, bucket, folders);
  // Storage's remove takes at most 1000 paths at a time.
  for (let i = 0; i < paths.length; i += PAGE_SIZE) {
    await deps.removeFiles(bucket, paths.slice(i, i + PAGE_SIZE));
  }
}

function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

export function createHandler(deps: Deps) {
  const logError = deps.logError ?? ((m, e) => console.error(m, e));

  return async (req: Request): Promise<Response> => {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) return json({ error: 'Missing authorization header' }, 401);

    const user = await deps.getUser(authHeader.replace('Bearer ', ''));
    if (!user) return json({ error: 'Invalid or expired session' }, 401);
    const userId = user.id;

    const body = await req.json().catch(() => null);
    const appleCode = typeof body?.apple_authorization_code === 'string' && body.apple_authorization_code
      ? body.apple_authorization_code as string
      : null;

    try {
      const boardIds = await deps.listBoardIds(userId);
      await removeAll(deps, 'avatars', [userId]);
      await removeAll(deps, 'board-covers', boardIds);
    } catch (e) {
      logError('[delete-account] files not removed, account kept:', e);
      return json({ error: 'Couldn\u2019t delete your photos. Please try again.' }, 500);
    }

    if (user.hasAppleIdentity) {
      if (!appleCode) {
        logError('[delete-account] Apple token not revoked: no authorization code sent', userId);
      } else {
        try {
          await deps.revokeApple(appleCode);
        } catch (e) {
          logError('[delete-account] Apple token not revoked, deleting anyway:', e);
        }
      }
    }

    try {
      await deps.deleteUser(userId);
    } catch (e) {
      logError('[delete-account] account not deleted:', e);
      return json({ error: 'Couldn\u2019t delete your account. Please try again.' }, 500);
    }

    return json({ success: true }, 200);
  };
}
