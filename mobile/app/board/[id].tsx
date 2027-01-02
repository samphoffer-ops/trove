import { useEffect, useState, useCallback } from 'react';
import { View, Text, ScrollView, Pressable, StyleSheet, ActionSheetIOS, Platform, LayoutChangeEvent, Share } from 'react-native';
import { useLocalSearchParams, useFocusEffect, router } from 'expo-router';
import { Image } from 'expo-image';
import { productPlaceholder } from '@/lib/placeholder';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuthStore } from '@/store/useAuthStore';
import { useCountry, useCurrencyStore } from '@/store/useCurrencyStore';
import { formatMoney } from '@/lib/currency';
import { useBoardStore } from '@/store/useBoardStore';
import { ActionSheet } from '@/components/ActionSheet';
import { ChevronLeftIcon, DotsIcon, CameraIcon, CheckIcon, ShareIcon } from '@/components/Icons';
import { Colors, Radius, Typography, Spacing, Animation, DisplayScaling } from '@/lib/theme';
import { Board, BoardItem } from '@/types';
import { WebFrame } from '@/components/WebFrame';
import { ScrollEdgeTop } from '@/components/ScrollEdge';
import { arrangeBoard, arrangeRows, leadHeight, sizeRow, BoardRow } from '@/lib/boardLayout';
import { goBack, openProduct } from '@/lib/navigation';
import { pickAndUploadImage } from '@/lib/uploadImage';
import { notify, confirmAction } from '@/lib/alerts';
import * as haptics from '@/lib/haptics';
import { boardLinkUrl } from '@/lib/boardLink';
import { logEvent } from '@/lib/events';

// Board detail (#228, docs/design-spec.md §7 Boards): a page from a magazine,
// not a save folder. The name in Young Serif, the owner's name under it, one
// lead piece across the full width, then the rhythm from lib/boardLayout.ts:
// a single piece at two-thirds width, switching sides, then a pair at one
// height. Body images are never cropped; the lead crops only past 5:4 / 4:5.
// The lead is the Board's cover (cover_product_id, or an uploaded photo).
// Pieces stay newest first; there is no manual ordering (Sam, 2026-12-28).

// Wide windows (web, iPad) read as one centered page column, not a stretched
// grid.
const PAGE_MAX_WIDTH = 640;

type MenuTarget = { item: BoardItem; soldOut: boolean };

