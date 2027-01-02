import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { createHandler } from './handler.ts';
import { appleConfigFromEnv, revokeAppleToken } from './apple.ts';

// Deployed as "smooth-api" (see .github/workflows/deploy-functions.yml).
// What gets deleted, and in what order, is in handler.ts.
const admin = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
);

Deno.serve(createHandler({
  getUser: async (jwt) => {
    const { data: { user }, error } = await admin.auth.getUser(jwt);
    if (error || !user) return null;
    return {
      id: user.id,
      hasAppleIdentity: (user.identities ?? []).some((i) => i.provider === 'apple'),
    };
  },
  listBoardIds: async (userId) => {
    const { data, error } = await admin.from('boards').select('id').eq('user_id', userId);
    if (error) throw new Error(`Reading boards: ${error.message}`);
    return (data ?? []).map((b) => b.id as string);
  },
  listFiles: async (bucket, folder, offset, limit) => {
    const { data, error } = await admin.storage.from(bucket).list(folder, {
      limit,
      offset,
      sortBy: { column: 'name', order: 'asc' },
    });
    if (error) throw new Error(`Listing ${bucket}/${folder}: ${error.message}`);
    return (data ?? []).map((f) => ({ name: f.name, id: f.id ?? null }));
  },
  removeFiles: async (bucket, paths) => {
    const { error } = await admin.storage.from(bucket).remove(paths);
    if (error) throw new Error(`Removing files from ${bucket}: ${error.message}`);
  },
  // Read per call, so secrets set later work without a redeploy.
  revokeApple: (code) => revokeAppleToken(code, appleConfigFromEnv((n) => Deno.env.get(n))),
  deleteUser: async (userId) => {
    const { error } = await admin.auth.admin.deleteUser(userId);
    if (error) throw new Error(error.message);
  },
}));
