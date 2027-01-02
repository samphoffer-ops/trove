import { ReactElement, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, Pressable, StyleSheet, FlatList, ActivityIndicator, RefreshControl, ScrollView, useWindowDimensions, type ListViewToken } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { Image } from 'expo-image';
import { supabase } from '@/lib/supabase';
import { fetchFollowingFeed, groupFeed, FeedEntry, FeedActor } from '@/lib/followingFeed';
import { BoardBento } from '@/components/BoardBento';
import { productPlaceholder } from '@/lib/placeholder';
import { openProduct } from '@/lib/navigation';
import { logImpression, newFeedId, noteSlot, FeedSlot } from '@/lib/impressions';
import { MIN_VISIBLE_FRACTION, MIN_VISIBLE_MS } from '@/lib/impressionCore';
import { usePriceFormatter } from '@/store/useCurrencyStore';
import { Colors, Radius, Typography, Spacing, DisplayScaling, Animation } from '@/lib/theme';
import { Product } from '@/types';

// The Following feed (#101): saves and new boards from people you follow,
// newest first. One column of entries, each led by its imagery: a person's
// burst of saves to one board is one entry (a single piece large, several
// side by side at their own proportions), and a new board shows its bento
// cover. Product photos are framed with contentFit="contain" at their own
// ratio, never cropped. Empty states are full-bleed coral like the main
// feed's (spec §2: no product imagery on coral).

const STRIP_HEIGHT = 240;
const AVATAR = 32;

