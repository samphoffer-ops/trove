// deno test supabase/functions/delete-account/
import { assertEquals } from 'jsr:@std/assert@1';
import { createHandler, Deps, PAGE_SIZE, StorageFile } from './handler.ts';

const USER = '6f1c2b3a-1234-4abc-9def-0123456789ab';
const OTHER = '0a0a0a0a-0000-4000-8000-000000000000';
const TOKEN = 'valid-token';

// A fake Storage: bucket -> set of object paths.
function setup(opts: {
  files?: Record<string, string[]>;
  boards?: Record<string, string[]>;
  failRemove?: number; // fail this many remove calls, then succeed
  failList?: boolean;
  failDeleteUser?: boolean;
  apple?: boolean; // the user has a Sign in with Apple identity
  failRevoke?: Error;
} = {}) {
  const store: Record<string, Set<string>> = {};
  for (const [bucket, paths] of Object.entries(opts.files ?? {})) store[bucket] = new Set(paths);
  const users = new Set([USER, OTHER]);
  const calls: string[] = [];
  const logged: string[] = [];
  let failRemove = opts.failRemove ?? 0;

  const deps: Deps = {
    getUser: async (jwt) =>
      jwt === TOKEN && users.has(USER) ? { id: USER, hasAppleIdentity: opts.apple ?? false } : null,
    listBoardIds: async (userId) => (opts.boards ?? {})[userId] ?? [],
    listFiles: async (bucket, folder, offset, limit) => {
      calls.push(`list ${bucket}/${folder} @${offset}`);
      if (opts.failList) throw new Error('storage down');
      const names = [...(store[bucket] ?? [])]
        .filter((p) => p.startsWith(`${folder}/`))
        .map((p) => p.slice(folder.length + 1))
        .sort();
      const entries: StorageFile[] = names.map((n) =>
        n.includes('/') ? { name: n.split('/')[0], id: null } : { name: n, id: `id-${n}` }
      );
      const unique = entries.filter((e, i) => entries.findIndex((x) => x.name === e.name) === i);
      return unique.slice(offset, offset + limit);
    },
    removeFiles: async (bucket, paths) => {
      calls.push(`remove ${bucket} x${paths.length}`);
      if (paths.length > PAGE_SIZE) throw new Error('too many paths');
      if (failRemove > 0) {
        failRemove--;
        throw new Error('storage down');
      }
      for (const p of paths) store[bucket]?.delete(p);
    },
    deleteUser: async (userId) => {
      calls.push(`deleteUser ${userId}`);
      if (opts.failDeleteUser) throw new Error('auth down');
      users.delete(userId);
    },
    revokeApple: async (code) => {
      calls.push(`revokeApple ${code}`);
      if (opts.failRevoke) throw opts.failRevoke;
    },
    logError: (message) => {
      logged.push(message);
    },
  };

  const handler = createHandler(deps);
  const call = (token: string | null = TOKEN, body?: unknown) =>
    handler(new Request('http://localhost/delete-account', {
      method: 'POST',
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }));
  const left = (bucket: string) => [...(store[bucket] ?? [])].sort();
  return { call, calls, users, left, logged };
}

Deno.test('removes the avatar and every owned board cover, then the user', async () => {
  const t = setup({
    files: {
      avatars: [`${USER}/avatar.jpg`, `${USER}/avatar.png`, `${OTHER}/avatar.jpg`],
      'board-covers': ['b1/cover.jpg', 'b2/cover.webp', 'theirs/cover.jpg'],
    },
    boards: { [USER]: ['b1', 'b2'], [OTHER]: ['theirs'] },
  });
  const res = await t.call();
  assertEquals(res.status, 200);
  assertEquals(await res.json(), { success: true });
  assertEquals(t.left('avatars'), [`${OTHER}/avatar.jpg`]);
  assertEquals(t.left('board-covers'), ['theirs/cover.jpg']);
  assertEquals(t.users.has(USER), false);
  assertEquals(t.users.has(OTHER), true);
  // Files go before the account, so board ids were still readable.
  assertEquals(t.calls.at(-1), `deleteUser ${USER}`);
});

Deno.test('no uploads: nothing to remove, account still deleted', async () => {
  const t = setup();
  const res = await t.call();
  assertEquals(res.status, 200);
  assertEquals(t.calls.some((c) => c.startsWith('remove')), false);
  assertEquals(t.users.has(USER), false);
});

Deno.test('storage failure keeps the account and a retry finishes the job', async () => {
  const t = setup({
    files: { avatars: [`${USER}/avatar.jpg`], 'board-covers': ['b1/cover.jpg'] },
    boards: { [USER]: ['b1'] },
    failRemove: 1,
  });
  const first = await t.call();
  assertEquals(first.status, 500);
  assertEquals((await first.json()).error, 'Couldn\u2019t delete your photos. Please try again.');
  assertEquals(t.users.has(USER), true);
  assertEquals(t.calls.includes(`deleteUser ${USER}`), false);

  const retry = await t.call();
  assertEquals(retry.status, 200);
  assertEquals(t.left('avatars'), []);
  assertEquals(t.left('board-covers'), []);
  assertEquals(t.users.has(USER), false);
});

