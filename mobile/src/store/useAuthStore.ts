import { create } from 'zustand';
import { Session, User } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';
import { Profile } from '@/types';
import { unregisterPushToken } from '@/lib/push';
import { fetchOwnProfile } from '@/lib/profiles';

export interface OnboardingAnswers {
  yes: string[];                 // product ids answered yes
  no: string[];                  // product ids answered no
  neverShowStyles: string[];
  neverShowCategories: string[];
}

interface AuthState {
  session:        Session | null;
  user:           User | null;
  profile:        Profile | null;
  loading:        boolean;
  profileLoading: boolean;
  setSession:     (s: Session | null) => void;
  fetchProfile:   () => Promise<Profile | null>;
  completeOnboarding: (
    selections: { brands: string[]; styles: string[]; categories: string[] },
    answers: OnboardingAnswers,
  ) => Promise<void>;
  updateProfile:  (fields: Partial<Profile>) => Promise<{ error?: string }>;
  signOut:        () => Promise<void>;
  deleteAccount:  (appleAuthorizationCode?: string) => Promise<{ error?: string }>;
  // Set once an account is deleted, so the SIGNED_OUT that follows shows
  // the "account deleted" screen instead of the sign-in screen.
  accountDeleted: boolean;
  clearAccountDeleted: () => void;
}

export const useAuthStore = create<AuthState>((set, get) => ({
  session:        null,
  user:           null,
  profile:        null,
  loading:        true,
  profileLoading: true,
  accountDeleted: false,

  setSession(session) {
    set({
      session,
      user:    session?.user ?? null,
      loading: false,
      // No session means there's no profile to wait on — unblock index.tsx's redirect check.
      profileLoading: !!session,
    });
  },

  async fetchProfile() {
    const { user } = get();
    if (!user) { set({ profileLoading: false }); return null; }
    const profile = await fetchOwnProfile(user.id);
    set({ profile, profileLoading: false });
    return profile;
  },

  async completeOnboarding({ brands, styles, categories }, answers) {
    const { user } = get();
    if (!user) return;
    // The full answers go to the private taste_answers row (migration 064),
    // where ranking reads them: yes picks seed the taste vector, no picks
    // push away from it, never-show is a hard filter. Only these columns
    // are written, so a "Show me everything" choice stays as it was.
    // No .select() on the update: returning the row reads private columns,
    // which only my_profile() may (migration 065).
    const [{ error }, answersRes] = await Promise.all([
      supabase
        .from('profiles')
        .update({
          taste_brands:            brands,
          taste_styles:            styles,
          taste_categories:        categories,
          onboarding_completed_at: new Date().toISOString(),
        })
        .eq('id', user.id),
      supabase
        .from('taste_answers')
        .upsert({
          user_id:               user.id,
          onboarding_yes:        answers.yes,
          onboarding_no:         answers.no,
          never_show_styles:     answers.neverShowStyles,
          never_show_categories: answers.neverShowCategories,
          updated_at:            new Date().toISOString(),
        }, { onConflict: 'user_id' }),
    ]);
    // Not fatal: the feed still ranks from tags and later signals.
    if (answersRes.error) console.error('taste_answers:', answersRes.error);
    if (error) return;
    const profile = await fetchOwnProfile(user.id);
    if (profile) set({ profile });
  },

  async updateProfile(fields) {
    const { user } = get();
    if (!user) return { error: 'Not signed in' };
    const { error } = await supabase
      .from('profiles')
      .update(fields)
      .eq('id', user.id);
    if (error) return { error: error.message };
    const profile = await fetchOwnProfile(user.id);
    if (profile) set({ profile });
    return {};
  },

  async signOut() {
    // Before signing out, while the session can still remove the row: this
    // phone stops getting the signed-out person's notifications.
    await unregisterPushToken().catch(() => {});
    await supabase.auth.signOut();
    set({ session: null, user: null, profile: null, profileLoading: false });
  },

  async deleteAccount(appleAuthorizationCode) {
    // Deployed in Supabase under the name "smooth-api" (an auto-generated
    // name from the dashboard that a rename attempt didn't actually change) —
    // the code at supabase/functions/delete-account/ is what's running.
    const { error } = await supabase.functions.invoke('smooth-api', {
      body: appleAuthorizationCode ? { apple_authorization_code: appleAuthorizationCode } : {},
    });
    if (error) return { error: 'Something went wrong deleting your account. Please try again.' };
    // The account is gone, so its session is dead: clear it on this device
    // only (a server sign-out would fail). The push token row went with the
    // account. The root layout's SIGNED_OUT handler opens /account-deleted.
    set({ accountDeleted: true });
    await supabase.auth.signOut({ scope: 'local' });
    set({ session: null, user: null, profile: null, profileLoading: false });
    return {};
  },

  clearAccountDeleted() {
    set({ accountDeleted: false });
  },
}));
