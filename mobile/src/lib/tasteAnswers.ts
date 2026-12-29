import { supabase } from '@/lib/supabase';

// The private taste_answers row (migration 064): onboarding answers and the
// "Show me everything" switch. profiles is readable by everyone, so these
// live in their own owner-only table.

export async function fetchShowAllAudiences(userId: string): Promise<boolean> {
  const { data } = await supabase
    .from('taste_answers')
    .select('show_all_audiences')
    .eq('user_id', userId)
    .maybeSingle();
  return data?.show_all_audiences ?? false;
}

// Upsert only this column, so onboarding answers already saved stay put.
export async function setShowAllAudiences(userId: string, value: boolean): Promise<{ error?: string }> {
  const { error } = await supabase
    .from('taste_answers')
    .upsert({ user_id: userId, show_all_audiences: value, updated_at: new Date().toISOString() }, { onConflict: 'user_id' });
  return error ? { error: error.message } : {};
}
