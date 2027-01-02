import { useState, useCallback, useEffect, useMemo } from 'react';
import { View, Text, Pressable, StyleSheet, RefreshControl, ActivityIndicator, useWindowDimensions } from 'react-native';
import Animated, { useAnimatedRef, useScrollOffset } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { EDITS } from '@/data/products';
import { useProductsStore } from '@/store/useProductsStore';
import { useBoardStore } from '@/store/useBoardStore';
import { useAuthStore } from '@/store/useAuthStore';
import { fetchFollowedBrands } from '@/lib/social';
import { ProductCard } from '@/components/ProductCard';
import { MasonryGrid } from '@/components/MasonryGrid';
import { EditorialBento, bentoSize } from '@/components/EditorialBento';
import { QuickActionsMenu, QuickAction } from '@/components/QuickActionsMenu';
import { GlassHeader, GLASS_HEADER_HEIGHT } from '@/components/GlassHeader';
import { ScrollEdgeTop } from '@/components/ScrollEdge';
import { useTabBarInset } from '@/components/TabBarInset';
import { webColumn } from '@/components/WebFrame';
import { FollowingFeed } from '@/components/FollowingFeed';
import { BookmarkIcon, CloseIcon } from '@/components/Icons';
import { Product } from '@/types';
import { Colors, Typography, Spacing, DisplayScaling, OneLineHeader } from '@/lib/theme';
import * as haptics from '@/lib/haptics';
import { openSaveSheet } from '@/lib/navigation';
import { BrandCapQueue } from '@/lib/brandCap';
import { newFeedId, FeedSlot, FeedSection } from '@/lib/impressions';
import { useFeedImpressions, FeedImpressionsProvider, ImpressionBlock, ImpressionCell } from '@/components/FeedImpressions';

// A bento block follows each grid segment; segment lengths cycle through
// this list so blocks land every 8–12 cards (docs/design-spec.md §7 Feed)
// without a mechanical beat.
const SEGMENT_LENGTHS = [10, 8, 12, 9, 11];
// Grid cards rendered per page; bentos ride along with their segment.
const PAGE_SIZE = 30;

// Brand order in "Just in" and the "New from [Brand]" edits is shuffled with
// a seed fixed for the app session rather than Math.random(), so the layout
// doesn't reshuffle on every re-render. A new session gets a new mix.
const FEED_SESSION_SEED = Math.floor(Math.random() * 2 ** 31);
const JUST_IN_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;
const JUST_IN_MIN_CANDIDATES = 40;
// "New from [Brand]" is a rare note, not the feed's rhythm: at most this many
// per session, and only for brands with products inside the Just-in window.
const MAX_NEW_FROM = 2;

