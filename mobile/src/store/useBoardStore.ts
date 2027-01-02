import { PUBLIC_PROFILE_COLUMNS } from '@/lib/profiles';
import { create } from 'zustand';
import { supabase } from '@/lib/supabase';
import { logEvent } from '@/lib/events';
import { Board, BoardItem, Product } from '@/types';

// board_collaborators has two FKs to profiles (invited_by, user_id) — the
// embed must be disambiguated or PostgREST errors (PGRST201) on every query.
const BOARD_SELECT = `*, board_items(product_id, product_data, purchased_at), board_collaborators(*, profiles!board_collaborators_user_id_fkey(${PUBLIC_PROFILE_COLUMNS}))`;

interface BoardState {
  boards:         Board[];
  loading:        boolean;
  fetchBoards:    () => Promise<void>;
  fetchBoardById: (boardId: string) => Promise<Board | null>;
  createBoard:    (name: string, product?: Product, isPublic?: boolean) => Promise<Board | null>;
  /** Owner only (#201). Returns an error message, or null. */
  updateBoard:    (boardId: string, changes: { name?: string; is_public?: boolean }) => Promise<string | null>;
  /** Owner only (#240). Returns an error message, or null. */
  deleteBoard:    (boardId: string) => Promise<string | null>;
  addToBoard:     (boardId: string, product: Product) => Promise<void>;
  removeFromBoard:(boardId: string, productId: string) => Promise<void>;
  setCover:       (boardId: string, productId: string) => Promise<void>;
  setCoverImage:  (boardId: string, imageUrl: string) => Promise<void>;
  markPurchased:   (boardId: string, productId: string) => Promise<void>;
  unmarkPurchased: (boardId: string, productId: string) => Promise<void>;
  isProductSaved: (productId: string) => boolean;
  getBoardItems:  (boardId: string) => Promise<BoardItem[]>;
  getSoldOutIds:  (productIds: string[]) => Promise<Set<string>>;
  /** The Board's public link slug (#230), owner only; null when not shared. */
  getShareSlug:   (boardId: string) => Promise<string | null>;
  /** Owner only. Makes the Board public if it isn't and returns its slug. */
  shareBoard:     (boardId: string) => Promise<{ slug: string | null; error: string | null }>;
  /** Owner only. The link stops working; sharing again makes a new one. */
  stopSharing:    (boardId: string) => Promise<string | null>;
  inviteCollaborator: (boardId: string, userId: string) => Promise<void>;
  removeCollaborator: (boardId: string, userId: string) => Promise<void>;
}