export default function BoardDetail() {
  const { id }  = useLocalSearchParams<{ id: string }>();
  const insets  = useSafeAreaInsets();
  const { user } = useAuthStore();
  const { currency } = useCountry();
  const rates = useCurrencyStore(s => s.rates);
  const { fetchBoardById, getBoardItems, getSoldOutIds, setCover, setCoverImage, removeFromBoard, markPurchased, unmarkPurchased, deleteBoard, getShareSlug, shareBoard, stopSharing } = useBoardStore();
  const [board,      setBoard]      = useState<Board | null>(null);
  const [items,      setItems]      = useState<BoardItem[]>([]);
  const [soldOut,    setSoldOut]    = useState<Set<string>>(() => new Set());
  const [menu,       setMenu]       = useState<MenuTarget | null>(null);
  const [boardMenu,  setBoardMenu]  = useState(false);
  const [uploadingCover, setUploadingCover] = useState(false);
  // The public link's slug (#230), read only for the owner; null = not shared.
  const [shareSlug,  setShareSlug]  = useState<string | null>(null);
  const [sharing,    setSharing]    = useState(false);
  const [pageWidth,  setPageWidth]  = useState(0);
  // Each image's real shape (width / height) once it loads; until then the
  // stored ratio (height / width), so the page lays out before images arrive.
  const [aspects,    setAspects]    = useState<Record<string, number>>({});

  const load = useCallback(() => {
    if (!id) return;
    fetchBoardById(id).then(b => {
      setBoard(b);
      if (b?.isOwner) getShareSlug(b.id).then(setShareSlug);
    });
    getBoardItems(id).then(next => {
      setItems(next);
      getSoldOutIds(next.map(i => i.product_id)).then(setSoldOut);
    });
  }, [id]);

  useEffect(load, [load]);
  useFocusEffect(load);

  const onImageLoad = useCallback((key: string, w?: number, h?: number) => {
    if (!w || !h) return;
    setAspects(prev => (prev[key] === w / h ? prev : { ...prev, [key]: w / h }));
  }, []);

  if (!board) return null;

  const isOwner = !!board.isOwner;
  const collaborators = board.board_collaborators ?? [];
  // Must match the editor-role boundary the backend actually enforces
  // (board-cover storage policies, board_items insert/delete) — a viewer
  // collaborator seeing these controls would just hit a permission error.
  const canEdit = isOwner || collaborators.some(c => c.user_id === user?.id && c.role === 'editor');
  const ownerName = board.profiles?.display_name?.trim() || board.profiles?.username || null;

  // The total and "purchased" marks are the owner's alone (#228): visitors
  // and collaborators never see them. Summed in the shopper's currency, each
  // item's real price there when the store publishes one, else converted
  // from USD; sold-out pieces can't be bought, so they don't count.
  const totalCurrency = currency === 'USD' || rates[currency] ? currency : 'USD';
  const total = items.filter(i => !soldOut.has(i.product_id)).reduce((n, i) =>
    n + (i.product_data.prices?.[totalCurrency] ?? i.product_data.price * (rates[totalCurrency] ?? 1)), 0);
  const allSoldOut = items.length > 0 && items.every(i => soldOut.has(i.product_id));
  const ownerMeta = [
    !board.is_public ? 'Private' : shareSlug ? 'Link shared' : null,
    items.length === 0 ? null : allSoldOut ? 'All sold out' : `${formatMoney(total, totalCurrency)} total at time of listing`,
  ].filter(Boolean).join('  ·  ');

  const aspectOf = (item: BoardItem) => aspects[item.id] ?? 1 / (item.product_data.ratio || 1.25);
  const coverPhoto = board.cover_image_url;
  const arranged = coverPhoto
    ? { lead: null, rows: arrangeRows(items) }
    : arrangeBoard(items, i => i.product_id, board.cover_product_id);
  const columnWidth = Math.max(0, pageWidth - Spacing.screen * 2);

  async function changeCoverImage() {
    if (!board) return;
    setUploadingCover(true);
    const { url, error } = await pickAndUploadImage('board-covers', board.id, 'cover');
    if (error) notify('Couldn\'t update cover', error);
    else if (url) await setCoverImage(board.id, url);
    setUploadingCover(false);
    load();
  }

  // Optimistic: the piece goes on tap, not after the delete and the boards
  // refetch behind it. The reload after settles it either way, so a failed
  // delete brings it back.
  async function remove(item: BoardItem) {
    setItems(prev => prev.filter(i => i.id !== item.id));
    await removeFromBoard(id!, item.product_id);
    load();
  }

  async function makeCover(item: BoardItem) {
    setBoard(prev => prev && { ...prev, cover_product_id: item.product_id, cover_image_url: null });
    await setCover(id!, item.product_id);
    load();
  }

  async function togglePurchased(item: BoardItem) {
    if (item.purchased_at) await unmarkPurchased(id!, item.product_id);
    else await markPurchased(id!, item.product_id);
    load();
  }

  // One menu for a piece, built from who's looking. A sold-out piece (#178)
  // has nothing to shop, so its menu leads with removing it. Purchased is
  // the owner's alone (board_items_update RLS is owner-only).
  function menuOptions({ item, soldOut: isSoldOut }: MenuTarget) {
    const isLead = !coverPhoto && arranged.lead?.id === item.id;
    const opts: { label: string; destructive?: boolean; run: () => void }[] = [];
    if (isSoldOut) opts.push({ label: 'View details', run: () => openProduct(item.product_id) });
    if (!isLead) opts.push({ label: 'Set as cover', run: () => makeCover(item) });
    if (isOwner && !isSoldOut) {
      opts.push({ label: item.purchased_at ? 'Unmark as purchased' : 'Mark as purchased', run: () => togglePurchased(item) });
    }
    opts.push({ label: 'Remove from board', destructive: true, run: () => remove(item) });
    return opts;
  }

  function openMenu(item: BoardItem) {
    const target = { item, soldOut: soldOut.has(item.product_id) };
    haptics.quickActionsOpen();
    if (Platform.OS === 'ios') {
      const opts = menuOptions(target);
      ActionSheetIOS.showActionSheetWithOptions(
        {
          title: target.soldOut ? 'Sold out' : undefined,
          message: target.soldOut ? `${item.product_data.brand} no longer sells this piece.` : undefined,
          options: [...opts.map(o => o.label), 'Cancel'],
          destructiveButtonIndex: opts.findIndex(o => o.destructive),
          cancelButtonIndex: opts.length,
        },
        btn => opts[btn]?.run(),
      );
    } else {
      setMenu(target);
    }
  }

  // Share (#230): the owner's alone. A Board gets a public link the first
  // time its owner shares it; a private Board asks first, because sharing
  // makes it public. The native share sheet carries the bare URL so
  // Messages and others build the rich preview from the page's tags.
  function share() {
    if (!board || sharing) return;
    if (!board.is_public) {
      confirmAction(
        `Share “${board.name}”?`,
        'Sharing makes this board public. Anyone with the link can see it, and it shows on your profile.',
        'Make public and share',
        () => { void sendLink(); },
        { destructive: false },
      );
      return;
    }
    void sendLink();
  }

  async function sendLink() {
    if (!board) return;
    setSharing(true);
    const { slug, error } = await shareBoard(board.id);
    setSharing(false);
    if (error || !slug) { notify('Couldn\'t share', 'Check your connection and try again.'); return; }
    setShareSlug(slug);
    setBoard(prev => prev && { ...prev, is_public: true });
    const url = boardLinkUrl(slug);
    try {
      const result = await Share.share(Platform.OS === 'ios' ? { url } : { message: url, url });
      if (result.action === Share.sharedAction) {
        logEvent('board_share', null, {
          boardId: board.id,
          properties: result.activityType ? { activity: result.activityType } : {},
        });
      }
    } catch {
      // Web without navigator.share: hand over the link to copy.
      notify('Board link', url);
    }
  }

  function confirmStopSharing() {
    const target = board!;
    confirmAction(
      `Stop sharing “${target.name}”?`,
      'The link will stop working for anyone who has it. If you share the board again, it gets a new link.',
      'Stop sharing',
      async () => {
        setShareSlug(null);
        const error = await stopSharing(target.id);
        if (error) { notify('Couldn\'t stop sharing', 'Check your connection and try again.'); load(); }
      },
    );
  }

  // The board's own menu (#240), the owner's alone: editing the name and
  // privacy (#201), stopping its link (#230), and deleting it, in red, like
  // an album's menu in Photos.
  function boardMenuOptions() {
    return [
      { label: 'Edit board', run: () => router.push({ pathname: '/board/edit', params: { id: board!.id, shared: shareSlug ? '1' : undefined } }) },
      ...(shareSlug ? [{ label: 'Stop sharing', run: confirmStopSharing }] : []),
      { label: 'Delete board', destructive: true, run: confirmDelete },
    ];
  }

  function openBoardMenu() {
    haptics.quickActionsOpen();
    if (Platform.OS === 'ios') {
      const opts = boardMenuOptions();
      ActionSheetIOS.showActionSheetWithOptions(
        {
          options: [...opts.map(o => o.label), 'Cancel'],
          destructiveButtonIndex: opts.findIndex(o => o.destructive),
          cancelButtonIndex: opts.length,
        },
        btn => opts[btn]?.run(),
      );
    } else {
      setBoardMenu(true);
    }
  }

  function confirmDelete() {
    const target = board!;
    confirmAction(
      `Delete “${target.name}”?`,
      'The board and the pieces saved to it will be removed, and its link will stop working. This can\'t be undone.',
      'Delete board',
      async () => {
        haptics.boardDeleted();
        // The store drops the board before the delete resolves, so the
        // Boards tab is already without it when it comes back into view.
        const done = deleteBoard(target.id);
        router.dismissTo('/(tabs)/boards');
        const error = await done;
        if (error) notify('Couldn\'t delete board', error);
      },
    );
  }

  // A sold-out piece's tap offers what's left to do with it; viewers can't
  // remove, so for them a tap just opens the details.
  function openPiece(item: BoardItem) {
    if (soldOut.has(item.product_id) && canEdit) openMenu(item);
    else openProduct(item.product_id);
  }

  function piece(item: BoardItem, width: number, height: number, crop = false) {
    return (
      <Piece
        key={item.id}
        item={item}
        width={width}
        height={height}
        crop={crop}
        soldOut={soldOut.has(item.product_id)}
        showPurchased={isOwner}
        canEdit={canEdit}
        onPress={() => openPiece(item)}
        onMenu={() => openMenu(item)}
        onImageLoad={onImageLoad}
      />
    );
  }

  function row(r: BoardRow<BoardItem>, index: number) {
    const sized = sizeRow(r, columnWidth, Spacing.gutter, aspectOf);
    return (
      <View key={index} style={{ height: sized.height, width: columnWidth }}>
        {sized.pieces.map(p => (
          <View key={p.item.id} style={{ position: 'absolute', left: p.x, top: 0 }}>
            {piece(p.item, p.width, p.height)}
          </View>
        ))}
      </View>
    );
  }

  const leadW = pageWidth;
  const leadAspect = coverPhoto ? aspects.cover : arranged.lead ? aspectOf(arranged.lead) : undefined;
  const leadH = leadHeight(leadW, leadAspect);

  return (
    <WebFrame maxWidth={PAGE_MAX_WIDTH}>
    <View style={styles.root} onLayout={(e: LayoutChangeEvent) => setPageWidth(e.nativeEvent.layout.width)}>
      <ScrollView contentContainerStyle={[styles.content, { paddingTop: insets.top + Spacing[3], paddingBottom: insets.bottom + Spacing[6] * 2 }]} showsVerticalScrollIndicator={false}>
        <View style={styles.topRow}>
          <Pressable style={styles.iconBtn} onPress={() => goBack('/(tabs)/boards')} hitSlop={8} accessibilityRole="button" accessibilityLabel="Back">
            <ChevronLeftIcon />
          </Pressable>
          <View style={styles.topActions}>
            {canEdit && (
              <Pressable style={styles.iconBtn} onPress={changeCoverImage} disabled={uploadingCover} hitSlop={8} accessibilityRole="button" accessibilityLabel="Change cover photo">
                <CameraIcon size={18} />
              </Pressable>
            )}
            {/* Share (#230), edit and delete (#201, #240): the owner's alone, not an editor's */}
            {isOwner && (
              <Pressable style={styles.iconBtn} onPress={share} disabled={sharing} hitSlop={8} accessibilityRole="button" accessibilityLabel="Share board" accessibilityHint="Sends a link anyone can open">
                <ShareIcon color={Colors.text} size={18} />
              </Pressable>
            )}
            {isOwner && (
              <Pressable style={styles.iconBtn} onPress={openBoardMenu} hitSlop={8} accessibilityRole="button" accessibilityLabel="Board options">
                <DotsIcon color={Colors.text} size={18} />
              </Pressable>
            )}
          </View>
        </View>

        <View style={styles.masthead}>
          <Text {...DisplayScaling} style={styles.name} accessibilityRole="header">{board.name}</Text>
          {ownerName && <Text style={styles.owner}>{ownerName}</Text>}
          {isOwner && !!ownerMeta && <Text style={styles.meta}>{ownerMeta}</Text>}
          {!isOwner && !board.is_public && <Text style={styles.meta}>Private</Text>}
        </View>

        {pageWidth > 0 && (coverPhoto || arranged.lead) && (
          <View style={styles.lead}>
            {coverPhoto ? (
              <Image
                source={{ uri: coverPhoto }}
                style={{ width: leadW, height: leadH, backgroundColor: Colors.stoneSoft }}
                contentFit="cover"
                transition={Animation.micro}
                accessibilityLabel={`Cover photo for ${board.name}`}
                onLoad={({ source }) => onImageLoad('cover', source.width, source.height)}
              />
            ) : piece(arranged.lead!, leadW, leadH, true)}
          </View>
        )}

        {items.length === 0 ? (
          <View style={styles.empty}>
            <Text style={styles.emptyBody}>Nothing saved here yet. Save from your feed and pick this board.</Text>
          </View>
        ) : columnWidth > 0 && (
          <View style={styles.body}>
            {arranged.rows.map(row)}
          </View>
        )}
      </ScrollView>
      {/* The back and options buttons scroll with the page, so only a short
          fade: enough to keep the status bar clear of photos, never over
          the buttons at rest. */}
      <ScrollEdgeTop fade={Spacing[3]} />
      <ActionSheet
        visible={boardMenu}
        onCancel={() => setBoardMenu(false)}
        options={boardMenuOptions().map(o => ({ label: o.label, destructive: o.destructive, onPress: o.run }))}
      />
      <ActionSheet
        visible={!!menu}
        onCancel={() => setMenu(null)}
        options={menu ? menuOptions(menu).map(o => ({ label: o.label, destructive: o.destructive, onPress: o.run })) : []}
      />
    </View>
    </WebFrame>
  );
}

