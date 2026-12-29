import { PUBLIC_PROFILE_COLUMNS } from '@/lib/profiles';
import { create } from 'zustand';
import { supabase } from '@/lib/supabase';
import { Product, Share } from '@/types';
import { CONTENT_FILTER_CODE, type SendError } from '@/lib/moderation';

interface ShareState {
  inbox:        Share[];
  unreadCount:  number;
  fetchInbox:   () => Promise<void>;
  /**
   * Returns the first failure, or null. A send fails across a block (048)
   * or when the content filter (049) rejects the note or product text.
   */
  sendShare:    (recipientIds: string[], product: Product, message?: string) => Promise<SendError | null>;
  /** Returns the failure, or null. Same causes as sendShare. */
  sendMessage:  (recipientId: string, body: string) => Promise<SendError | null>;
  markRead:     (shareId: string) => Promise<void>;
}

export const useShareStore = create<ShareState>((set, get) => ({
  inbox:       [],
  unreadCount: 0,

  async fetchInbox() {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;
    const { data } = await supabase
      .from('shares')
      .select(`*, profiles!shares_sender_id_fkey(${PUBLIC_PROFILE_COLUMNS})`)
      .eq('recipient_id', user.id)
      .order('created_at', { ascending: false });
    const inbox = (data ?? []) as Share[];
    set({ inbox, unreadCount: inbox.filter(s => !s.read_at).length });
  },

  async sendShare(recipientIds, product, message) {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user || recipientIds.length === 0) return { message: 'Not signed in' };
    const msg = message?.trim() || null;
    // One insert per recipient: RLS rejects a row sent across a block
    // (migration 048), and in a single multi-row insert that one row would
    // fail the whole share.
    const results = await Promise.all(recipientIds.map(recipientId =>
      supabase.from('shares').insert({
        sender_id:    user.id,
        recipient_id: recipientId,
        product_id:   product.id,
        product_data: product,
        message:      msg,
      }),
    ));
    // A filtered note fails for everyone, so report that ahead of a block.
    const errors = results.flatMap(r => (r.error ? [r.error] : []));
    return errors.find(e => e.code === CONTENT_FILTER_CODE) ?? errors[0] ?? null;
  },

  async sendMessage(recipientId, body) {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user || !body.trim()) return { message: 'Not signed in' };
    const { error } = await supabase.from('shares').insert({
      sender_id:    user.id,
      recipient_id: recipientId,
      product_id:   null,
      product_data: null,
      message:      body.trim(),
    });
    return error ? { code: error.code, message: error.message } : null;
  },

  async markRead(shareId) {
    const wasUnread = get().inbox.some(s => s.id === shareId && !s.read_at);
    if (!wasUnread) return;
    await supabase.from('shares').update({ read_at: new Date().toISOString() }).eq('id', shareId);
    set(state => ({
      inbox:       state.inbox.map(s => s.id === shareId ? { ...s, read_at: new Date().toISOString() } : s),
      unreadCount: Math.max(0, state.unreadCount - 1),
    }));
  },
}));
