// deno test --allow-env --allow-read mobile/src/lib/
import { assert, assertAlmostEquals, assertEquals } from 'jsr:@std/assert@1';
import {
  arrangeBoard, arrangeRows, leadHeight, safeAspect, sizeRow, BoardRow,
  FALLBACK_ASPECT, SOLO_FRACTION, SOLO_MAX_HEIGHT,
} from './boardLayout.ts';

const ids = (n: number) => Array.from({ length: n }, (_, i) => `p${i}`);
const id = (s: string) => s;
const shape = (rows: BoardRow<string>[]) => rows.map(r => r.kind === 'solo' ? `solo-${r.side}` : 'pair');

Deno.test('an empty Board has no lead and no rows', () => {
  assertEquals(arrangeBoard([], id), { lead: null, rows: [] });
});

Deno.test('rows at every size the issue names', () => {
  assertEquals(shape(arrangeBoard(ids(1), id).rows), []);
  assertEquals(shape(arrangeBoard(ids(2), id).rows), ['solo-right']);
  assertEquals(shape(arrangeBoard(ids(3), id).rows), ['pair']);
  assertEquals(shape(arrangeBoard(ids(5), id).rows), ['solo-right', 'pair', 'solo-left']);
  assertEquals(shape(arrangeBoard(ids(12), id).rows),
    ['solo-right', 'pair', 'solo-left', 'pair', 'solo-right', 'pair', 'pair']);
});

Deno.test('every piece appears exactly once, in order, at any size', () => {
  for (let n = 1; n <= 40; n++) {
    const { lead, rows } = arrangeBoard(ids(n), id);
    const flat = [lead!, ...rows.flatMap(r => r.items)];
    assertEquals(flat, ids(n), `n=${n}`);
  }
});

Deno.test('30 pieces keep alternating and never end on a lone half-row', () => {
  const rows = arrangeBoard(ids(30), id).rows;
  for (let i = 1; i < rows.length - 1; i++) assert(rows[i].kind !== rows[i - 1].kind || i === rows.length - 1, `row ${i}`);
  const sides = rows.filter(r => r.kind === 'solo').map(r => (r as { side: string }).side);
  for (let i = 1; i < sides.length; i++) assert(sides[i] !== sides[i - 1]);
});

Deno.test('the chosen lead leads; the rest keep their order', () => {
  const { lead, rows } = arrangeBoard(ids(5), id, 'p3');
  assertEquals(lead, 'p3');
  assertEquals(rows.flatMap(r => r.items), ['p0', 'p1', 'p2', 'p4']);
});

Deno.test('a lead id that is not on the Board falls back to the first piece', () => {
  assertEquals(arrangeBoard(ids(3), id, 'gone').lead, 'p0');
  assertEquals(arrangeBoard(ids(3), id, null).lead, 'p0');
});

Deno.test('a pair fills the column at one height, keeping each shape', () => {
  const aspects: Record<string, number> = { a: 0.8, b: 1.33 };
  const row = sizeRow({ kind: 'pair', items: ['a', 'b'] }, 342, 8, s => aspects[s]);
  const [pa, pb] = row.pieces;
  assertAlmostEquals(pa.height, pb.height);
  assertAlmostEquals(pa.width + 8 + pb.width, 342);
  assertAlmostEquals(pa.width / pa.height, 0.8);
  assertAlmostEquals(pb.width / pb.height, 1.33);
  assertAlmostEquals(pb.x, pa.width + 8);
});

Deno.test('a solo sits at two-thirds width on its side, keeping its shape', () => {
  const right = sizeRow({ kind: 'solo', side: 'right', items: ['a'] }, 300, 8, () => 0.75);
  assertAlmostEquals(right.pieces[0].width, 300 * SOLO_FRACTION);
  assertAlmostEquals(right.pieces[0].x + right.pieces[0].width, 300);
  assertAlmostEquals(right.pieces[0].width / right.pieces[0].height, 0.75);
  const left = sizeRow({ kind: 'solo', side: 'left', items: ['a'] }, 300, 8, () => 0.75);
  assertEquals(left.pieces[0].x, 0);
});

Deno.test('a very tall solo narrows instead of running on, still uncropped', () => {
  const row = sizeRow({ kind: 'solo', side: 'left', items: ['a'] }, 300, 8, () => 0.3);
  assertAlmostEquals(row.height, 300 * SOLO_MAX_HEIGHT);
  assertAlmostEquals(row.pieces[0].width / row.pieces[0].height, 0.3);
});

Deno.test('bad aspects fall back instead of breaking the layout', () => {
  assertEquals(safeAspect(undefined), FALLBACK_ASPECT);
  assertEquals(safeAspect(0), FALLBACK_ASPECT);
  assertEquals(safeAspect(NaN), FALLBACK_ASPECT);
  assertEquals(safeAspect(1.5), 1.5);
});

Deno.test('the lead keeps a flat-lay whole and only crops extreme shapes', () => {
  assertAlmostEquals(leadHeight(390, 1), 390);          // square hoodie: whole
  assertAlmostEquals(leadHeight(390, 0.8), 390 * 1.25); // 4:5 product shot: whole
  assertAlmostEquals(leadHeight(390, 0.5), 390 * 1.25); // very tall model shot: crops
  assertAlmostEquals(leadHeight(390, 2), 390 * 0.8);    // wide shot: crops
});

Deno.test('with an uploaded cover leading, every piece goes into the rows', () => {
  assertEquals(arrangeRows(ids(3)).flatMap(r => r.items), ids(3));
  assertEquals(shape(arrangeRows(ids(3))), ['solo-right', 'pair']);
  assertEquals(arrangeRows([]), []);
});
