import { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, Pressable, StyleSheet, Animated, ActivityIndicator } from 'react-native';
import { useLocalSearchParams, router } from 'expo-router';
import { Image } from 'expo-image';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { fetchFollowedBrands } from '@/lib/social';
import { fetchPublicProfile, PublicProfile, PublicProfileBoard } from '@/lib/publicProfile';
import { fetchIsFollowing, followUser, unfollowUser, FollowKind } from '@/lib/follows';
import { notify } from '@/lib/alerts';
import * as haptics from '@/lib/haptics';
import { ChevronLeftIcon, DotsIcon } from '@/components/Icons';
import { BoardBento } from '@/components/BoardBento';
import { useSafetyActions } from '@/components/useSafetyActions';
import { Colors, Radius, Typography, Spacing, DisplayScaling, Animation } from '@/lib/theme';
import { Brand } from '@/types';
import { WebFrame } from '@/components/WebFrame';
import { goBack } from '@/lib/navigation';

// Public profile (#99): who someone is and what they've saved, led by
// their boards. Reached from a DM thread, search, blocked accounts and
// follower lists.
//
// Layout: name left-aligned and oversized (the editorial moment), a quiet
// stats line (followers and following open their lists, #100), then
// boards: the newest full width, the rest two up. Follow and Message sit in
// a bottom-anchored bar in the thumb zone, like "Shop at" on product
// detail. Follow is the one primary (coral) action; once you follow, it
// turns chartreuse, the selected state.

const MAX_WIDTH = 560;

function plural(n: number, one: string, many = `${one}s`) {
  return `${n.toLocaleString()} ${n === 1 ? one : many}`;
}