Deno.test('listing failure keeps the account', async () => {
  const t = setup({ files: { avatars: [`${USER}/avatar.jpg`] }, failList: true });
  const res = await t.call();
  assertEquals(res.status, 500);
  assertEquals(t.users.has(USER), true);
});

Deno.test('auth delete failure after files are gone: 500, account kept for a retry', async () => {
  const t = setup({ files: { avatars: [`${USER}/avatar.jpg`] }, failDeleteUser: true });
  const res = await t.call();
  assertEquals(res.status, 500);
  assertEquals((await res.json()).error, 'Couldn\u2019t delete your account. Please try again.');
  assertEquals(t.left('avatars'), []);
  assertEquals(t.users.has(USER), true);
});

Deno.test('pages through folders with more than one page of files', async () => {
  const many = Array.from({ length: PAGE_SIZE + 5 }, (_, i) => `b1/f${String(i).padStart(5, '0')}.jpg`);
  const t = setup({ files: { 'board-covers': many }, boards: { [USER]: ['b1'] } });
  const res = await t.call();
  assertEquals(res.status, 200);
  assertEquals(t.left('board-covers'), []);
  assertEquals(t.calls.filter((c) => c.startsWith('list board-covers')), [
    'list board-covers/b1 @0',
    `list board-covers/b1 @${PAGE_SIZE}`,
  ]);
  assertEquals(t.calls.filter((c) => c.startsWith('remove board-covers')), [
    `remove board-covers x${PAGE_SIZE}`,
    'remove board-covers x5',
  ]);
});

Deno.test('sub-folder entries are skipped, not removed as files', async () => {
  const t = setup({ files: { avatars: [`${USER}/avatar.jpg`, `${USER}/nested/x.jpg`] } });
  const res = await t.call();
  assertEquals(res.status, 200);
  assertEquals(t.calls.includes('remove avatars x1'), true);
});

Deno.test('missing or invalid token: 401, nothing touched', async () => {
  const t = setup({ files: { avatars: [`${USER}/avatar.jpg`] } });
  assertEquals((await t.call(null)).status, 401);
  assertEquals((await t.call('bad')).status, 401);
  assertEquals(t.calls, []);
  assertEquals(t.users.has(USER), true);
});

// Sign in with Apple revocation (#29).

Deno.test('Apple user: token revoked with the sent code, after files, before the account', async () => {
  const t = setup({
    apple: true,
    files: { avatars: [`${USER}/avatar.jpg`] },
  });
  const res = await t.call(TOKEN, { apple_authorization_code: 'code-123' });
  assertEquals(res.status, 200);
  const revoke = t.calls.indexOf('revokeApple code-123');
  const removeAvatar = t.calls.indexOf('remove avatars x1');
  const del = t.calls.indexOf(`deleteUser ${USER}`);
  assertEquals(revoke > removeAvatar && revoke < del, true, t.calls.join(' | '));
  assertEquals(t.users.has(USER), false);
  assertEquals(t.logged, []);
});

Deno.test('Apple revoke fails (secrets missing, Apple down): account still deleted, error logged', async () => {
  const t = setup({ apple: true, failRevoke: new Error('Apple secrets not set: APPLE_KEY_ID') });
  const res = await t.call(TOKEN, { apple_authorization_code: 'code-123' });
  assertEquals(res.status, 200);
  assertEquals(await res.json(), { success: true });
  assertEquals(t.users.has(USER), false);
  assertEquals(t.logged.length, 1);
  assertEquals(t.logged[0].includes('Apple token not revoked'), true);
});

Deno.test('Apple user with no code (older app build): account still deleted, logged', async () => {
  const t = setup({ apple: true });
  const res = await t.call();
  assertEquals(res.status, 200);
  assertEquals(t.calls.some((c) => c.startsWith('revokeApple')), false);
  assertEquals(t.users.has(USER), false);
  assertEquals(t.logged[0].includes('no authorization code'), true);
});

Deno.test('not an Apple user: no revoke even if a code is sent', async () => {
  const t = setup({ apple: false });
  const res = await t.call(TOKEN, { apple_authorization_code: 'code-123' });
  assertEquals(res.status, 200);
  assertEquals(t.calls.some((c) => c.startsWith('revokeApple')), false);
  assertEquals(t.logged, []);
});

Deno.test('storage failure: no revoke yet, so the retry can use a fresh code', async () => {
  const t = setup({ apple: true, files: { avatars: [`${USER}/avatar.jpg`] }, failRemove: 1 });
  const res = await t.call(TOKEN, { apple_authorization_code: 'code-1' });
  assertEquals(res.status, 500);
  assertEquals(t.calls.some((c) => c.startsWith('revokeApple')), false);
  assertEquals(t.users.has(USER), true);
});
