import { supabase } from '@/lib/supabase';
import { insertRows } from '@/lib/impressionCore';
import { slotProperties } from '@/lib/impressions';

// dwell (#226): ms a product page was open, in the foreground.
export type EventType = 'save' | 'product_open' | 'click_out' | 'not_for_me' | 'dwell';

type EventExtras = { boardId?: string; properties?: Record<string, unknown> };

// Fire-and-forget: returns immediately, never throws, never blocks the UI.
// getSession() reads the stored session locally (no network round trip like
// getUser()), and signed-out taps are simply not logged. The insert has no
// .select(), since RLS lets clients insert events but not read them back.
// insertRows awaits the builder, which is what actually sends it (#215).
//
// An action that started from a feed card carries that card's feed_id,
// position and section (see noteSlot in lib/impressions.ts), so it joins to
// the impression.
export function logEvent(type: EventType, productId: string | null, extras: EventExtras = {}): void {
  const properties = { ...slotProperties(productId), ...extras.properties };
  void (async () => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;
      await insertRows(supabase, 'events', [{
        user_id:    session.user.id,
        type,
        product_id: productId,
        board_id:   extras.boardId ?? null,
        properties,
      }]);
    } catch (e) {
      if (__DEV__) console.warn(`[events] ${type} not logged:`, e);
    }
  })();
}
