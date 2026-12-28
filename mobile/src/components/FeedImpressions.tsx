import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef } from 'react';
import { View, type LayoutChangeEvent, type ViewInstance } from 'react-native';
import { createVisibilityTracker, VisibilityTracker } from '@/lib/impressionCore';
import { logImpression, FeedSlot } from '@/lib/impressions';

// Impression tracking for the main feed (#226). The feed is a ScrollView of
// blocks (grid segments and bentos), so there's no FlatList viewability to
// lean on. Instead each card's place is measured once, relative to its
// block, and each block's place in the scroll content comes from its own
// onLayout. Scrolling only updates the viewport and walks that list of
// numbers on the JS thread, throttled, so it costs the scroll nothing.

// Cards rendered inside a feed slot read it here, so a tap, save or
// long-press can be credited to the feed (noteSlot in lib/impressions.ts).
// null everywhere else: boards, search, similar products.
const FeedSlotContext = createContext<FeedSlot | null>(null);
export const useFeedSlot = () => useContext(FeedSlotContext);
export const FeedSlotProvider = FeedSlotContext.Provider;

type Ctx = {
  tracker: VisibilityTracker;
  slotOf: (productId: string) => FeedSlot | null;
  // Look again soon: a card or block just moved.
  schedule: () => void;
};
const TrackerContext = createContext<Ctx | null>(null);
const BlockContext = createContext<{ blockKey: string; ref: React.RefObject<ViewInstance | null> } | null>(null);

const SCROLL_CHECK_MS = 100;

// Owns the tracker for one feed. `onScroll` goes in the ScrollView's
// handler; `topInset` is the part of the viewport under the glass header.
export function useFeedImpressions(slotOf: (productId: string) => FeedSlot | null, topInset: number) {
  const tracker = useMemo(() => createVisibilityTracker(logImpression), []);
  const timer = useRef<{ id: ReturnType<typeof setTimeout>; at: number } | null>(null);
  const lastCheck = useRef(0);

  // One pending check at a time, at the earliest time anything asked for.
  const checkRef = useRef<() => void>(() => {});
  const at = useCallback((when: number) => {
    if (timer.current && timer.current.at <= when) return;
    if (timer.current) clearTimeout(timer.current.id);
    timer.current = { id: setTimeout(() => checkRef.current(), Math.max(0, when - Date.now())), at: when };
  }, []);

  const check = useCallback(() => {
    if (timer.current) { clearTimeout(timer.current.id); timer.current = null; }
    const now = Date.now();
    lastCheck.current = now;
    const due = tracker.evaluate(now);
    // Someone stopped scrolling with a card half in view: look again when
    // it would qualify, so it isn't missed for want of a scroll event.
    if (due != null) at(due + 16);
  }, [tracker, at]);
  checkRef.current = check;

  const schedule = useCallback(() => at(Date.now() + SCROLL_CHECK_MS), [at]);

  const viewport = useRef({ offset: 0, height: 0 });
  const update = useCallback(() => {
    const { offset, height } = viewport.current;
    tracker.setViewport(offset + topInset, offset + height);
  }, [tracker, topInset]);

  const onScroll = useCallback((offsetY: number, viewportHeight: number) => {
    viewport.current = { offset: offsetY, height: viewportHeight };
    update();
    if (Date.now() - lastCheck.current >= SCROLL_CHECK_MS) check();
    else schedule();
  }, [update, check, schedule]);

  // The ScrollView's own onLayout: the first screenful counts before any
  // scroll event arrives.
  const onViewportLayout = useCallback((e: LayoutChangeEvent) => {
    viewport.current = { ...viewport.current, height: e.nativeEvent.layout.height };
    update();
    schedule();
  }, [update, schedule]);

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current.id); }, []);

  const value = useMemo<Ctx>(() => ({ tracker, slotOf, schedule }), [tracker, slotOf, schedule]);
  return { value, onScroll, onViewportLayout };
}

export function FeedImpressionsProvider({ value, children }: { value: Ctx; children: ReactNode }) {
  return <TrackerContext.Provider value={value}>{children}</TrackerContext.Provider>;
}

export type BlockRootProps = { ref: React.RefObject<ViewInstance | null>; onLayout: (e: LayoutChangeEvent) => void };

// One per grid segment or bento. The block puts rootProps on its root View,
// which must be a direct child of the scroll content (so its layout y is a
// scroll offset, same as the bento's parallax relies on).
export function ImpressionBlock({ blockKey, children }: { blockKey: string; children: (rootProps: BlockRootProps) => ReactNode }) {
  const ctx = useContext(TrackerContext);
  const ref = useRef<ViewInstance>(null);
  const onLayout = useCallback((e: LayoutChangeEvent) => {
    if (!ctx) return;
    ctx.tracker.setBlockTop(blockKey, e.nativeEvent.layout.y);
    ctx.schedule();
  }, [ctx, blockKey]);
  const block = useMemo(() => ({ blockKey, ref }), [blockKey]);
  return <BlockContext.Provider value={block}>{children({ ref, onLayout })}</BlockContext.Provider>;
}

// Wraps one card. Measured against its block whenever its own layout
// changes (a card above it in the column loaded taller, say). Outside a
// tracked block it renders the card as is.
export function ImpressionCell({ productId, children }: { productId: string; children: ReactNode }) {
  const ctx = useContext(TrackerContext);
  const block = useContext(BlockContext);
  const ref = useRef<ViewInstance>(null);
  const slot = ctx?.slotOf(productId) ?? null;
  const key = block ? `${block.blockKey}:${productId}` : null;

  const onLayout = useCallback(() => {
    const node = ref.current;
    const root = block?.ref.current;
    if (!ctx || !key || !slot || !node || !root) return;
    node.measureLayout(root, (_x, top, _w, height) => {
      ctx.tracker.setCell(key, { blockKey: block.blockKey, top, height, productId, slot });
      ctx.schedule();
    }, () => {});
  }, [ctx, block, key, slot, productId]);

  // Also re-measures when the slot changes (a refresh gives a new feed id)
  // without the card itself moving.
  useEffect(() => { onLayout(); }, [onLayout]);
  useEffect(() => () => { if (ctx && key) ctx.tracker.removeCell(key); }, [ctx, key]);

  if (!ctx || !block) return <>{children}</>;
  return (
    <View ref={ref} onLayout={onLayout} collapsable={false}>
      <FeedSlotProvider value={slot}>{children}</FeedSlotProvider>
    </View>
  );
}
