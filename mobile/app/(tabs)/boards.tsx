import { useEffect, useState } from 'react';
import { View, Text, ScrollView, Pressable, StyleSheet, Platform, useWindowDimensions } from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useBoardStore } from '@/store/useBoardStore';
import { Colors, Radius, Typography, Spacing, DisplayScaling, OneLineHeader } from '@/lib/theme';
import { Board } from '@/types';
import { PlusIcon } from '@/components/Icons';
import { GlassHeader, GLASS_HEADER_HEIGHT } from '@/components/GlassHeader';
import { ScrollEdgeTop } from '@/components/ScrollEdge';
import { useTabBarInset } from '@/components/TabBarInset';
import { BoardBento } from '@/components/BoardBento';
import { webColumn, WEB_CONTENT_MAX_WIDTH } from '@/components/WebFrame';

// Board creation is the formSheet route at app/board/new.tsx (spec §4:
// secondary flows open as bottom sheets).
function openCreateSheet() {
  router.push('/board/new');
}

// iOS shows one full-width bento per board. A wide web window would make
// each one huge, so web lays them out as a grid inside the content column:
// as many columns as fit at about BOARD_TARGET_WIDTH each, up to three.
const BOARD_TARGET_WIDTH = 320;
const MAX_BOARD_COLUMNS = 3;

function useBoardColumns() {
  const { width } = useWindowDimensions();
  // Same hydration guard as MasonryGrid: the static export renders in Node,
  // where the window width is meaningless, so stay at one column until mounted.
  const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); }, []);
  if (Platform.OS !== 'web' || !mounted) return 1;
  const available = Math.min(width, WEB_CONTENT_MAX_WIDTH) - Spacing.screen * 2;
  const fit = Math.floor((available + Spacing[6]) / (BOARD_TARGET_WIDTH + Spacing[6]));
  return Math.max(1, Math.min(MAX_BOARD_COLUMNS, fit));
}

function chunk<T>(items: T[], size: number): T[][] {
  const rows: T[][] = [];
  for (let i = 0; i < items.length; i += size) rows.push(items.slice(i, i + size));
  return rows;
}

export default function BoardsScreen() {
  const insets = useSafeAreaInsets();
  const { boards, fetchBoards } = useBoardStore();
  // Hold the empty state back until the first fetch settles, so a user with
  // boards never sees "Start a board" flash on launch.
  const [loaded, setLoaded] = useState(false);

  useEffect(() => { fetchBoards().finally(() => setLoaded(true)); }, []);

  const empty = loaded && boards.length === 0;
  const columns = useBoardColumns();
  // Content starts below the floating glass header, then scrolls under it,
  // and ends clear of the floating tab bar and search button.
  const headerInset = insets.top + GLASS_HEADER_HEIGHT;
  const tabBarInset = useTabBarInset();

  const titleRow = (
    <View style={styles.titleRow}>
      <Text {...DisplayScaling} {...OneLineHeader} style={styles.pageLabel}>boards</Text>
      {!empty && (
        <Pressable style={styles.newBoardBtn} onPress={openCreateSheet} hitSlop={8} accessibilityLabel="New board">
          <PlusIcon color={Colors.text} size={20} />
        </Pressable>
      )}
    </View>
  );

  return (
    <View style={styles.root}>
      {empty ? (
        <View style={[{ flex: 1, paddingTop: headerInset }, webColumn()]}>
          {titleRow}
          <View style={[styles.empty, { paddingBottom: tabBarInset + Spacing[5] }]}>
            <View>
              <Text {...DisplayScaling} {...OneLineHeader} style={styles.emptyTitle}>Start a board</Text>
              <Text style={styles.emptyBody}>Group the pieces you save. Each board's cover builds itself from its first four.</Text>
            </View>
            <Pressable style={styles.createBtn} onPress={openCreateSheet}>
              <Text style={styles.createBtnText}>Create board</Text>
            </Pressable>
          </View>
        </View>
      ) : (
        <ScrollView contentContainerStyle={[{ paddingTop: headerInset, paddingBottom: tabBarInset + Spacing[6] }, webColumn()]} showsVerticalScrollIndicator={false} scrollsToTop={true}>
          {titleRow}
          <View style={styles.content}>
            {columns === 1
              ? boards.map(board => <BoardCard key={board.id} board={board} />)
              : chunk(boards, columns).map((row, r) => (
                  <View key={r} style={styles.gridRow}>
                    {row.map(board => <BoardCard key={board.id} board={board} style={styles.gridCell} />)}
                    {/* Keep the last row's cards the same width as the rest */}
                    {Array.from({ length: columns - row.length }, (_, i) => <View key={`pad${i}`} style={styles.gridCell} />)}
                  </View>
                ))}
          </View>
        </ScrollView>
      )}

      {/* After the content so it draws on top */}
      <ScrollEdgeTop fade={GLASS_HEADER_HEIGHT} />
      <GlassHeader />
    </View>
  );
}

export function BoardCard({ board, style }: { board: Board; style?: object }) {
  return (
    <Pressable style={style} onPress={() => router.push(`/board/${board.id}`)}>
      <BoardBento board={board} />
      <View style={styles.info}>
        <Text style={styles.name} numberOfLines={1}>{board.name}</Text>
        {/* Only the owner ever sees a private board (#201) */}
        {!board.is_public && <Text style={styles.private}>Private</Text>}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root:      { flex: 1, backgroundColor: Colors.bg },
  titleRow:  { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', paddingHorizontal: Spacing.screen, paddingTop: Spacing[4], paddingBottom: Spacing[5] },
  pageLabel: { ...Typography.displayXl, color: Colors.text },
  newBoardBtn: { marginTop: Spacing[4], width: 32, height: 32, borderRadius: 16, backgroundColor: Colors.surface, alignItems: 'center', justifyContent: 'center' },
  // One full-width bento per board (a grid on wide web windows, see useBoardColumns).
  // Native keeps its 560 cap (iPad); web is already in the content column.
  content:   { paddingHorizontal: Spacing.screen, gap: Spacing[6], width: '100%', ...(Platform.OS === 'web' ? {} : { maxWidth: 560, alignSelf: 'center' as const }) },
  gridRow:   { flexDirection: 'row', gap: Spacing[6] },
  gridCell:  { flex: 1 },
  info:      { paddingTop: Spacing[3], flexDirection: 'row', alignItems: 'baseline', gap: Spacing[3] },
  private:   { ...Typography.label, color: Colors.textMuted },
  name:      { ...Typography.cardTitle, color: Colors.text, flexShrink: 1 },
  // Copy top-left, the one action in the thumb zone.
  empty:     { flex: 1, justifyContent: 'space-between', paddingHorizontal: Spacing.screen, paddingTop: Spacing[6] },
  emptyTitle:{ ...Typography.display, color: Colors.text, marginBottom: Spacing[4] },
  emptyBody: { ...Typography.body, color: Colors.textMuted, maxWidth: 300 },
  // On web the button would otherwise stretch the whole content column.
  createBtn: { backgroundColor: Colors.accent, borderRadius: Radius.full, paddingVertical: 16, alignItems: 'center', ...(Platform.OS === 'web' ? { width: '100%' as const, maxWidth: 360 } : {}) },
  createBtnText: { ...Typography.cardTitle, color: Colors.text },
});