// One piece. Body pieces are framed at their image's own shape, so
// "contain" fills the frame exactly and nothing is cropped; only the lead
// passes crop. Starts from the stored ratio and reports the real shape on
// load, like the feed's ProductCard. A sold-out piece (#178) stays with its
// photo washed back and a quiet "Sold out" label.
function Piece({ item, width, height, crop, soldOut, showPurchased, canEdit, onPress, onMenu, onImageLoad }: {
  item: BoardItem; width: number; height: number; crop: boolean; soldOut: boolean; showPurchased: boolean;
  canEdit: boolean; onPress: () => void; onMenu: () => void; onImageLoad: (key: string, w?: number, h?: number) => void;
}) {
  const purchased = showPurchased && !!item.purchased_at;
  const label = `${item.product_data.brand}, ${item.product_data.name}${soldOut ? ', sold out' : ''}${purchased ? ', purchased' : ''}`;
  return (
    <Pressable
      style={[styles.piece, crop && styles.pieceLead, { width, height }]}
      onPress={onPress}
      onLongPress={canEdit ? onMenu : undefined}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={soldOut ? undefined : 'Opens the product'}
      // VoiceOver reaches the menu from the piece itself (actions rotor), not
      // only from the small options button.
      accessibilityActions={canEdit ? [{ name: 'menu', label: 'Options' }] : undefined}
      onAccessibilityAction={e => { if (e.nativeEvent.actionName === 'menu') onMenu(); }}
    >
      <Image
        source={{ uri: item.product_data.image }}
        placeholder={productPlaceholder(item.product_data.blurhash, item.product_data.ratio)}
        placeholderContentFit="cover"
        style={[styles.img, soldOut && styles.imgSoldOut]}
        contentFit={crop ? 'cover' : 'contain'}
        transition={Animation.micro}
        recyclingKey={item.id}
        onLoad={({ source }) => onImageLoad(item.id, source.width, source.height)}
      />
      {(purchased || soldOut) && (
        <View style={[styles.pieceFooter, crop && styles.leadInset]} pointerEvents="none">
          {purchased && (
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
        <Pressable style={[styles.menuBtn, crop && styles.leadMenuInset]} onPress={onMenu} hitSlop={10} accessibilityRole="button" accessibilityLabel="Options">
          <DotsIcon size={14} />
        </Pressable>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root:       { flex: 1, backgroundColor: Colors.bg },
  content:    {},
  topRow:     { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: Spacing.screen },
  iconBtn:    { width: 36, height: 36, borderRadius: 18, backgroundColor: Colors.surface, alignItems: 'center', justifyContent: 'center' },
  topActions: { flexDirection: 'row', gap: Spacing[3] },
  masthead:   { paddingHorizontal: Spacing.screen, paddingTop: Spacing[5] },
  name:       { ...Typography.displayXl, color: Colors.text },
  owner:      { ...Typography.subhead, color: Colors.text, marginTop: Spacing[2] },
  meta:       { ...Typography.caption, color: Colors.textMuted, marginTop: Spacing[1] },
  lead:       { marginTop: Spacing[6] },
  body:       { paddingHorizontal: Spacing.screen, paddingTop: Spacing[6], gap: Spacing[6] },
  piece:      { borderRadius: Radius.card, overflow: 'hidden', backgroundColor: Colors.stoneSoft },
  // Full-bleed: edge to edge, no rounding
  pieceLead:  { borderRadius: 0 },
  img:        { width: '100%', height: '100%' },
  imgSoldOut: { opacity: 0.45 },
  menuBtn:    { position: 'absolute', top: Spacing[2], right: Spacing[2], width: 26, height: 26, borderRadius: 13, backgroundColor: Colors.surface, alignItems: 'center', justifyContent: 'center' },
  // The lead runs edge to edge, so its labels sit at the page margin.
  leadInset:     { left: Spacing.screen, bottom: Spacing[5] },
  leadMenuInset: { right: Spacing.screen, top: Spacing[4] },
  pieceFooter: { position: 'absolute', bottom: Spacing[3], left: Spacing[3], flexDirection: 'row', alignItems: 'center', gap: Spacing[2] },
  purchasedBadge: { width: 22, height: 22, borderRadius: 11, backgroundColor: Colors.accentLime, alignItems: 'center', justifyContent: 'center' },
  soldOutTag:  { height: 22, paddingHorizontal: Spacing[3], borderRadius: Radius.pill, backgroundColor: Colors.surface, justifyContent: 'center' },
  soldOutText: { ...Typography.label, color: Colors.text },
  empty:      { paddingHorizontal: Spacing.screen, paddingTop: Spacing[6] },
  emptyBody:  { ...Typography.body, color: Colors.textMuted, maxWidth: 300 },
});
