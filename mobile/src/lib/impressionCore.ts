// The parts of impression and event logging that don't touch React Native,
// so they run under `deno test` (impressionCore_test.ts) against the real
// supabase-js client with a stub fetch. See lib/impressions.ts for the app
// wiring and supabase/migrations/063_impressions_dwell.sql for the table.

export type FeedSection = 'grid' | 'just_in' | 'edit' | 'new_from_brand' | 'following';

// Where a card sat in the feed that showed it. Carried on the impression
// and on any open / save / click-out that starts from that card.
export type FeedSlot = { feedId: string; position: number; section: FeedSection };

export type ImpressionRow = { feed_id: string; product_id: string; position: number; section: FeedSection };

export function impressionRow(productId: string, slot: FeedSlot): ImpressionRow {
  return {
    feed_id:    slot.feedId,
    product_id: productId,
    // smallint column; a feed is a few hundred cards, so this never clamps
    position:   Math.max(0, Math.min(32767, Math.round(slot.position))),
    section:    slot.section,
  };
}

// ---------------------------------------------------------------------------
// Sending

// Just the slice of supabase-js used here, so tests can pass the real client.
type Insertable = { from(table: string): { insert(rows: object[]): PromiseLike<{ error: { message: string } | null }> } };

// Awaited on purpose: a supabase-js builder only sends its request once it's
// awaited or then'd. #215 was a builder that was built and never sent.
// Throws on error so callers decide whether to retry.
export async function insertRows(client: Insertable, table: string, rows: object[]): Promise<void> {
  if (!rows.length) return;
  const { error } = await client.from(table).insert(rows);
  if (error) throw new Error(`${table} insert failed: ${error.message}`);
}

// ---------------------------------------------------------------------------
// Batching

export interface Batcher<T> {
  add(row: T): void;
  // Sends everything queued, one insert per maxBatch rows. Resolves once the
  // requests have finished; never rejects. A failed batch goes back on the
  // front of the queue for the next flush.
  flush(): Promise<void>;
  size(): number;
}

export function createBatcher<T>({
  send, maxBatch = 200, maxQueued = 2000, onError,
}: {
  send: (rows: T[]) => Promise<void>;
  maxBatch?: number;
  // Offline for a long time: keep the newest rows rather than grow forever.
  maxQueued?: number;
  onError?: (e: unknown) => void;
}): Batcher<T> {
  let queue: T[] = [];
  let inflight: Promise<void> | null = null;

  async function drain() {
    while (queue.length) {
      const batch = queue.splice(0, maxBatch);
      try {
        await send(batch);
      } catch (e) {
        queue = [...batch, ...queue].slice(-maxQueued);
        onError?.(e);
        return; // try again on the next flush, not in a tight loop
      }
    }
  }

  return {
    add(row) {
      queue.push(row);
      if (queue.length > maxQueued) queue.splice(0, queue.length - maxQueued);
    },
    flush() {
      if (!inflight) inflight = drain().finally(() => { inflight = null; });
      return inflight;
    },
    size: () => queue.length,
  };
}

// ---------------------------------------------------------------------------
// Visibility

// A card counts as shown once at least half of it has been inside the
// viewport for MIN_VISIBLE_MS without a break, once per feed load.
export const MIN_VISIBLE_MS = 500;
export const MIN_VISIBLE_FRACTION = 0.5;

// Positions are in scroll-content coordinates: blockTop is where the block
// (a grid segment or a bento) sits in the scroll content, top/height are the
// card's place inside that block. Kept apart because blocks move when an
// image above them loads, while a card's place inside its block doesn't.
type Cell = { blockKey: string; top: number; height: number; productId: string; slot: FeedSlot };

export interface VisibilityTracker {
  setBlockTop(blockKey: string, top: number): void;
  setCell(key: string, cell: Cell): void;
  removeCell(key: string): void;
  // The visible band of scroll content, e.g. [offset + header, offset + height].
  setViewport(top: number, bottom: number): void;
  // Records cards that have now been visible long enough. Returns the time
  // of the next card that will qualify, or null if none is pending, so the
  // caller can schedule one more check after scrolling stops.
  evaluate(now: number): number | null;
  reset(): void;
}

export function createVisibilityTracker(onShown: (productId: string, slot: FeedSlot) => void): VisibilityTracker {
  const blockTops = new Map<string, number>();
  const cells = new Map<string, Cell>();
  const visibleSince = new Map<string, number>();
  const logged = new Set<string>(); // feedId:productId
  let viewTop = 0;
  let viewBottom = 0;

  return {
    setBlockTop: (k, top) => { blockTops.set(k, top); },
    setCell: (k, cell) => { cells.set(k, cell); },
    removeCell: (k) => { cells.delete(k); visibleSince.delete(k); },
    setViewport: (top, bottom) => { viewTop = top; viewBottom = bottom; },
    reset: () => { visibleSince.clear(); logged.clear(); },
    evaluate(now) {
      let next: number | null = null;
      for (const [key, cell] of cells) {
        const dedupe = `${cell.slot.feedId}:${cell.productId}`;
        if (logged.has(dedupe)) continue;
        const blockTop = blockTops.get(cell.blockKey);
        if (blockTop == null || cell.height <= 0) continue;
        const top = blockTop + cell.top;
        const overlap = Math.min(top + cell.height, viewBottom) - Math.max(top, viewTop);
        if (overlap / cell.height < MIN_VISIBLE_FRACTION) { visibleSince.delete(key); continue; }
        const since = visibleSince.get(key) ?? now;
        visibleSince.set(key, since);
        if (now - since >= MIN_VISIBLE_MS) {
          logged.add(dedupe);
          visibleSince.delete(key);
          onShown(cell.productId, cell.slot);
        } else {
          const due = since + MIN_VISIBLE_MS;
          next = next == null ? due : Math.min(next, due);
        }
      }
      return next;
    },
  };
}

// ---------------------------------------------------------------------------
// Dwell

// Time a product page is open and the app is in the foreground. Background
// time doesn't count; each foreground stretch is sent as its own dwell row
// when it ends (page closed or app backgrounded), so a page left open when
// the app is killed still has its time logged.
export const MIN_DWELL_MS = 250;
export const MAX_DWELL_MS = 30 * 60 * 1000;

export function createDwellTimer(now: () => number, send: (ms: number) => void) {
  let since: number | null = now();
  return {
    pause() {
      if (since == null) return;
      const ms = now() - since;
      since = null;
      if (ms >= MIN_DWELL_MS) send(Math.min(ms, MAX_DWELL_MS));
    },
    resume() { if (since == null) since = now(); },
  };
}