function seededRank(key: string): number {
  // FNV-1a over seed + key — cheap, stable, well-spread
  let h = 2166136261 ^ FEED_SESSION_SEED;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const brandKey = (p: Product) => p.brand_id ?? p.brand;
const newestFirst = (a: Product, b: Product) => (b.created_at ?? '').localeCompare(a.created_at ?? '');

// "Just in" is personalized: new arrivals from brands the viewer follows
// come first, backfilled with other recent products.
//
// Brands are interleaved, one product per brand per pass. A plain
// newest-first sort let whichever brand was scraped last fill the whole
// edit — intake adds a brand's entire catalog in one go, so its products
// all share essentially the same created_at.
function justInItems(allProducts: Product[], followedBrandIds: Set<string>): Product[] {
  const byNew = [...allProducts].sort(newestFirst);
  // "Recent" relative to the newest product, not the wall clock, so a quiet
  // stretch with no new intakes still shows something.
  const newest = Date.parse(byNew[0]?.created_at ?? '') || Date.now();
  let recent = byNew.filter(p => newest - (Date.parse(p.created_at ?? '') || 0) <= JUST_IN_WINDOW_MS);
  if (recent.length < JUST_IN_MIN_CANDIDATES) recent = byNew.slice(0, 200);

  const groups = new Map<string, Product[]>(); // each brand's products stay newest-first
  for (const p of recent) {
    const key = brandKey(p);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(p);
  }
  const isFollowed = (key: string) => followedBrandIds.has(key);
  const brandKeys = [...groups.keys()].sort((a, b) =>
    Number(isFollowed(b)) - Number(isFollowed(a)) || seededRank(a) - seededRank(b));

  const combined: Product[] = [];
  for (let round = 0; ; round++) {
    let added = false;
    for (const key of brandKeys) {
      const next = groups.get(key)![round];
      if (next) { combined.push(next); added = true; }
    }
    if (!added) break;
  }
  return combined;
}

interface ResolvedEdit { key: string; title: string; items: () => Product[] }

// The queue of mini-edits, in the order bentos use them. "New from [Brand]"
// expands to at most MAX_NEW_FROM brand edits, slotted in between the named
// edits rather than stacked after them.
function resolveEdits(products: Product[], followedBrandIds: Set<string>, size: number): ResolvedEdit[] {
  const named: ResolvedEdit[] = [];
  const newFrom: ResolvedEdit[] = [];
  for (const edit of EDITS) {
    if (edit.kind === 'just-in') {
      named.push({ key: edit.id, title: edit.title, items: () => justInItems(products, followedBrandIds) });
    } else if (edit.kind === 'filter' && edit.filter) {
      named.push({ key: edit.id, title: edit.title, items: () => products.filter(edit.filter!) });
    } else if (edit.kind === 'new-from-brand') {
      const newest = Math.max(0, ...products.map(p => Date.parse(p.created_at ?? '') || 0));
      const byBrand = new Map<string, Product[]>();
      for (const p of products) {
        if (newest - (Date.parse(p.created_at ?? '') || 0) > JUST_IN_WINDOW_MS) continue;
        const key = brandKey(p);
        if (!byBrand.has(key)) byBrand.set(key, []);
        byBrand.get(key)!.push(p);
      }
      const keys = [...byBrand.keys()].sort((a, b) => seededRank(a) - seededRank(b));
      for (const key of keys) {
        if (newFrom.length >= MAX_NEW_FROM) break;
        const items = byBrand.get(key)!;
        if (items.length < size) continue;
        newFrom.push({ key: `${edit.id}-${key}`, title: `${edit.title} ${items[0].brand}`, items: () => [...items].sort(newestFirst) });
      }
    }
  }
  // Just in, a named edit, then alternate: … New from, named, New from …
  const edits: ResolvedEdit[] = named.slice(0, 2);
  const rest = named.slice(2);
  while (rest.length || newFrom.length) {
    if (newFrom.length) edits.push(newFrom.shift()!);
    if (rest.length) edits.push(rest.shift()!);
  }
  return edits;
}

// Impression section for a bento, from its key (bento-${edit.key}).
function bentoSection(key: string): FeedSection {
  if (key === 'bento-just-in') return 'just_in';
  if (key.startsWith('bento-new-from-')) return 'new_from_brand';
  return 'edit';
}

type FeedBlock =
  | { type: 'grid';  key: string; items: Product[] }
  | { type: 'bento'; key: string; title: string; items: Product[] };

// Ranked products cut into grid segments with a bento after each. Nothing
// appears twice: bento picks skip anything already placed, and the grid
// skips anything a bento took. Once the edits run out the grid just continues.
// `size` is picks per bento: more on a wide window (see EditorialBento).
function buildFeed(products: Product[], followedBrandIds: Set<string>, size: number): FeedBlock[] {
  const edits = resolveEdits(products, followedBrandIds, size);
  const used = new Set<string>();
  const blocks: FeedBlock[] = [];
  // Grid cards in ranked order, at most 2 per brand in any 10 (#225).
  const grid = new BrandCapQueue(products, brandKey);

  for (let seg = 0; ; seg++) {
    const length = SEGMENT_LENGTHS[seg % SEGMENT_LENGTHS.length];
    const items: Product[] = [];
    while (items.length < length) {
      const p = grid.take(q => used.has(q.id));
      if (!p) break;
      used.add(p.id);
      items.push(p);
    }
    if (!items.length) break;

    const last = blocks[blocks.length - 1];
    if (last?.type === 'grid') last.items.push(...items);
    else blocks.push({ type: 'grid', key: `grid-${seg}`, items });
    if (items.length < length) break; // out of products; never end on a bento

    while (edits.length) {
      const edit = edits.shift()!;
      const picks = edit.items().filter(p => !used.has(p.id)).slice(0, size);
      if (picks.length < size) continue;
      picks.forEach(p => used.add(p.id));
      blocks.push({ type: 'bento', key: `bento-${edit.key}`, title: edit.title, items: picks });
      break;
    }
  }
  return blocks;
}

export default function FeedScreen() {
  const insets = useSafeAreaInsets();
  const { isProductSaved, fetchBoards } = useBoardStore();
  const { products: allProducts, fetchProducts, notInterestedIds, markNotInterested, loading: productsLoading } = useProductsStore();
  const { user } = useAuthStore();
  const [followedBrandIds, setFollowedBrandIds] = useState<Set<string>>(new Set());
  const [quickActions, setQuickActions] = useState<{ product: Product; anchor: { x: number; y: number } } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [firstFetchDone, setFirstFetchDone] = useState(false);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  // Your edit (the ranked catalog) or Following (#101: what the people you
  // follow save). The masthead is the switch.
  const [view, setView] = useState<FeedView>('edit');
  const scrollRef = useAnimatedRef<Animated.ScrollView>();
  const scrollY = useScrollOffset(scrollRef);

  // Content starts below the floating glass header, then scrolls under it,
  // and ends clear of the floating tab bar and search button.
  const headerInset = insets.top + GLASS_HEADER_HEIGHT;
  const tabBarInset = useTabBarInset();

  // Store order is the ranked feed.
  const feedProducts = useMemo(
    () => allProducts.filter(p => !notInterestedIds.has(p.id)),
    [allProducts, notInterestedIds],
  );
  const size = bentoSize(useWindowDimensions().width);
  const blocks = useMemo(() => buildFeed(feedProducts, followedBrandIds, size), [feedProducts, followedBrandIds, size]);

  // Render whole blocks until PAGE_SIZE-many grid cards are on screen.
  const pagedBlocks = useMemo(() => {
    const out: FeedBlock[] = [];
    let shown = 0;
    for (const block of blocks) {
      if (shown >= visibleCount) break;
      if (block.type === 'grid') {
        const items = block.items.slice(0, visibleCount - shown);
        shown += items.length;
        out.push(items.length === block.items.length ? block : { ...block, items });
      } else {
        out.push(block);
      }
    }
    return out;
  }, [blocks, visibleCount]);
  const totalGridCards = useMemo(
    () => blocks.reduce((n, b) => n + (b.type === 'grid' ? b.items.length : 0), 0),
    [blocks],
  );
  const hasMore = visibleCount < totalGridCards;

  // Impressions (#226): one feed id per fetched feed, and each card's slot
  // in the order the feed lays cards out (rank order; masonry columns
  // shuffle it visually). Stable objects, so cells only re-measure when
  // their slot actually changes.
  const feedId = useMemo(newFeedId, [allProducts]);
  const slots = useMemo(() => {
    const map = new Map<string, FeedSlot>();
    let position = 0;
    for (const block of pagedBlocks) {
      const section = block.type === 'grid' ? 'grid' : bentoSection(block.key);
      for (const p of block.items) map.set(p.id, { feedId, position: position++, section });
    }
    return map;
  }, [pagedBlocks, feedId]);
  const slotOf = useCallback((id: string) => slots.get(id) ?? null, [slots]);
  const impressions = useFeedImpressions(slotOf, headerInset);

  const isLoading = !firstFetchDone || (productsLoading && feedProducts.length === 0);
  const isEmpty = !isLoading && feedProducts.length === 0;

  useEffect(() => {
    fetchProducts().finally(() => setFirstFetchDone(true));
  }, []);
  useEffect(() => {
    if (!user) return;
    fetchFollowedBrands(user.id).then(brands => setFollowedBrandIds(new Set(brands.map(b => b.id))));
  }, [user]);

  function handleScroll(e: any) {
    const { layoutMeasurement, contentOffset, contentSize } = e.nativeEvent;
    impressions.onScroll(contentOffset.y, layoutMeasurement.height);
    if (hasMore && layoutMeasurement.height + contentOffset.y >= contentSize.height - 600) {
      // onScroll fires every frame (parallax needs it); only grow once per render
      setVisibleCount(c => c === visibleCount ? c + PAGE_SIZE : c);
    }
  }

  function handleQuickActions(product: Product, anchor: { x: number; y: number }) {
    setQuickActions({ product, anchor });
  }

  const quickActionsList: QuickAction[] = quickActions ? [
    {
      key: 'save', label: 'Save',
      icon: (color) => <BookmarkIcon color={color} size={18} />,
      onPress: () => { haptics.saveToBoard(); openSaveSheet(quickActions.product); },
    },
    {
      key: 'not-for-me', label: 'Not for me',
      icon: (color) => <CloseIcon color={color} size={14} />,
      onPress: () => { haptics.notForMe(); markNotInterested(quickActions.product); },
    },
  ] : [];

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    // Forced, so a loaded feed gets a fresh draw (rank_products_for_user
    // samples randomly) instead of no-oping; also the retry path for a feed
    // that failed to load initially.
    await Promise.all([fetchBoards(), fetchProducts({ force: true })]);
    setVisibleCount(PAGE_SIZE);
    setRefreshing(false);
  }, []);

  const masthead = <Masthead view={view} onChange={setView} />;

  if (view === 'following') {
    return (
      <View style={styles.root}>
        <FollowingFeed header={masthead} topInset={headerInset} bottomInset={tabBarInset} />
        <ScrollEdgeTop fade={GLASS_HEADER_HEIGHT} />
        <GlassHeader />
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <Animated.ScrollView
        ref={scrollRef}
        showsVerticalScrollIndicator={false}
        scrollsToTop={true}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={Colors.accent} progressViewOffset={headerInset} />}
        contentContainerStyle={[isEmpty ? styles.contentEmpty : { paddingTop: headerInset, paddingBottom: tabBarInset + Spacing[5] }, webColumn()]}
        onScroll={handleScroll}
        onLayout={impressions.onViewportLayout}
        scrollEventThrottle={16}
      >
        {isLoading ? (
          // Quiet first load: no coral spinner, no gray boxes
          <ActivityIndicator color={Colors.textLight} style={styles.firstLoad} />
        ) : isEmpty ? (
          <View style={[styles.empty, { paddingTop: headerInset, paddingBottom: tabBarInset + Spacing[6] }]}>
            <Text {...DisplayScaling} style={styles.emptyTitle} accessibilityRole="header">That's everything, for now</Text>
            <Text style={styles.emptyBody}>New pieces land as brands restock. Pull down to refresh.</Text>
          </View>
        ) : (
          <>
            {/* Masthead: the feed's opening, so the grid doesn't start cold */}
            {masthead}
            {/* Each block is a direct child of the scroll content: bentos read their own y for parallax */}
            <FeedImpressionsProvider value={impressions.value}>
              {pagedBlocks.map(block => (
                <ImpressionBlock key={block.key} blockKey={block.key}>
                  {rootProps => block.type === 'grid' ? (
                    <MasonryGrid
                      rootProps={rootProps}
                      items={block.items}
                      keyExtractor={p => p.id}
                      itemHeight={p => p.ratio}
                      renderItem={p => (
                        <ImpressionCell productId={p.id}>
                          <ProductCard product={p} saved={isProductSaved(p.id)} onSave={openSaveSheet} onQuickActions={handleQuickActions} />
                        </ImpressionCell>
                      )}
                    />
                  ) : (
                    <EditorialBento
                      rootProps={rootProps}
                      title={block.title}
                      products={block.items}
                      scrollY={scrollY}
                      isSaved={isProductSaved}
                      onSave={openSaveSheet}
                      onQuickActions={handleQuickActions}
                    />
                  )}
                </ImpressionBlock>
              ))}
            </FeedImpressionsProvider>

            {hasMore
              ? <ActivityIndicator color={Colors.textLight} style={styles.pageLoad} />
              : <View style={styles.caughtUp}>
                  <View style={styles.caughtUpLine} />
                  <Text style={styles.caughtUpText}>you're all caught up</Text>
                  <View style={styles.caughtUpLine} />
                </View>
            }
          </>
        )}
      </Animated.ScrollView>

      {/* After the scroll view so it draws on top of the content */}
      <ScrollEdgeTop fade={GLASS_HEADER_HEIGHT} />
      <GlassHeader />
      <QuickActionsMenu
        anchor={quickActions?.anchor ?? null}
        actions={quickActionsList}
        onDismiss={() => setQuickActions(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root:   { flex: 1, backgroundColor: Colors.bg },
  contentEmpty: { flexGrow: 1 },
  masthead:      { paddingHorizontal: Spacing.screen, paddingTop: Spacing[4], paddingBottom: Spacing[5] },
  mastheadRow:   { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: Spacing[4], marginBottom: Spacing[5] },
  mastheadTitle: { ...Typography.displayXl, color: Colors.text, marginLeft: -2, flexShrink: 1 },
  mastheadOther: { ...Typography.headline, color: Colors.textLight },
  rule:          { height: StyleSheet.hairlineWidth, backgroundColor: Colors.borderStrong },

  firstLoad: { marginTop: Spacing[6] * 2 },
  pageLoad:  { marginTop: Spacing[3], marginBottom: Spacing[5] },

  // Designed empty state: full-bleed coral, no product imagery (§2, §9).
  // Header sits low and left, in the thumb zone (just above the tab bar),
  // not centered.
  empty: {
    flex:              1,
    justifyContent:    'flex-end',
    backgroundColor:   Colors.accent,
    paddingHorizontal: Spacing.screen,
  },
  emptyTitle: {
    ...Typography.displayXl,
    color:        Colors.bg,
    marginBottom: Spacing[5],
  },
  emptyBody: {
    ...Typography.body,
    color:    Colors.ink,   // warm white body text on coral fails contrast
    maxWidth: 300,
  },

  caughtUp: {
    flexDirection:  'row',
    alignItems:     'center',
    paddingHorizontal: Spacing.screen,
    marginTop:      Spacing[6],
    gap:            Spacing[4],
  },
  caughtUpLine: { flex: 1, height: 0.5, backgroundColor: Colors.border },
  caughtUpText: { ...Typography.label, color: Colors.textMuted },
});

type FeedView = 'edit' | 'following';
const VIEW_TITLES: Record<FeedView, string> = { edit: 'Your edit', following: 'Following' };

// The feed's masthead doubles as its switch (#101): the current view set
// large, the other one small and muted on the same baseline. Tapping the
// small one swaps them. Same idea as the Followers / Following screen.
function Masthead({ view, onChange }: { view: FeedView; onChange: (v: FeedView) => void }) {
  const other: FeedView = view === 'edit' ? 'following' : 'edit';
  return (
    <View style={styles.masthead}>
      <View style={styles.mastheadRow} accessibilityRole="tablist">
        <Text
          {...DisplayScaling}
          {...OneLineHeader}
          style={styles.mastheadTitle}
          accessibilityRole="tab"
          accessibilityState={{ selected: true }}
        >
          {VIEW_TITLES[view]}
        </Text>
        <Pressable
          onPress={() => { haptics.onboardingSelect(); onChange(other); }}
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          accessibilityRole="tab"
          accessibilityState={{ selected: false }}
          accessibilityLabel={VIEW_TITLES[other]}
        >
          <Text {...DisplayScaling} style={styles.mastheadOther}>{VIEW_TITLES[other]}</Text>
        </Pressable>
      </View>
      <View style={styles.rule} />
    </View>
  );
}
