import { PUBLIC_PROFILE_COLUMNS } from '@/lib/profiles';
import { supabase } from '@/lib/supabase';
import { Profile } from '@/types';

// Report and block (#96, migration 048). Blocks live in user_blocks, which
// RLS limits to the caller's own rows. Reports go through report_user(),
// which snapshots the message server-side; clients can't read reports back.

/** A failed DM write: Supabase's error code and message. */
export type SendError = { code?: string; message: string };

// SQLSTATE the content filter raises (migration 049). The database never
// says which term matched, and the app doesn't keep its own copy of the
// list: the server is the only judge.
export const CONTENT_FILTER_CODE = 'TR001';

/** Alert copy for a DM the server refused, by cause. */
export function sendErrorAlert(error: SendError): { title: string; message: string } {
  if (error.code === CONTENT_FILTER_CODE) {
    return {
      title:   'Message not sent',
      message: 'It includes language that isn\'t allowed on Trove. Edit it and try again.',
    };
  }
  // Most likely a block (migration 048) or no connection. Deliberately
  // vague, so it doesn't tell someone they've been blocked.
  return { title: 'Message not sent', message: 'You can\'t message this account right now.' };
}

export type ReportReason = 'spam' | 'harassment' | 'inappropriate' | 'other';

export const REPORT_REASONS: { reason: ReportReason; label: string }[] = [
  { reason: 'spam',          label: 'Spam or scam' },
  { reason: 'harassment',    label: 'Harassment or bullying' },
  { reason: 'inappropriate', label: 'Inappropriate or offensive' },
  { reason: 'other',         label: 'Something else' },
];

/** Whether the signed-in user has blocked this user. */
export async function fetchIsBlocked(userId: string): Promise<boolean> {
  const { data } = await supabase.from('user_blocks').select('blocked_id').eq('blocked_id', userId).maybeSingle();
  return !!data;
}

/** Blocks the user and removes follows both ways. Returns an error message, or null. */
export async function blockUser(userId: string): Promise<string | null> {
  const { error } = await supabase.rpc('block_user', { p_user_id: userId });
  return error?.message ?? null;
}

export async function unblockUser(userId: string): Promise<string | null> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return 'Not signed in';
  const { error } = await supabase.from('user_blocks').delete()
    .eq('blocker_id', session.user.id).eq('blocked_id', userId);
  return error?.message ?? null;
}

/** Everyone the signed-in user has blocked, most recent first. */
export async function fetchBlockedAccounts(): Promise<Profile[]> {
  const { data } = await supabase
    .from('user_blocks')
    .select(`created_at, profiles!user_blocks_blocked_id_fkey(${PUBLIC_PROFILE_COLUMNS})`)
    .order('created_at', { ascending: false });
  return ((data ?? []) as unknown as { profiles: Profile | null }[])
    .map(row => row.profiles)
    .filter((p): p is Profile => !!p);
}

/**
 * Reports a user, or one message they sent the signed-in user. `shareId`
 * is a row in `shares` (today's DMs); `messageId` is a 035 message, for
 * when #93 moves the thread screen over. Returns an error message, or null.
 */
export async function reportUser(
  userId: string,
  reason: ReportReason,
  target: { shareId?: string; messageId?: string } = {},
): Promise<string | null> {
  const { error } = await supabase.rpc('report_user', {
    p_reported_user_id: userId,
    p_reason:           reason,
    p_share_id:         target.shareId ?? null,
    p_message_id:       target.messageId ?? null,
  });
  return error?.message ?? null;
}
