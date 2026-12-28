import { AppState } from 'react-native';
import { randomUUID } from 'expo-crypto';
import { supabase } from '@/lib/supabase';
import { createBatcher, impressionRow, insertRows, FeedSlot, ImpressionRow } from '@/lib/impressionCore';

export type { FeedSlot, FeedSection } from '@/lib/impressionCore';

// Ranking plan step 0.1 (#226). Feed impressions are queued here and sent
// in batches: one insert per flush, every few seconds while there's
// something queued, and right away when the app leaves the foreground.
// See impressionCore.ts for the logic and its tests.

const FLUSH_MS = 5000;

export const newFeedId = (): string => randomUUID();

const batcher = createBatcher<ImpressionRow>({
  async send(rows) {
    // Read locally (no network); signed-out impressions aren't logged,
    // same as logEvent, since user_id is required.
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) return;
    await insertRows(supabase, 'impressions', rows.map(r => ({ ...r, user_id: session.user.id })));
  },
  onError: e => { if (__DEV__) console.warn('[impressions] not sent yet, will retry:', e); },
});

let timer: ReturnType<typeof setTimeout> | null = null;

export function flushImpressions(): Promise<void> {
  if (timer) { clearTimeout(timer); timer = null; }
  return batcher.flush().then(() => {
    // A failed batch stays queued: try again on the usual beat.
    if (batcher.size() && !timer) timer = setTimeout(flushImpressions, FLUSH_MS);
  });
}

export function logImpression(productId: string, slot: FeedSlot): void {
  batcher.add(impressionRow(productId, slot));
  if (!timer) timer = setTimeout(flushImpressions, FLUSH_MS);
}

AppState.addEventListener('change', state => {
  if (state !== 'active') void flushImpressions();
});

// ---------------------------------------------------------------------------
// Attribution: which feed slot an open, save, not-for-me, dwell or
// click-out came from, so it joins back to the impression.
//
// Set when a feed card is tapped, saved or long-pressed; cleared when the
// same product is tapped anywhere else (a board, search, similar products),
// so a later open from there isn't credited to the feed. Expires after a
// while so a product reached some other way much later isn't either.
const SLOT_TTL_MS = 30 * 60 * 1000;
const slots = new Map<string, { slot: FeedSlot; at: number }>();

export function noteSlot(productId: string, slot: FeedSlot | null): void {
  if (slot) slots.set(productId, { slot, at: Date.now() });
  else slots.delete(productId);
}

export function slotFor(productId: string): FeedSlot | null {
  const hit = slots.get(productId);
  if (!hit) return null;
  if (Date.now() - hit.at > SLOT_TTL_MS) { slots.delete(productId); return null; }
  return hit.slot;
}

// For events.properties.
export function slotProperties(productId: string | null): Record<string, unknown> {
  const slot = productId ? slotFor(productId) : null;
  return slot ? { feed_id: slot.feedId, position: slot.position, section: slot.section } : {};
}
