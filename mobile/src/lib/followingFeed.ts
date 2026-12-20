import { supabase } from '@/lib/supabase';
import { Board, Product } from '@/types';

// The Following feed (#101, migration 057): saves and new boards from the
// people you follow, public boards only, newest first. Blocks and privacy
// are enforced server-side.

type Cover = { product_id: string; image: string; blurhash: string | null; ratio: number | null; name: string | null };

interface FeedRow {
  kind: 'save' | 'board';
  at: string;
  actor_id: string;
  actor_username: string;
  actor_display_name: string | null;
  actor_avatar_url: string | null;
  board_id: string;
  board_name: string;
  product_id: string | null;
  product: Product | null;
  covers: Cover[] | null;
  item_count: number | null;
}

export interface FeedActor { id: string; username: string; name: string; avatarUrl: string | null }

/**
 * What the screen draws. Back-to-back saves by one person to one board
 * collapse into one entry, newest first, so a burst of saving reads as one
 * moment rather than a wall of near-identical rows.
 */
export type FeedEntry =
  | { key: string; kind: 'saves'; at: string; actor: FeedActor; boardId: string; boardName: string; products: Product[] }
  | { key: string; kind: 'board'; at: string; actor: FeedActor; board: Board & { item_count: number } };

export const FEED_PAGE_SIZE = 30;
// Saves further apart than this start a new entry even on the same board.
const GROUP_WINDOW_MS = 6 * 60 * 60 * 1000;

/** One page of raw rows. Throws on error. `cursor` is the last row's `at`. */
export async function fetchFollowingFeed(cursor?: string): Promise<{ rows: FeedRow[]; cursor: string | null }> {
  const { data, error } = await supabase.rpc('following_feed', { p_limit: FEED_PAGE_SIZE, p_before: cursor ?? null });
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as FeedRow[];
  return { rows, cursor: rows.length === FEED_PAGE_SIZE ? rows[rows.length - 1].at : null };
}

function actorOf(r: FeedRow): FeedActor {
  return { id: r.actor_id, username: r.actor_username, name: r.actor_display_name?.trim() || r.actor_username, avatarUrl: r.actor_avatar_url };
}

/** Groups rows (already newest first) into entries. Pure, so pages can be re-grouped as a whole. */
export function groupFeed(rows: FeedRow[]): FeedEntry[] {
  const out: FeedEntry[] = [];
  for (const r of rows) {
    if (r.kind === 'board') {
      out.push({
        key: `board:${r.board_id}`, kind: 'board', at: r.at, actor: actorOf(r),
        board: {
          id: r.board_id, user_id: r.actor_id, name: r.board_name, cover_product_id: null, cover_image_url: null,
          is_public: true, created_at: r.at, item_count: r.item_count ?? 0,
          board_items: (r.covers ?? []).map(c => ({
            product_id: c.product_id,
            product_data: { id: c.product_id, image: c.image, blurhash: c.blurhash, ratio: c.ratio, name: c.name } as unknown as Product,
          })),
        },
      });
      continue;
    }
    if (!r.product) continue;
    const prev = out[out.length - 1];
    if (prev && prev.kind === 'saves' && prev.actor.id === r.actor_id && prev.boardId === r.board_id
        && new Date(prev.at).getTime() - new Date(r.at).getTime() < GROUP_WINDOW_MS
        && !prev.products.some(p => p.id === r.product!.id)) {
      prev.products.push({ ...r.product, id: r.product_id ?? r.product.id });
      continue;
    }
    out.push({
      key: `saves:${r.board_id}:${r.at}`, kind: 'saves', at: r.at, actor: actorOf(r),
      boardId: r.board_id, boardName: r.board_name, products: [{ ...r.product, id: r.product_id ?? r.product.id }],
    });
  }
  return out;
}
