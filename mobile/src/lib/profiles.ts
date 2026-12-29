import { supabase } from './supabase';
import { Profile } from '@/types';

// The profile columns anyone may read (migration 065). The rest of a profile
// (onboarding answers, shop_for, country) is private: only its owner reads
// it, through fetchOwnProfile. Selecting `*` or a private column on someone
// else's profile fails with "permission denied".
export const PUBLIC_PROFILE_COLUMNS = 'id, username, display_name, avatar_url, bio, created_at';

// The signed-in person's whole profile row, or null.
export async function fetchOwnProfile(userId: string): Promise<Profile | null> {
  const { data, error } = await supabase.rpc('my_profile').maybeSingle();
  if (!error) return (data as Profile | null) ?? null;
  // Until migration 065 is applied my_profile doesn't exist yet (PGRST202),
  // and the whole row is still readable. Remove once 065 is live.
  if (error.code === 'PGRST202') {
    const { data: row } = await supabase.from('profiles').select('*').eq('id', userId).maybeSingle();
    return (row as Profile | null) ?? null;
  }
  return null;
}
