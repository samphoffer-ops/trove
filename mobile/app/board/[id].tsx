import { useEffect, useState, useCallback } from 'react';
import { View, Text, ScrollView, Pressable, StyleSheet, ActionSheetIOS, Platform } from 'react-native';
import { useLocalSearchParams, useFocusEffect, router } from 'expo-router';
import { Image } from 'expo-image';
import { productPlaceholder } from '@/lib/placeholder';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuthStore } from '@/store/useAuthStore';
import { usePriceFormatter, useCountry, useCurrencyStore } from '@/store/useCurrencyStore';
import { formatMoney } from '@/lib/currency';
import { useBoardStore } from '@/store/useBoardStore';
import { ActionSheet } from '@/components/ActionSheet';
import { ChevronLeftIcon, DotsIcon, CameraIcon, CheckIcon } from '@/components/Icons';
import { Colors, Radius, Typography, Spacing, Animation, DisplayScaling } from '@/lib/theme';
import { Board, BoardItem, Product } from '@/types';
import { WebFrame } from '@/components/WebFrame';
import { MasonryGrid } from '@/components/MasonryGrid';
import { goBack, openProduct } from '@/lib/navigation';
import { pickAndUploadImage } from '@/lib/uploadImage';
import { notify } from '@/lib/alerts';
import * as haptics from '@/lib/haptics';