export const useBoardStore = create<BoardState>((set, get) => ({
  boards:  [],
  loading: false,

  async fetchBoards() {
    set({ loading: true });
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) { set({ loading: false }); return; }

    const [owned, collaborating] = await Promise.all([
      supabase.from('boards').select(BOARD_SELECT).eq('user_id', user.id),
      supabase
        .from('board_collaborators')
        .select(`boards(${BOARD_SELECT})`)
        .eq('user_id', user.id),
    ]);
    if (owned.error) console.error('fetchBoards (owned):', owned.error);
    if (collaborating.error) console.error('fetchBoards (collaborating):', collaborating.error);

    const ownedBoards = ((owned.data ?? []) as Board[]).map(b => ({ ...b, isOwner: true }));
    const sharedBoards = ((collaborating.data ?? []) as unknown as { boards: Board }[])
      .map(r => r.boards)
      .filter(Boolean)
      .map(b => ({ ...b, isOwner: false }));

    const boards = [...ownedBoards, ...sharedBoards]
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
    set({ boards, loading: false });
  },

  async fetchBoardById(boardId) {
    const { data: { user } } = await supabase.auth.getUser();
    // The owner's name sits under the Board's title (#228). boards has one FK
    // to profiles (user_id), so this embed needs no hint.
    const { data } = await supabase.from('boards')
      .select(`${BOARD_SELECT}, profiles(username, display_name)`).eq('id', boardId).single();
    if (!data) return null;
    return { ...(data as Board), isOwner: data.user_id === user?.id };
  },

  async createBoard(name, product, isPublic = true) {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return null;
    const { data: board, error } = await supabase
      .from('boards')
      .insert({ user_id: user.id, name, cover_product_id: product?.id ?? null, is_public: isPublic })
      .select()
      .single();
    if (error || !board) return null;
    if (product) {
      logEvent('save', product.id, { boardId: board.id });
      await supabase.from('board_items').insert({
        board_id: board.id, product_id: product.id, product_data: product,
      });
    }
    await get().fetchBoards();
    return board as Board;
  },

  async updateBoard(boardId, changes) {
    const { error } = await supabase.from('boards').update(changes).eq('id', boardId);
    if (error) return error.message;
    set(state => ({ boards: state.boards.map(b => (b.id === boardId ? { ...b, ...changes } : b)) }));
    return null;
  },

  // Owner only (#240; boards_delete RLS is auth.uid() = user_id). The row's
  // delete cascades to board_items and board_collaborators, and the public
  // link stops resolving with it. An uploaded cover photo lives in the
  // public board-covers bucket, so it goes too, and first: its delete policy
  // looks the board up. Optimistic, so the Boards tab drops it at once; a
  // failed delete brings it back with the refetch.
  async deleteBoard(boardId) {
    set(state => ({ boards: state.boards.filter(b => b.id !== boardId) }));

    const covers = await supabase.storage.from('board-covers').list(boardId);
    const paths = (covers.data ?? []).map(f => `${boardId}/${f.name}`);
    if (paths.length) {
      const { error } = await supabase.storage.from('board-covers').remove(paths);
      if (error) console.error('deleteBoard (cover):', error);
    }

    // RLS hides a row it won't let you delete rather than erroring, so ask
    // for the deleted id back: none means nothing was deleted.
    const { data, error } = await supabase.from('boards').delete().eq('id', boardId).select('id');
    if (error || !data?.length) {
      if (paths.length) await supabase.from('boards').update({ cover_image_url: null }).eq('id', boardId);
      await get().fetchBoards();
      return error?.message ?? 'Only the board\'s owner can delete it.';
    }
    return null;
  },

  async addToBoard(boardId, product) {
    // Optimistic: the save-sheet checkmark must fill on tap, not after the
    // upsert + cover-update + refetch round trip resolves.
    const existing = get().boards.find(b => b.id === boardId);
    const needsCover = !!existing && !existing.cover_product_id;
    logEvent('save', product.id, { boardId });

    set(state => ({
      boards: state.boards.map(b => {
        if (b.id !== boardId) return b;
        const items = b.board_items ?? [];
        if (items.some(i => i.product_id === product.id)) return b;
        const optimisticItem = {
          id: `optimistic-${product.id}`, board_id: boardId,
          product_id: product.id, product_data: product,
          purchased_at: null, created_at: new Date().toISOString(),
        };
        return {
          ...b,
          cover_product_id: b.cover_product_id ?? product.id,
          board_items: [...items, optimisticItem],
        };
      }),
    }));

    await supabase.from('board_items').upsert({
      board_id: boardId, product_id: product.id, product_data: product,
    });
    if (needsCover) {
      await supabase.from('boards').update({ cover_product_id: product.id }).eq('id', boardId);
    }
    await get().fetchBoards();
  },

  async removeFromBoard(boardId, productId) {
    const wasCover = get().boards.find(b => b.id === boardId)?.cover_product_id === productId;

    set(state => ({
      boards: state.boards.map(b => b.id === boardId
        ? { ...b, board_items: (b.board_items ?? []).filter(i => i.product_id !== productId) }
        : b),
    }));

    await supabase.from('board_items').delete()
      .eq('board_id', boardId).eq('product_id', productId);
    // The cover is also the Board's lead piece (#228), so the next one is
    // the piece that now shows first: the newest save.
    if (wasCover) {
      const { data } = await supabase.from('board_items')
        .select('product_id').eq('board_id', boardId)
        .order('created_at', { ascending: false }).limit(1);
      await supabase.from('boards')
        .update({ cover_product_id: data?.[0]?.product_id ?? null }).eq('id', boardId);
    }
    await get().fetchBoards();
  },

  // Picking a piece as the cover (and the Board's lead, #228) replaces an
  // uploaded cover photo, which would otherwise keep winning.
  async setCover(boardId, productId) {
    await supabase.from('boards').update({ cover_product_id: productId, cover_image_url: null }).eq('id', boardId);
    await get().fetchBoards();
  },

  async setCoverImage(boardId, imageUrl) {
    await supabase.from('boards').update({ cover_image_url: imageUrl }).eq('id', boardId);
    await get().fetchBoards();
  },

  async markPurchased(boardId, productId) {
    await supabase.from('board_items').update({ purchased_at: new Date().toISOString() })
      .eq('board_id', boardId).eq('product_id', productId);
    await get().fetchBoards();
  },

  async unmarkPurchased(boardId, productId) {
    await supabase.from('board_items').update({ purchased_at: null })
      .eq('board_id', boardId).eq('product_id', productId);
    await get().fetchBoards();
  },

  isProductSaved(productId) {
    return get().boards.some(b =>
      (b.board_items ?? []).some(i => i.product_id === productId),
    );
  },

  async getBoardItems(boardId) {
    const { data } = await supabase
      .from('board_items').select('*').eq('board_id', boardId)
      .order('created_at', { ascending: false });
    return (data ?? []) as BoardItem[];
  },

  // Saved products that are no longer in the live catalog: the brand sold
  // out or took the page down, and the refresh archived the row (#178).
  // products' read policy only returns active rows, so anything asked for
  // and not returned is sold out. A failed read marks nothing: a network
  // blip must never make a whole board look sold out.
  async getSoldOutIds(productIds) {
    const ids = [...new Set(productIds)];
    const active = new Set<string>();
    for (let i = 0; i < ids.length; i += 100) {
      const { data, error } = await supabase.from('products').select('id').in('id', ids.slice(i, i + 100));
      if (error) { console.error('getSoldOutIds:', error); return new Set(); }
      for (const row of data ?? []) active.add(row.id);
    }
    return new Set(ids.filter(id => !active.has(id)));
  },

  // Public Board links (#230, migration 067). The slug lives in
  // board_shares, which only the owner can read; share_board and
  // stop_sharing_board check ownership server-side.
  async getShareSlug(boardId) {
    const { data } = await supabase.from('board_shares').select('share_slug').eq('board_id', boardId).maybeSingle();
    return data?.share_slug ?? null;
  },

  async shareBoard(boardId) {
    const { data, error } = await supabase.rpc('share_board', { p_board_id: boardId });
    if (error || typeof data !== 'string') return { slug: null, error: error?.message ?? 'No link returned' };
    set(state => ({ boards: state.boards.map(b => (b.id === boardId ? { ...b, is_public: true } : b)) }));
    return { slug: data, error: null };
  },

  async stopSharing(boardId) {
    const { error } = await supabase.rpc('stop_sharing_board', { p_board_id: boardId });
    return error ? error.message : null;
  },

  async inviteCollaborator(boardId, userId) {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;
    await supabase.from('board_collaborators').insert({
      board_id: boardId, user_id: userId, invited_by: user.id,
    });
    await get().fetchBoards();
  },

  async removeCollaborator(boardId, userId) {
    await supabase.from('board_collaborators').delete()
      .eq('board_id', boardId).eq('user_id', userId);
    await get().fetchBoards();
  },
}));
