import { useAuthStore } from '@/store/useAuthStore';
import { slotFor } from '@/lib/impressions';

// Every outbound product tap goes through the `go` Edge Function (#27),
// which looks the product up server-side, applies affiliate wrapping, logs
// the click_out and 302s to the brand. The app never builds brand or
// affiliate URLs itself, and never logs click_out: the server is the one
// source of truth, so each tap is counted once.
//
// The browser opens this URL directly, so it can't carry the session; the
// user id rides along as `u` for attribution (signed-out taps still
// redirect, just unlogged).
//
// Shared links (#138) use the same endpoint with s=share, so a friend's tap
// earns the affiliate cut and is logged against the sharer, kept apart from
// their own click-outs.
//
// A tap that started from a feed card adds f=<feed id> (#226), stored on the
// click_out event so it joins to that feed's impressions.
export function getClickOutUrl(productId: string, source?: 'share'): string {
  const params = new URLSearchParams({ p: productId });
  const userId = useAuthStore.getState().user?.id;
  if (userId) params.set('u', userId);
  if (source) params.set('s', source);
  const feedId = source ? null : slotFor(productId)?.feedId;
  if (feedId) params.set('f', feedId);
  return `${process.env.EXPO_PUBLIC_SUPABASE_URL}/functions/v1/go?${params.toString()}`;
}