export default function BoardDetail() {
  const { id }  = useLocalSearchParams<{ id: string }>();
  const insets  = useSafeAreaInsets();
  const { user } = useAuthStore();
  const formatPrice = usePriceFormatter();
  const { currency } = useCountry();
  const rates = useCurrencyStore(s => s.rates);
  const { fetchBoardById, getBoardItems, getSoldOutIds, setCoverImage, removeFromBoard, markPurchased, unmarkPurchased } = useBoardStore();
  const [board,      setBoard]      = useState<Board | null>(null);
  const [items,      setItems]      = useState<BoardItem[]>([]);
  const [soldOut,    setSoldOut]    = useState<Set<string>>(() => new Set());
  const [menuItem,   setMenuItem]   = useState<BoardItem | null>(null);
  const [soldOutItem, setSoldOutItem] = useState<BoardItem | null>(null);
  const [uploadingCover, setUploadingCover] = useState(false);

  const load = useCallback(() => {
    if (!id) return;
    fetchBoardById(id).then(setBoard);
    getBoardItems(id).then(next => {
      setItems(next);
      getSoldOutIds(next.map(i => i.product_id)).then(setSoldOut);
    });
  }, [id]);

  useEffect(load, [load]);
  useFocusEffect(load);

  if (!board) return null;

  // Summed in the shopper's currency — each item's real price there when the
  // store publishes one, else converted from USD. No rate loaded yet → USD.
  const totalCurrency = currency === 'USD' || rates[currency] ? currency : 'USD';
  // Sold-out pieces can't be bought, so they don't count toward the total.
  const total = items.filter(i => !soldOut.has(i.product_id)).reduce((n, i) =>
    n + (i.product_data.prices?.[totalCurrency] ?? i.product_data.price * (rates[totalCurrency] ?? 1)), 0);
  const collaborators = board.board_collaborators ?? [];
  // Must match the editor-role boundary the backend actually enforces
  // (board-cover storage policies, board_items insert/delete) — a viewer
  // collaborator seeing these controls would just hit a permission error.
  const canEdit = board.isOwner || collaborators.some(c => c.user_id === user?.id && c.role === 'editor');

  async function changeCoverImage() {
    if (!board) return;
    setUploadingCover(true);
    const { url, error } = await pickAndUploadImage('board-covers', board.id, 'cover');
    if (error) notify('Couldn\'t update cover', error);
    else if (url) await setCoverImage(board.id, url);
    setUploadingCover(false);
    load();
  }

  function openItemMenu(item: BoardItem) {
    haptics.quickActionsOpen();
    const purchasedLabel = item.purchased_at ? 'Unmark as purchased' : 'Mark as purchased';
    if (Platform.OS === 'ios') {
      ActionSheetIOS.showActionSheetWithOptions(
        { options: [purchasedLabel, 'Remove from board', 'Cancel'], destructiveButtonIndex: 1, cancelButtonIndex: 2 },
        async btn => {
          if (btn === 0) {
            if (item.purchased_at) await unmarkPurchased(id!, item.product_id);
            else await markPurchased(id!, item.product_id);
            load();
          }
          if (btn === 1) await remove(item);
        },
      );
    } else {
      setMenuItem(item);
    }
  }

  // Optimistic: the tile goes on tap, not after the delete and the boards
  // refetch behind it. The reload after settles it either way, so a failed
  // delete brings the tile back.
  async function remove(item: BoardItem) {
    setItems(prev => prev.filter(i => i.id !== item.id));
    await removeFromBoard(id!, item.product_id);
    load();
  }

  // A sold-out piece (#178) has nothing to shop, so a tap offers the one
  // thing left to do with it, removing it, alongside a look at the photos.
  // Viewers can't remove, so for them a tap just opens the details.
  function openSoldOut(item: BoardItem) {
    if (!canEdit) return openProduct(item.product_id);
    haptics.quickActionsOpen();
    if (Platform.OS === 'ios') {
      ActionSheetIOS.showActionSheetWithOptions(
        {
          title: 'Sold out',
          message: `${item.product_data.brand} no longer sells this piece.`,
          options: ['Remove from board', 'View details', 'Cancel'],
          destructiveButtonIndex: 0,
          cancelButtonIndex: 2,
        },
        btn => {
          if (btn === 0) remove(item);
          if (btn === 1) openProduct(item.product_id);
        },
      );
    } else {
      setSoldOutItem(item);
    }
  }

  // Default (wide) frame, like the feed and brand pages: MasonryGrid picks its
  // column count from the window width, so a 480px frame would squeeze it.
  return (
    <WebFrame>
    <View style={styles.root}>
      <ScrollView contentContainerStyle={[styles.content, { paddingTop: insets.top + Spacing[3] }]} showsVerticalScrollIndicator={false}>
        <View style={styles.topRow}>
          <Pressable style={styles.iconBtn} onPress={() => goBack('/(tabs)/boards')} hitSlop={8} accessibilityLabel="Back">
            <ChevronLeftIcon />
          </Pressable>
          <View style={styles.topActions}>
            {canEdit && (
              <Pressable style={styles.iconBtn} onPress={changeCoverImage} disabled={uploadingCover} hitSlop={8} accessibilityLabel="Change cover">
                <CameraIcon size={18} />
              </Pressable>
            )}
            {/* Name and privacy (#201): the owner's alone, not an editor's */}
            {board.isOwner && (
              <Pressable
                style={styles.textBtn}
                onPress={() => router.push({ pathname: '/board/edit', params: { id: board.id } })}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Edit board"
              >
                <Text style={styles.textBtnText}>Edit</Text>
              </Pressable>
            )}
          </View>
        </View>

        <Text {...DisplayScaling} style={styles.name}>{board.name}</Text>
        <Text style={styles.meta}>
          {!board.is_public ? 'Private  ·  ' : ''}
          {items.length > 0 && items.every(i => soldOut.has(i.product_id))
            ? 'All sold out'
            // Each item's price is the snapshot from when it was saved (#36).
            : `${formatMoney(total, totalCurrency)} total at time of listing`}
        </Text>

        {items.length === 0 ? (
          <View style={styles.empty}>
            <Text style={styles.emptyBody}>Nothing saved here yet. Save from your feed and pick this board.</Text>
          </View>
        ) : (
          // Tight, image-only masonry like the feed (spec §7 Boards): each image
          // at its own ratio, never cropped. The scroll content already has the
          // screen margin, so the grid adds none.
          <MasonryGrid
            items={items}
            keyExtractor={item => item.id}
            itemHeight={item => item.product_data.ratio || 1.25}
            horizontalPadding={0}
            renderItem={item => (
              <BoardTile
                item={item}
                soldOut={soldOut.has(item.product_id)}
                canEdit={canEdit}
                onPress={() => soldOut.has(item.product_id) ? openSoldOut(item) : openProduct(item.product_id)}
                onMenu={() => openItemMenu(item)}
              />
            )}
          />
        )}
      </ScrollView>
      <ActionSheet
        visible={!!menuItem}
        onCancel={() => setMenuItem(null)}
        options={[
          { label: menuItem?.purchased_at ? 'Unmark as purchased' : 'Mark as purchased', onPress: async () => {
            if (menuItem!.purchased_at) await unmarkPurchased(id!, menuItem!.product_id);
            else await markPurchased(id!, menuItem!.product_id);
            load();
          } },
          { label: 'Remove from board', destructive: true, onPress: () => remove(menuItem!) },
        ]}
      />
      <ActionSheet
        visible={!!soldOutItem}
        onCancel={() => setSoldOutItem(null)}
        options={[
          { label: 'Remove from board', destructive: true, onPress: () => remove(soldOutItem!) },
          { label: 'View details', onPress: () => openProduct(soldOutItem!.product_id) },
        ]}
      />
    </View>
    </WebFrame>
  );
}