function timeAgo(iso: string) {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)}d`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/** height / width, as stored on products; 1.25 (4:5) when unknown. */
const ratioOf = (p: Product) => (p.ratio && p.ratio > 0 ? p.ratio : 1.25);

// Same rule as the main feed (#226): half on screen for half a second.
const VIEWABILITY = { itemVisiblePercentThreshold: MIN_VISIBLE_FRACTION * 100, minimumViewTime: MIN_VISIBLE_MS };

export function FollowingFeed({ header, topInset = 0, bottomInset = 0 }: { header?: ReactElement; topInset?: number; bottomInset?: number }) {
  const [rows, setRows] = useState<Parameters<typeof groupFeed>[0]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [followsAnyone, setFollowsAnyone] = useState(true);
  const request = useRef(0);
  // One feed id per load (#226); pages from loadMore share it, positions
  // carry on from the page before.
  const feedId = useRef(newFeedId());
  const logged = useRef(new Set<string>());

  const load = useCallback(async () => {
    const n = ++request.current;
    try {
      const [{ rows: page, cursor: next }, me] = await Promise.all([
        fetchFollowingFeed(),
        supabase.auth.getSession().then(r => r.data.session?.user.id ?? null),
      ]);
      if (n !== request.current) return;
      feedId.current = newFeedId();
      setRows(page);
      setCursor(next);
      setState('ready');
      if (page.length === 0 && me) {
        const { count } = await supabase.from('follows').select('id', { count: 'exact', head: true }).eq('follower_id', me);
        if (n === request.current) setFollowsAnyone((count ?? 0) > 0);
      }
    } catch {
      if (n === request.current) setState(s => (s === 'ready' ? s : 'error'));
    }
  }, []);

  useEffect(() => { load(); }, [load]);
  // Back from a profile you just followed (or a board you made private):
  // reload quietly rather than show a stale feed.
  const mounted = useRef(false);
  useFocusEffect(useCallback(() => {
    if (mounted.current) load();
    mounted.current = true;
  }, [load]));

  async function refresh() {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }

  async function loadMore() {
    if (!cursor || loadingMore || state !== 'ready') return;
    const n = request.current;
    setLoadingMore(true);
    try {
      const { rows: page, cursor: next } = await fetchFollowingFeed(cursor);
      if (n !== request.current) return;
      setRows(prev => [...prev, ...page]);
      setCursor(next);
    } catch {
      // Keeps what's shown; reaching the end again retries.
    } finally {
      setLoadingMore(false);
    }
  }

  const entries = useMemo(() => groupFeed(rows), [rows]);
  const isEmpty = state === 'ready' && entries.length === 0;

  // Each product's slot: position counts pieces, in feed order.
  const slots = useMemo(() => {
    const map = new Map<string, FeedSlot>();
    let position = 0;
    for (const e of entries) {
      if (e.kind === 'board') continue;
      for (const p of e.products) {
        if (!map.has(p.id)) map.set(p.id, { feedId: feedId.current, position: position++, section: 'following' });
      }
    }
    return map;
  }, [entries]);
  const slotOf = useCallback((id: string) => slots.get(id) ?? null, [slots]);

  // A strip scrolls sideways, so only the pieces that start on screen count.
  const { width } = useWindowDimensions();
  const latest = useRef({ slotOf, width });
  latest.current = { slotOf, width };
  const onViewableItemsChanged = useRef(({ changed }: { changed: ListViewToken[] }) => {
    const { slotOf, width } = latest.current;
    for (const token of changed) {
      const entry = token.item as FeedEntry;
      if (!token.isViewable || entry.kind === 'board') continue;
      let x = Spacing.screen;
      for (const p of entry.products) {
        if (x >= width) break;
        x += (entry.products.length === 1 ? width : STRIP_HEIGHT / ratioOf(p)) + Spacing.gutter;
        const slot = slotOf(p.id);
        const key = slot && `${slot.feedId}:${p.id}`;
        if (!slot || !key || logged.current.has(key)) continue;
        logged.current.add(key);
        logImpression(p.id, slot);
      }
    }
  }).current;

  if (isEmpty || state === 'error') {
    return (
      <ScrollView
        contentContainerStyle={[styles.emptyScroll, { paddingTop: topInset }]}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={Colors.ink} />}
      >
        {header}
        <View style={[styles.empty, { paddingBottom: bottomInset + Spacing[6] }]}>
          <Text {...DisplayScaling} style={styles.emptyTitle} accessibilityRole="header">
            {state === 'error' ? 'Couldn\'t load' : followsAnyone ? 'Quiet, for now' : 'Find your people'}
          </Text>
          <Text style={styles.emptyBody}>
            {state === 'error'
              ? 'Check your connection, then pull down to try again.'
              : followsAnyone
                ? 'When the people you follow save something or start a board, it shows up here.'
                : 'Follow people from their profile, and what they save shows up here.'}
          </Text>
          {state !== 'error' && !followsAnyone && (
            <Pressable style={styles.emptyBtn} onPress={() => router.navigate('/(tabs)/search')} accessibilityRole="button">
              <Text style={styles.emptyBtnText}>Search for people</Text>
            </Pressable>
          )}
        </View>
      </ScrollView>
    );
  }

  return (
    <FlatList
      data={entries}
      keyExtractor={e => e.key}
      ListHeaderComponent={header}
      contentContainerStyle={{ paddingTop: topInset, paddingBottom: bottomInset + Spacing[6] }}
      renderItem={({ item }) => <Entry entry={item} slotOf={slotOf} />}
      viewabilityConfig={VIEWABILITY}
      onViewableItemsChanged={onViewableItemsChanged}
      ItemSeparatorComponent={() => <View style={styles.separator} />}
      onEndReached={loadMore}
      onEndReachedThreshold={0.6}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} progressViewOffset={topInset} />}
      showsVerticalScrollIndicator={false}
      ListEmptyComponent={<ActivityIndicator style={styles.firstLoad} color={Colors.accent} />}
      ListFooterComponent={loadingMore ? <ActivityIndicator style={styles.more} color={Colors.textMuted} /> : undefined}
    />
  );
}

function Byline({ actor, action, target, onTarget, at }: { actor: FeedActor; action: string; target?: string; onTarget?: () => void; at: string }) {
  return (
    <View style={styles.byline}>
      <Pressable onPress={() => router.push(`/user/${actor.id}`)} style={styles.avatar} accessibilityRole="button" accessibilityLabel={`${actor.name}'s profile`}>
        {actor.avatarUrl ? (
          <Image source={{ uri: actor.avatarUrl }} style={StyleSheet.absoluteFill} contentFit="cover" transition={Animation.micro} />
        ) : (
          <Text style={styles.avatarText}>{actor.name[0]?.toUpperCase() ?? '?'}</Text>
        )}
      </Pressable>
      <Text style={styles.bylineText} numberOfLines={2}>
        <Text style={styles.bylineName} onPress={() => router.push(`/user/${actor.id}`)}>{actor.name}</Text>
        {` ${action}`}
        {target ? <Text style={styles.bylineName} onPress={onTarget}>{` ${target}`}</Text> : null}
      </Text>
      <Text style={styles.time}>{timeAgo(at)}</Text>
    </View>
  );
}

