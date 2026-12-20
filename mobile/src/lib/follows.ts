import { supabase } from '@/lib/supabase';

// Follow and unfollow (#100, migration 056). RLS allows only your own
// follows and refuses one across a block, either way; reads leave out
// anyone you have a block with.

export type FollowKind = 'followers' | 'following';

export interface FollowPerson {
  id: string;
  username: string;
  display_name: string | null;
  avatar_url: string | null;
  followed_at: string;
  /** The signed-in user follows this person. */
  i_follow: boolean;
}

const UNIQUE_VIOLATION = '23505';

async function myId(): Promise<string | null> {
  const { data: { session } } = await supabase.auth.getSession();
  return session?.user.id ?? null;
}

/** Returns an error message, or null. Following twice counts as success. */
export async function followUser(userId: string): Promise<string | null> {
  const me = await myId();
  if (!me) return 'Not signed in';
  const { error } = await supabase.from('follows').insert({ follower_id: me, following_id: userId });
  if (error && error.code !== UNIQUE_VIOLATION) return error.message;
  return null;
}

export async function unfollowUser(userId: string): Promise<string | null> {
  const me = await myId();
  if (!me) return 'Not signed in';
  const { error } = await supabase.from('follows').delete().eq('follower_id', me).eq('following_id', userId);
  return error?.message ?? null;
}

export async function fetchIsFollowing(userId: string): Promise<boolean> {
  const me = await myId();
  if (!me) return false;
  const { data } = await supabase.from('follows').select('id')
    .eq('follower_id', me).eq('following_id', userId).maybeSingle();
  return !!data;
}

export const FOLLOW_PAGE_SIZE = 50;

/** One page of someone's followers or following, newest first. Throws on error. */
export async function fetchFollowList(userId: string, kind: FollowKind, before?: string): Promise<FollowPerson[]> {
  const { data, error } = await supabase.rpc('follow_list', {
    p_user_id: userId,
    p_kind:    kind,
    p_limit:   FOLLOW_PAGE_SIZE,
    p_before:  before ?? null,
  });
  if (error) throw new Error(error.message);
  return (data ?? []) as FollowPerson[];
}