export default function UserProfile() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const [data, setData] = useState<PublicProfile | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'missing' | 'error'>('loading');
  const [followedBrands, setFollowedBrands] = useState<Brand[]>([]);
  const [isFollowing, setIsFollowing] = useState(false);
  const [followBusy, setFollowBusy] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const result = await fetchPublicProfile(id);
      setData(result);
      setState(result ? 'ready' : 'missing');
    } catch {
      setState(s => (s === 'ready' ? s : 'error'));
    }
  }, [id]);

  useEffect(() => { load(); }, [load]);
  // Re-read after a block or unblock too (block_user drops follows). Keyed
  // on these fields, not `data`, so the optimistic count change in
  // toggleFollow doesn't trigger a read that races the write.
  const profileId = data?.profile.id;
  const canFollow = !!data && !data.is_self && !data.blocked_by_me && !data.unavailable;
  useEffect(() => {
    if (!profileId || !canFollow) { setIsFollowing(false); return; }
    let stale = false;
    fetchIsFollowing(profileId).then(v => { if (!stale) setIsFollowing(v); });
    return () => { stale = true; };
  }, [profileId, canFollow]);
  useEffect(() => {
    if (id) fetchFollowedBrands(id).then(setFollowedBrands).catch(() => setFollowedBrands([]));
  }, [id]);

  const profile = data?.profile;
  const name = profile ? (profile.display_name?.trim() || profile.username) : '';

  // Report and block (#96). Either one changes what the profile may show,
  // so reload it from the server rather than guess.
  const safety = useSafetyActions(
    profile && !data?.is_self ? { id: profile.id, name } : null,
    { onBlocked: load, onUnblocked: load },
  );

  // The @handle fades into the top bar once the name scrolls under it.
  const scrollY = useRef(new Animated.Value(0)).current;
  const [nameBottom, setNameBottom] = useState(160);
  const barTitleOpacity = scrollY.interpolate({
    inputRange: [nameBottom - 24, nameBottom],
    outputRange: [0, 1],
    extrapolate: 'clamp',
  });

  async function toggleFollow() {
    if (!data || followBusy) return;
    const next = !isFollowing;
    haptics.onboardingSelect();
    setFollowBusy(true);
    setIsFollowing(next);
    setData(d => d && { ...d, follower_count: Math.max(0, d.follower_count + (next ? 1 : -1)) });
    const error = next ? await followUser(data.profile.id) : await unfollowUser(data.profile.id);
    if (error) {
      setIsFollowing(!next);
      setData(d => d && { ...d, follower_count: Math.max(0, d.follower_count + (next ? -1 : 1)) });
      notify(next ? 'Couldn\'t follow' : 'Couldn\'t unfollow', 'Check your connection and try again.');
    }
    setFollowBusy(false);
  }

  function openList(kind: FollowKind) {
    if (!profile) return;
    router.push({ pathname: '/follows/[id]', params: { id: profile.id, kind, name } });
  }

  function openThread() {
    if (!profile) return;
    router.push({ pathname: '/inbox/[userId]', params: { userId: profile.id, name } });
  }

  const hidden = !!data && (data.blocked_by_me || data.unavailable);
  const boards = hidden ? [] : data?.boards ?? [];
  const [lead, ...rest] = boards;

  const stats: { label: string; onPress?: () => void }[] = data && !hidden
    ? [
        { label: plural(data.follower_count, 'follower'), onPress: () => openList('followers') },
        { label: `${data.following_count.toLocaleString()} following`, onPress: () => openList('following') },
        { label: plural(data.board_count, 'board') },
        { label: `${data.saved_count.toLocaleString()} saved` },
      ]
    : [];

  // Bottom bar: Follow and Message for anyone you can reach; Edit profile on
  // your own; Unblock when you've blocked them. Nothing when they've blocked
  // you.
  let bar: React.ReactNode = null;
  if (data?.is_self) {
    bar = (
      <Pressable style={[styles.barBtn, styles.barBtnQuiet]} onPress={() => router.push('/edit-profile')} accessibilityRole="button">
        <Text style={styles.barBtnText}>Edit profile</Text>
      </Pressable>
    );
  } else if (data?.blocked_by_me) {
    bar = (
      <Pressable style={[styles.barBtn, styles.barBtnQuiet]} onPress={safety.confirmUnblock} accessibilityRole="button">
        <Text style={styles.barBtnText}>Unblock</Text>
      </Pressable>
    );
  } else if (data?.can_message) {
    bar = (
      <>
        <Pressable
          style={[styles.barBtn, isFollowing && styles.barBtnSelected]}
          onPress={toggleFollow}
          accessibilityRole="button"
          accessibilityState={{ selected: isFollowing, busy: followBusy }}
          accessibilityLabel={isFollowing ? `Following ${name}` : `Follow ${name}`}
          accessibilityHint={isFollowing ? 'Double-tap to unfollow' : undefined}
        >
          <Text style={styles.barBtnText}>{isFollowing ? 'Following' : 'Follow'}</Text>
        </Pressable>
        <Pressable style={[styles.barBtn, styles.barBtnQuiet]} onPress={openThread} accessibilityRole="button" accessibilityHint={`Opens your messages with ${name}`}>
          <Text style={styles.barBtnText}>Message</Text>
        </Pressable>
      </>
    );
  }

  return (
    <WebFrame maxWidth={MAX_WIDTH}>
    <View style={[styles.root, { paddingTop: insets.top }]}>
      <View style={styles.topBar}>
        <Pressable onPress={() => goBack('/(tabs)/feed')} hitSlop={11} accessibilityRole="button" accessibilityLabel="Back">
          <ChevronLeftIcon />
        </Pressable>
        <Animated.Text style={[styles.topBarTitle, { opacity: barTitleOpacity }]} numberOfLines={1} importantForAccessibility="no">
          {profile ? `@${profile.username}` : ''}
        </Animated.Text>
        {profile && !data?.is_self ? (
          <Pressable onPress={() => safety.openUserMenu()} hitSlop={11} accessibilityRole="button" accessibilityLabel={`More options for ${name}`}>
            <DotsIcon color={Colors.text} size={22} />
          </Pressable>
        ) : <View style={styles.topBarSpacer} />}
      </View>

      {state === 'loading' && (
        <View style={styles.center}><ActivityIndicator color={Colors.accent} /></View>
      )}

      {(state === 'missing' || state === 'error') && (
        <View style={styles.message}>
          <Text {...DisplayScaling} style={styles.messageTitle}>
            {state === 'missing' ? 'No one here' : 'Couldn\'t load'}
          </Text>
          <Text style={styles.messageBody}>
            {state === 'missing'
              ? 'This account may have been deleted.'
              : 'Check your connection and try again.'}
          </Text>
          {state === 'error' && (
            <Pressable style={[styles.barBtn, styles.barBtnQuiet, styles.retry]} onPress={() => { setState('loading'); load(); }} accessibilityRole="button">
              <Text style={styles.barBtnText}>Try again</Text>
            </Pressable>
          )}
        </View>
      )}

      {state === 'ready' && data && profile && (
        <Animated.ScrollView
          contentContainerStyle={[styles.content, { paddingBottom: (bar ? 96 : 40) + insets.bottom }]}
          showsVerticalScrollIndicator={false}
          scrollEventThrottle={16}
          onScroll={Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], { useNativeDriver: true })}
        >
          {/* Masthead: avatar, then the name large and left-aligned */}
          <View style={styles.avatar}>
            {profile.avatar_url && !data.unavailable ? (
              <Image source={{ uri: profile.avatar_url }} style={StyleSheet.absoluteFill} contentFit="cover" transition={Animation.micro} />
            ) : (
              <Text style={styles.avatarText}>{name[0]?.toUpperCase() ?? '?'}</Text>
            )}
          </View>
          <Text
            {...DisplayScaling}
            style={styles.name}
            numberOfLines={2}
            accessibilityRole="header"
            onLayout={e => setNameBottom(e.nativeEvent.layout.y + e.nativeEvent.layout.height)}
          >
            {name}
          </Text>
          <Text style={styles.handle}>@{profile.username}</Text>
          {profile.bio && !hidden ? <Text style={styles.bio}>{profile.bio}</Text> : null}
          {stats.length > 0 && (
            <View style={styles.statsRow}>
              {stats.map((stat, i) => (
                <View key={stat.label} style={styles.statItem}>
                  {i > 0 && <Text style={styles.stats} importantForAccessibility="no" accessibilityElementsHidden>  ·  </Text>}
                  {stat.onPress ? (
                    <Pressable onPress={stat.onPress} hitSlop={{ top: 10, bottom: 10 }} accessibilityRole="button">
                      <Text style={[styles.stats, styles.statsLink]}>{stat.label}</Text>
                    </Pressable>
                  ) : (
                    <Text style={styles.stats}>{stat.label}</Text>
                  )}
                </View>
              ))}
            </View>
          )}

          {data.unavailable && (
            <Text style={styles.notice}>This profile isn't available.</Text>
          )}
          {data.blocked_by_me && (
            <Text style={styles.notice}>You blocked {name}. Their boards are hidden, and they can't message you.</Text>
          )}

          {!hidden && (
            <View style={styles.boards}>
              {lead ? (
                <>
                  <BoardTile board={lead} />
                  {rest.length > 0 && (
                    <View style={styles.grid}>
                      {rest.map(b => (
                        <View key={b.id} style={styles.gridCell}><BoardTile board={b} compact /></View>
                      ))}
                      {/* Keeps a lone last board half width */}
                      {rest.length % 2 === 1 && <View style={styles.gridCell} />}
                    </View>
                  )}
                </>
              ) : (
                <View style={styles.empty}>
                  <Text style={styles.emptyTitle}>No boards yet</Text>
                  <Text style={styles.emptyBody}>
                    {data.is_self
                      ? 'Boards you make show here for anyone who visits.'
                      : `When ${name} makes a board, it'll show here.`}
                  </Text>
                </View>
              )}
            </View>
          )}

          {!hidden && followedBrands.length > 0 && (
            <View style={styles.brands}>
              <Text style={styles.brandsLabel}>Follows</Text>
              <View style={styles.brandRow}>
                {followedBrands.map(brand => (
                  <Pressable key={brand.id} style={styles.brandChip} onPress={() => router.push(`/brand/${brand.id}`)} accessibilityRole="link">
                    <Text style={styles.brandChipText}>{brand.name}</Text>
                  </Pressable>
                ))}
              </View>
            </View>
          )}
        </Animated.ScrollView>
      )}

      {state === 'ready' && bar && (
        <View style={[styles.bar, { paddingBottom: insets.bottom + Spacing[4] }]}>
          {bar}
        </View>
      )}
      {safety.sheet}
    </View>
    </WebFrame>
  );
}

