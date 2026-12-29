import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { createHandler } from './handler.ts';

// Deployed as "smooth-api" (see .github/workflows/deploy-functions.yml).
// What gets deleted, and in what order, is in handler.ts.
const admin = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
);

Deno.serve(createHandler({
  getUserId: async (jwt) => {
    const { data: { user }, error } = await admin.auth.getUser(jwt);
    return error || !user ? null : user.id;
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
  deleteUser: async (userId) => {
    const { error } = await admin.auth.admin.deleteUser(userId);
    if (error) throw new Error(error.message);
  },
}));