// Starts from the stored ratio so the grid lays out before the image arrives,
// then switches to the image's own dimensions, same as the feed's ProductCard.
// A sold-out piece (#178) stays on the board with its photo washed back and
// a quiet "Sold out" label, so it reads as kept but no longer shoppable.
function BoardTile({ item, soldOut, canEdit, onPress, onMenu }: {
  item: BoardItem; soldOut: boolean; canEdit: boolean; onPress: () => void; onMenu: () => void;
}) {
  const [aspectRatio, setAspectRatio] = useState(1 / (item.product_data.ratio || 1.25));
  return (
    <Pressable
      style={[styles.tile, { aspectRatio }]}
      onPress={onPress}
      onLongPress={canEdit ? onMenu : undefined}
      accessibilityLabel={`${item.product_data.brand} ${item.product_data.name}${soldOut ? ', sold out' : ''}`}
    >
      <Image
        source={{ uri: item.product_data.image }}
        placeholder={productPlaceholder(item.product_data.blurhash, item.product_data.ratio)}
        placeholderContentFit="cover"
        style={[styles.img, soldOut && styles.imgSoldOut]}
        contentFit="contain"
        transition={Animation.micro}
        recyclingKey={item.id}
        onLoad={({ source }) => {
          if (source.width && source.height) setAspectRatio(source.width / source.height);
        }}
      />
      {(item.purchased_at || soldOut) && (
        <View style={styles.tileFooter} pointerEvents="none">
          {item.purchased_at && (
            <View style={styles.purchasedBadge}>
              <CheckIcon color={Colors.text} size={11} />
            </View>
          )}
          {soldOut && (
            <View style={styles.soldOutTag}>
              <Text style={styles.soldOutText}>Sold out</Text>
            </View>
          )}
        </View>
      )}
      {canEdit && (
        <Pressable style={styles.menuBtn} onPress={onMenu} hitSlop={6} accessibilityLabel="Item options">
          <DotsIcon size={14} />
        </Pressable>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root:       { flex: 1, backgroundColor: Colors.bg },
  content:    { paddingHorizontal: Spacing.screen, paddingBottom: 100 },
  topRow:     { flexDirection: 'row', justifyContent: 'space-between', marginBottom: Spacing[5] },
  iconBtn:    { width: 36, height: 36, borderRadius: 18, backgroundColor: Colors.surface, alignItems: 'center', justifyContent: 'center' },
  topActions: { flexDirection: 'row', gap: Spacing[3] },
  textBtn:    { height: 36, paddingHorizontal: Spacing[5], borderRadius: 18, backgroundColor: Colors.surface, alignItems: 'center', justifyContent: 'center' },
  textBtnText:{ ...Typography.cardTitle, color: Colors.text },
  name:       { ...Typography.display, color: Colors.text },
  meta:       { ...Typography.caption, color: Colors.textMuted, marginTop: Spacing[2], marginBottom: Spacing[5] },
  tile:       { width: '100%', marginBottom: Spacing.gutter, borderRadius: Radius.card, overflow: 'hidden', backgroundColor: Colors.stoneSoft },
  img:        { width: '100%', height: '100%' },
  menuBtn:    { position: 'absolute', top: 6, right: 6, width: 26, height: 26, borderRadius: 13, backgroundColor: 'rgba(255,255,255,0.92)', alignItems: 'center', justifyContent: 'center' },
  imgSoldOut: { opacity: 0.45 },
  tileFooter: { position: 'absolute', bottom: Spacing[3], left: Spacing[3], flexDirection: 'row', alignItems: 'center', gap: Spacing[2] },
  purchasedBadge: { width: 22, height: 22, borderRadius: 11, backgroundColor: Colors.accentLime, alignItems: 'center', justifyContent: 'center' },
  soldOutTag:  { height: 22, paddingHorizontal: Spacing[3], borderRadius: Radius.pill, backgroundColor: Colors.surface, justifyContent: 'center' },
  soldOutText: { ...Typography.label, color: Colors.text },
  empty:      { paddingTop: Spacing[6] },
  emptyBody:  { ...Typography.body, color: Colors.textMuted, maxWidth: 300 },
});
