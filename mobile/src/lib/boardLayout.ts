// The editorial Board layout (#228, docs/design-spec.md §7 Boards), as pure
// functions with no React Native imports so the public web page (#230) can
// reuse them and `deno test` can run them (boardLayout_test.ts).
//
// The shape ("Cover story"): one lead piece that dominates, then a rhythm
// that alternates a single piece at two-thirds width, switching sides, with
// a pair set at one shared height. Every body image keeps its own shape:
// sizes come from each image's aspect ratio, so nothing is cropped or
// letterboxed. The lead crops only past 5:4 or 4:5 (leadHeight).
//
// Pieces come in save order, newest first; there is no manual ordering
// (Sam, 2026-12-28). The owner picks the lead, which is the Board's cover.

export type BoardRow<T> =
  | { kind: 'solo'; side: 'left' | 'right'; items: [T] }
  | { kind: 'pair'; items: [T, T] };

export type BoardArrangement<T> = { lead: T | null; rows: BoardRow<T>[] };

export type SizedPiece<T> = { item: T; x: number; width: number; height: number };
export type SizedRow<T> = { pieces: SizedPiece<T>[]; height: number };

// A single piece takes this share of the column, leaving open space beside
// it (where a note from #229 can sit).
export const SOLO_FRACTION = 0.66;
// A very tall single image would run on for screens; past this height (as a
// share of the column width) it narrows instead. Still never cropped.
export const SOLO_MAX_HEIGHT = 1.2;
// The lead's frame follows its own image between these heights (as a share
// of its width), so a square flat-lay shows whole, sleeves and all, and only
// a very tall or very wide photo crops to the nearest bound.
export const LEAD_MIN_RATIO = 0.8;
export const LEAD_MAX_RATIO = 1.25;
// Used when an image's shape is unknown or nonsense.
export const FALLBACK_ASPECT = 0.8;

/**
 * Splits pieces (newest first) into the lead and the rows below it. The lead is the
 * piece whose id is leadId, or the first piece when leadId names none of
 * them. The rest keep their order.
 *
 * Rows alternate solo, pair, solo, pair. A solo slot with exactly two pieces
 * left takes them as a pair, and a pair slot with one left becomes a solo,
 * so a Board never ends on a stranded half-row.
 */
export function arrangeBoard<T>(items: T[], idOf: (item: T) => string, leadId?: string | null): BoardArrangement<T> {
  if (items.length === 0) return { lead: null, rows: [] };
  const leadIndex = Math.max(0, leadId ? items.findIndex(i => idOf(i) === leadId) : 0);
  const lead = items[leadIndex];
  return { lead, rows: arrangeRows(items.filter((_, i) => i !== leadIndex)) };
}

/**
 * The rows alone, for when the lead isn't one of the pieces (an uploaded
 * cover photo leads instead).
 */
export function arrangeRows<T>(rest: T[]): BoardRow<T>[] {
  const rows: BoardRow<T>[] = [];
  let side: 'left' | 'right' = 'right';
  let slot = 0;
  let i = 0;
  while (i < rest.length) {
    const left = rest.length - i;
    const wantsSolo = slot % 2 === 0 ? left !== 2 : left === 1;
    if (wantsSolo) {
      rows.push({ kind: 'solo', side, items: [rest[i]] });
      side = side === 'right' ? 'left' : 'right';
      i += 1;
    } else {
      rows.push({ kind: 'pair', items: [rest[i], rest[i + 1]] });
      i += 2;
    }
    slot += 1;
  }
  return rows;
}

/** Width over height, with a safe fallback. */
export function safeAspect(aspect: number | null | undefined): number {
  return aspect && Number.isFinite(aspect) && aspect > 0.1 && aspect < 10 ? aspect : FALLBACK_ASPECT;
}

/**
 * Places one row's pieces in a column `width` wide. aspectOf gives each
 * image's width / height. A pair shares one height, solved so the two fill
 * the column exactly with `gap` between them.
 */
export function sizeRow<T>(row: BoardRow<T>, width: number, gap: number, aspectOf: (item: T) => number): SizedRow<T> {
  if (row.kind === 'solo') {
    const [item] = row.items;
    const aspect = safeAspect(aspectOf(item));
    let w = width * SOLO_FRACTION;
    let h = w / aspect;
    if (h > width * SOLO_MAX_HEIGHT) {
      h = width * SOLO_MAX_HEIGHT;
      w = h * aspect;
    }
    const x = row.side === 'left' ? 0 : width - w;
    return { pieces: [{ item, x, width: w, height: h }], height: h };
  }
  const [a, b] = row.items;
  const aa = safeAspect(aspectOf(a));
  const ab = safeAspect(aspectOf(b));
  const h = (width - gap) / (aa + ab);
  const wa = aa * h;
  return {
    pieces: [
      { item: a, x: 0, width: wa, height: h },
      { item: b, x: wa + gap, width: width - gap - wa, height: h },
    ],
    height: h,
  };
}

/** The lead's frame height for a given width and image aspect (width / height). */
export function leadHeight(width: number, aspect: number | null | undefined): number {
  const ratio = 1 / safeAspect(aspect);
  return width * Math.min(LEAD_MAX_RATIO, Math.max(LEAD_MIN_RATIO, ratio));
}
