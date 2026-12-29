import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';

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
// files (uploadImage.ts) are keyed by folder:
//   avatars/<user id>/avatar.<ext>
//   board-covers/<board id>/cover.<ext>   (boards the user owns)
// If removing files fails, the account is left in place and the error is
// returned, so a retry can finish the job instead of orphaning photos.
//
// The privacy policy (mobile/app/privacy-policy.tsx) describes this; keep
// the two in step.

// Removes every object directly inside each folder of a bucket.
async function removeFolders(admin: SupabaseClient, bucket: string, folders: string[]) {
  const paths: string[] = [];
  for (const folder of folders) {
    const { data, error } = await admin.storage.from(bucket).list(folder, { limit: 1000 });
    if (error) throw new Error(`Listing ${bucket}/${folder}: ${error.message}`);
    for (const file of data ?? []) paths.push(`${folder}/${file.name}`);
  }
  if (paths.length === 0) return;
  const { error } = await admin.storage.from(bucket).remove(paths);
  if (error) throw new Error(`Removing files from ${bucket}: ${error.message}`);
}

Deno.serve(async (req) => {
  const authHeader = req.headers.get('Authorization');
  if (!authHeader) {
    return new Response(JSON.stringify({ error: 'Missing authorization header' }), { status: 401 });
  }

  const admin = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  );

  const jwt = authHeader.replace('Bearer ', '');
  const { data: { user }, error: userError } = await admin.auth.getUser(jwt);
  if (userError || !user) {
    return new Response(JSON.stringify({ error: 'Invalid or expired session' }), { status: 401 });
  }

  try {
    const { data: boards, error: boardsError } = await admin
      .from('boards')
      .select('id')
      .eq('user_id', user.id);
    if (boardsError) throw new Error(`Reading boards: ${boardsError.message}`);

    await removeFolders(admin, 'avatars', [user.id]);
    await removeFolders(admin, 'board-covers', (boards ?? []).map(b => b.id as string));
  } catch (e) {
    console.error('[delete-account] files not removed:', e);
    return new Response(JSON.stringify({ error: 'Couldn\u2019t delete your photos. Please try again.' }), { status: 500 });
  }

  const { error: deleteError } = await admin.auth.admin.deleteUser(user.id);
  if (deleteError) {
    return new Response(JSON.stringify({ error: deleteError.message }), { status: 500 });
  }

  return new Response(JSON.stringify({ success: true }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
});