function BoardTile({ board, compact = false }: { board: PublicProfileBoard; compact?: boolean }) {
  return (
    <Pressable
      onPress={() => router.push(`/board/${board.id}`)}
      accessibilityRole="button"
      accessibilityLabel={`${board.name}, ${plural(board.item_count, 'piece')}`}
    >
      <BoardBento board={board} />
      <View style={styles.tileInfo}>
        <Text style={compact ? styles.tileNameCompact : styles.tileName} numberOfLines={1}>{board.name}</Text>
        <Text style={styles.tileCount}>{plural(board.item_count, 'piece')}</Text>
      </View>
    </Pressable>
  );
}

const AVATAR = 64;

const styles = StyleSheet.create({
  root:         { flex: 1, backgroundColor: Colors.bg },
  topBar:       { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', height: 44, paddingHorizontal: Spacing.screen },
  topBarTitle:  { ...Typography.cardTitle, color: Colors.text, flex: 1, textAlign: 'center', marginHorizontal: Spacing[4] },
  topBarSpacer: { width: 22 },
  center:       { flex: 1, alignItems: 'center', justifyContent: 'center' },

  content:      { paddingHorizontal: Spacing.screen, paddingTop: Spacing[5] },
  avatar:       { width: AVATAR, height: AVATAR, borderRadius: AVATAR / 2, backgroundColor: Colors.accent, alignItems: 'center', justifyContent: 'center', overflow: 'hidden', marginBottom: Spacing[5] },
  avatarText:   { ...Typography.headline, color: Colors.text },
  name:         { ...Typography.display, color: Colors.text },
  handle:       { ...Typography.body, color: Colors.textMuted, marginTop: Spacing[1] },
  bio:          { ...Typography.body, color: Colors.text, marginTop: Spacing[4], maxWidth: 420 },
  statsRow:     { flexDirection: 'row', flexWrap: 'wrap', marginTop: Spacing[4] },
  statItem:     { flexDirection: 'row', alignItems: 'center' },
  stats:        { ...Typography.label, color: Colors.textMuted, fontVariant: ['tabular-nums'] },
  statsLink:    { color: Colors.text },
  notice:       { ...Typography.body, color: Colors.textMuted, marginTop: Spacing[6], maxWidth: 360 },

  boards:       { marginTop: Spacing[6], gap: Spacing[6] },
  grid:         { flexDirection: 'row', flexWrap: 'wrap', columnGap: Spacing[4], rowGap: Spacing[6] },
  gridCell:     { flexBasis: '45%', flexGrow: 1 },
  tileInfo:     { paddingTop: Spacing[3], gap: 2 },
  tileName:     { ...Typography.headline, color: Colors.text },
  tileNameCompact: { ...Typography.cardTitle, color: Colors.text },
  tileCount:    { ...Typography.caption, color: Colors.textMuted },

  empty:        { paddingVertical: Spacing[6], borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: Colors.borderStrong },
  emptyTitle:   { ...Typography.headline, color: Colors.text, marginBottom: Spacing[2] },
  emptyBody:    { ...Typography.body, color: Colors.textMuted, maxWidth: 320 },

  brands:       { marginTop: Spacing[6] + Spacing[4] },
  brandsLabel:  { ...Typography.label, color: Colors.textMuted, marginBottom: Spacing[3] },
  brandRow:     { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing[3] },
  brandChip:    { paddingHorizontal: Spacing[4], paddingVertical: Spacing[2], borderRadius: Radius.full, borderWidth: 1, borderColor: Colors.border, backgroundColor: Colors.surface },
  brandChipText:{ ...Typography.caption, color: Colors.text },

  message:      { flex: 1, paddingHorizontal: Spacing.screen, paddingTop: Spacing[6] },
  messageTitle: { ...Typography.display, color: Colors.text, marginBottom: Spacing[4] },
  messageBody:  { ...Typography.body, color: Colors.textMuted, maxWidth: 320 },
  retry:        { flex: 0, marginTop: Spacing[6], alignSelf: 'flex-start', paddingHorizontal: Spacing[6] },

  // Sticky bottom action, matching "Shop at" on product detail.
  bar: {
    position: 'absolute', left: 0, right: 0, bottom: 0,
    flexDirection: 'row', gap: Spacing[3],
    paddingHorizontal: Spacing.screen, paddingTop: Spacing[4],
    backgroundColor: Colors.bg,
    borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: Colors.border,
  },
  barBtn:       { flex: 1, backgroundColor: Colors.accent, borderRadius: Radius.full, paddingVertical: 16, alignItems: 'center' },
  barBtnQuiet:  { backgroundColor: Colors.stoneSoft },
  barBtnSelected: { backgroundColor: Colors.accentLime },
  barBtnText:   { ...Typography.cardTitle, color: Colors.text },
});
