import { supabase } from '@/lib/supabase';
import { Board, Product } from '@/types';

// Public user profiles (#99): one RPC (migration 051) returns the person,
// their counts and their public boards with up to four cover images each.
// When either person has blocked the other the boards come back empty.

export interface PublicProfileBoard extends Board {
  item_count: number;
}

export interface PublicProfile {
  profile: {
    id: string;
    username: string;
    display_name: string | null;
    avatar_url: string | null;
    bio: string | null;
    created_at: string;
  };
  is_self: boolean;
  /** The signed-in user has blocked them. */
  blocked_by_me: boolean;
  /** They have blocked the signed-in user. Shown only as "not available". */
  unavailable: boolean;
  can_message: boolean;
  /** Returned for #100 (follow); not shown yet. */
  follower_count: number;
  following_count: number;
  board_count: number;
  saved_count: number;
  boards: PublicProfileBoard[];
}

type Cover = { product_id: string; image: string; blurhash: string | null; ratio: number | null; name: string | null };
type RawBoard = {
  id: string; name: string; cover_product_id: string | null; cover_image_url: string | null;
  created_at: string; item_count: number; covers: Cover[];
};

/** Null when there is no such user; throws on a network or server error. */
export async function fetchPublicProfile(userId: string): Promise<PublicProfile | null> {
  const { data, error } = await supabase.rpc('public_profile', { p_user_id: userId });
  if (error) throw new Error(error.message);
  if (!data) return null;
  const raw = data as Omit<PublicProfile, 'boards'> & { boards: RawBoard[] };
  return {
    ...raw,
    // Shape each board like the app's Board, so BoardBento builds its cover
    // the same way it does on the Boards tab.
    boards: raw.boards.map(b => ({
      id: b.id,
      user_id: raw.profile.id,
      name: b.name,
      cover_product_id: b.cover_product_id,
      cover_image_url: b.cover_image_url,
      is_public: true,
      created_at: b.created_at,
      item_count: b.item_count,
      board_items: b.covers.map(c => ({
        product_id: c.product_id,
        product_data: {
          id: c.product_id, image: c.image, blurhash: c.blurhash, ratio: c.ratio, name: c.name,
        } as unknown as Product,
      })),
    })),
  };
}