function Entry({ entry, slotOf }: { entry: FeedEntry; slotOf: (id: string) => FeedSlot | null }) {
  const formatPrice = usePriceFormatter();

  if (entry.kind === 'board') {
    const b = entry.board;
    return (
      <View style={styles.entry}>
        <Byline actor={entry.actor} action="started a board" at={entry.at} />
        <Pressable onPress={() => router.push(`/board/${b.id}`)} accessibilityRole="button" accessibilityLabel={`${b.name}, ${b.item_count} pieces`}>
          <BoardBento board={b} />
          <View style={styles.boardInfo}>
            <Text style={styles.boardName} numberOfLines={1}>{b.name}</Text>
            <Text style={styles.meta}>{b.item_count} {b.item_count === 1 ? 'piece' : 'pieces'}</Text>
          </View>
        </Pressable>
      </View>
    );
  }

  const openBoard = () => router.push(`/board/${entry.boardId}`);
  const [first] = entry.products;
  return (
    <View style={styles.entry}>
      <Byline
        actor={entry.actor}
        action={entry.products.length === 1 ? 'saved to' : `saved ${entry.products.length} to`}
        target={entry.boardName}
        onTarget={openBoard}
        at={entry.at}
      />
      {entry.products.length === 1 ? (
        <Piece product={first} slot={slotOf(first.id)} style={[styles.single, { aspectRatio: 1 / ratioOf(first) }]} label={formatPrice(first)} />
      ) : (
        // Runs edge to edge, so the next piece peeks in at the screen's edge.
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.stripScroll} contentContainerStyle={styles.strip} scrollsToTop={false}>
          {entry.products.map(p => (
            <Piece key={p.id} product={p} slot={slotOf(p.id)} style={{ height: STRIP_HEIGHT, width: STRIP_HEIGHT / ratioOf(p) }} label={formatPrice(p)} />
          ))}
        </ScrollView>
      )}
    </View>
  );
}

function Piece({ product, slot, style, label }: { product: Product; slot: FeedSlot | null; style: object; label: string }) {
  return (
    <Pressable onPress={() => { noteSlot(product.id, slot); openProduct(product.id); }} accessibilityRole="button" accessibilityLabel={`${product.brand} ${product.name}`}>
      <View style={[styles.frame, style]}>
        <Image
          source={{ uri: product.image }}
          placeholder={productPlaceholder(product.blurhash, product.ratio)}
          placeholderContentFit="cover"
          style={StyleSheet.absoluteFill}
          contentFit="contain"
          transition={Animation.micro}
        />
      </View>
      <View style={styles.pieceInfo}>
        <Text style={styles.brand} numberOfLines={1}>{product.brand}</Text>
        <Text style={styles.price} numberOfLines={1}>{label}</Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  separator:  { height: StyleSheet.hairlineWidth, backgroundColor: Colors.border, marginVertical: Spacing[6], marginHorizontal: Spacing.screen },
  entry:      { gap: Spacing[4], paddingHorizontal: Spacing.screen },

  byline:     { flexDirection: 'row', alignItems: 'center', gap: Spacing[3] },
  avatar:     { width: AVATAR, height: AVATAR, borderRadius: AVATAR / 2, backgroundColor: Colors.accent, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  avatarText: { ...Typography.label, color: Colors.text },
  bylineText: { ...Typography.caption, color: Colors.textMuted, flex: 1 },
  bylineName: { ...Typography.caption, fontWeight: '600', color: Colors.text },
  time:       { ...Typography.caption, color: Colors.textMuted },

  frame:      { borderRadius: Radius.card, overflow: 'hidden', backgroundColor: Colors.stoneSoft },
  single:     { width: '100%' },
  stripScroll:{ marginHorizontal: -Spacing.screen },
  strip:      { gap: Spacing.gutter, paddingHorizontal: Spacing.screen },
  pieceInfo:  { flexDirection: 'row', justifyContent: 'space-between', gap: Spacing[3], paddingTop: Spacing[2] },
  brand:      { ...Typography.label, color: Colors.accentBlue, flexShrink: 1 },
  price:      { ...Typography.price, color: Colors.textMuted },

  boardInfo:  { paddingTop: Spacing[3], gap: 2 },
  boardName:  { ...Typography.headline, color: Colors.text },
  meta:       { ...Typography.caption, color: Colors.textMuted },

  firstLoad:  { marginTop: Spacing[6] * 2 },
  more:       { paddingVertical: Spacing[5] },

  // Same designed empty state as the main feed: full-bleed coral, header
  // low and left in the thumb zone.
  emptyScroll:{ flexGrow: 1 },
  empty:      { flex: 1, justifyContent: 'flex-end', backgroundColor: Colors.accent, paddingHorizontal: Spacing.screen },
  emptyTitle: { ...Typography.displayXl, color: Colors.bg, marginBottom: Spacing[5] },
  emptyBody:  { ...Typography.body, color: Colors.ink, maxWidth: 300 },
  emptyBtn:   { marginTop: Spacing[6], alignSelf: 'flex-start', backgroundColor: Colors.bg, borderRadius: Radius.full, paddingVertical: Spacing[4], paddingHorizontal: Spacing[6] },
  emptyBtnText: { ...Typography.cardTitle, color: Colors.text },
});
