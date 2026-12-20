import { useCallback, useEffect, useState } from 'react';
import { View, Text, ScrollView, Pressable, StyleSheet } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { Image } from 'expo-image';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuthStore } from '@/store/useAuthStore';
import { useBoardStore } from '@/store/useBoardStore';
import { supabase } from '@/lib/supabase';
import { fetchFollowedBrands } from '@/lib/social';
import { Colors, Radius, Typography, Spacing, serifTracking } from '@/lib/theme';
import { notify } from '@/lib/alerts';
import { goBack, openProduct } from '@/lib/navigation';
import { pickAndUploadImage } from '@/lib/uploadImage';
import { CameraIcon, ChevronLeftIcon, GearIcon } from '@/components/Icons';
import { BoardCard } from './(tabs)/boards';
import { webColumn } from '@/components/WebFrame';
import { Brand, BoardItem } from '@/types';

const BOARDS_PREVIEW_COUNT = 4;
// Column the profile reads in on wide web windows; the top bar matches it.
const PROFILE_MAX_WIDTH = 800;

export default function ProfileScreen() {
  const insets = useSafeAreaInsets();
  const { profile, updateProfile } = useAuthStore();
  const { boards, fetchBoards } = useBoardStore();
  const [followerCount,  setFollowerCount]  = useState(0);
  const [followingCount, setFollowingCount] = useState(0);
  const [followedBrands, setFollowedBrands] = useState<Brand[]>([]);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);

  async function changeAvatar() {
    if (!profile) return;
    setUploadingAvatar(true);
    const { url, error } = await pickAndUploadImage('avatars', profile.id, 'avatar');
    if (error) notify('Couldn\'t update photo', error);
    else if (url) {
      const { error: saveError } = await updateProfile({ avatar_url: url });
      if (saveError) notify('Couldn\'t save photo', saveError);
    }
    setUploadingAvatar(false);
  }

  useEffect(() => {
    if (!profile) return;
    fetchBoards();
    fetchFollowedBrands(profile.id).then(setFollowedBrands);
  }, [profile]);

  // On every focus, so following or unfollowing from a list (#100) shows
  // when you come back.
  const profileId = profile?.id;
  useFocusEffect(useCallback(() => {
    if (!profileId) return;
    supabase.from('follows').select('id', { count: 'exact', head: true }).eq('following_id', profileId)
      .then(({ count }) => setFollowerCount(count ?? 0));
    supabase.from('follows').select('id', { count: 'exact', head: true }).eq('follower_id', profileId)
      .then(({ count }) => setFollowingCount(count ?? 0));
  }, [profileId]));

  const ownedBoards = boards.filter(b => b.isOwner);
  const totalSaved = boards.reduce((n, b) => n + (b.board_items?.length ?? 0), 0);

  // Recently purchased — derived from boards already in the store, no
  // separate fetch needed. Owned boards only: marking something purchased
  // is a statement about your own buying behavior, not a collaborator's.
  const recentlyPurchased = ownedBoards
    .flatMap(b => (b.board_items ?? []).filter((i): i is BoardItem & { purchased_at: string } => !!i.purchased_at))
    .sort((a, b) => new Date(b.purchased_at).getTime() - new Date(a.purchased_at).getTime())
    .slice(0, 10);

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      <View style={[styles.topBar, webColumn(PROFILE_MAX_WIDTH)]}>
        {/* Pushed from the header (no longer a tab), so it needs a way back */}
        <Pressable onPress={() => goBack('/(tabs)/feed')} hitSlop={11} accessibilityRole="button" accessibilityLabel="Back">
          <ChevronLeftIcon />
        </Pressable>
        <Pressable style={styles.gearBtn} onPress={() => router.push('/settings')} hitSlop={8}>
          <GearIcon color={Colors.text} size={22} />
        </Pressable>
      </View>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false} scrollsToTop={true}>

        {/* Avatar + name + bio */}
        <View style={styles.hero}>
          <Pressable style={styles.avatarWrap} onPress={changeAvatar} disabled={uploadingAvatar}>
            <View style={styles.avatar}>
              {profile?.avatar_url ? (
                <Image source={{ uri: profile.avatar_url }} style={StyleSheet.absoluteFill} contentFit="cover" />
              ) : (
                <Text style={styles.avatarText}>{(profile?.display_name ?? profile?.username ?? '?')[0].toUpperCase()}</Text>
              )}
            </View>
            <View style={styles.avatarCameraBadge}>
              <CameraIcon color={Colors.text} size={13} />
            </View>
          </Pressable>
          <Text style={styles.displayName}>{profile?.display_name ?? profile?.username}</Text>
          <Text style={styles.username}>@{profile?.username}</Text>
          {profile?.bio ? <Text style={styles.bio}>{profile.bio}</Text> : null}
          <Pressable style={styles.editProfileBtn} onPress={() => router.push('/edit-profile')}>
            <Text style={styles.editProfileText}>Edit profile</Text>
          </Pressable>
        </View>

        {/* Stats */}
        <View style={styles.statsRow}>
          {([
            { value: boards.length, label: boards.length === 1 ? 'Board' : 'Boards' },
            { value: totalSaved,    label: 'Saved' },
            { value: followerCount, label: followerCount === 1 ? 'Follower' : 'Followers', kind: 'followers' },
            { value: followingCount,label: 'Following', kind: 'following' },
          ] as { value: number; label: string; kind?: 'followers' | 'following' }[]).map(s => {
            const body = (
              <>
                <Text style={styles.statValue}>{s.value}</Text>
                <Text style={styles.statLabel}>{s.label}</Text>
              </>
            );
            // Followers and following open their lists (#100).
            return s.kind && profile ? (
              <Pressable
                key={s.label}
                style={styles.stat}
                onPress={() => router.push({ pathname: '/follows/[id]', params: { id: profile.id, kind: s.kind!, name: profile.display_name ?? profile.username } })}
                accessibilityRole="button"
                accessibilityLabel={`${s.value} ${s.label}`}
              >
                {body}
              </Pressable>
            ) : (
              <View key={s.label} style={styles.stat}>{body}</View>
            );
          })}
        </View>

        {followedBrands.length > 0 && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Brands you follow</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.brandRow} scrollsToTop={false}>
              {followedBrands.map(brand => (
                <Pressable key={brand.id} style={styles.brandChip} onPress={() => router.push(`/brand/${brand.id}`)}>
                  <Text style={styles.brandChipText}>{brand.name}</Text>
                </Pressable>
              ))}
            </ScrollView>
          </View>
        )}

        {recentlyPurchased.length > 0 && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Recently purchased</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.purchasedRow} scrollsToTop={false}>
              {recentlyPurchased.map(item => (
                <Pressable key={item.product_id} style={styles.purchasedCard} onPress={() => openProduct(item.product_id)}>
                  <Image source={{ uri: item.product_data?.image }} style={styles.purchasedImg} contentFit="cover" />
                  <Text style={styles.purchasedName} numberOfLines={1}>{item.product_data?.name}</Text>
                </Pressable>
              ))}
            </ScrollView>
          </View>
        )}

        {ownedBoards.length > 0 && (
          <View style={styles.section}>
            <View style={styles.sectionHeaderRow}>
              <Text style={styles.sectionTitle}>Your boards</Text>
              {ownedBoards.length > BOARDS_PREVIEW_COUNT && (
                <Pressable onPress={() => router.push('/(tabs)/boards')}>
                  <Text style={styles.seeAll}>See all</Text>
                </Pressable>
              )}
            </View>
            <View style={styles.boardsGrid}>
              {ownedBoards.slice(0, BOARDS_PREVIEW_COUNT).map(board => <BoardCard key={board.id} board={board} style={styles.boardCard} />)}
            </View>
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root:        { flex: 1, backgroundColor: Colors.bg },
  topBar:      { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', height: 44, paddingHorizontal: Spacing.screen },
  gearBtn:     { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  content:     { paddingHorizontal: 20, paddingBottom: 100, maxWidth: PROFILE_MAX_WIDTH, alignSelf: 'center', width: '100%' },
  hero:        { alignItems: 'center', paddingVertical: Spacing[6] },
  avatarWrap:  { width: 72, height: 72, marginBottom: Spacing[3], position: 'relative' },
  avatar:      { width: 72, height: 72, borderRadius: 36, backgroundColor: Colors.accent, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  avatarText:  { ...Typography.display, color: '#fff' },
  avatarCameraBadge: {
    position: 'absolute', bottom: -2, right: -2, width: 26, height: 26, borderRadius: 13,
    backgroundColor: Colors.accentLime, alignItems: 'center', justifyContent: 'center',
    borderWidth: 2, borderColor: Colors.bg,
  },
  displayName: { ...Typography.headline, color: Colors.text, marginBottom: Spacing[1] },
  username:    { ...Typography.body, color: Colors.textMuted },
  bio:         { ...Typography.body, color: Colors.text, textAlign: 'center', marginTop: Spacing[3], paddingHorizontal: 12, lineHeight: 20 },
  editProfileBtn: { marginTop: Spacing[3], paddingHorizontal: 16, paddingVertical: Spacing[3], borderRadius: Radius.full, borderWidth: 1.5, borderColor: Colors.border },
  editProfileText: { ...Typography.cardTitle, color: Colors.text },
  statsRow:    { flexDirection: 'row', justifyContent: 'space-around', paddingVertical: Spacing[5], backgroundColor: Colors.surface, borderRadius: Radius.card, marginTop: Spacing[4] },
  stat:        { alignItems: 'center' },
  statValue:   { ...Typography.display, fontSize: 24, color: Colors.text, letterSpacing: serifTracking(24) },
  statLabel:   { ...Typography.label, color: Colors.textMuted, marginTop: Spacing[1] },
  section:        { marginTop: Spacing[6] },
  sectionHeaderRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  sectionTitle:   { ...Typography.headlineSans, fontSize: 16, color: Colors.text, marginBottom: Spacing[3] },
  seeAll:         { ...Typography.caption, color: Colors.accent },
  brandRow:       { gap: Spacing[3] },
  brandChip:      { paddingHorizontal: 14, paddingVertical: Spacing[2], borderRadius: Radius.full, borderWidth: 1.5, borderColor: Colors.border, backgroundColor: Colors.surface },
  brandChipText:  { ...Typography.cardTitle, color: Colors.text },
  purchasedRow:   { gap: Spacing[3] },
  purchasedCard:  { width: 110 },
  purchasedImg:   { width: 110, height: 138, borderRadius: Radius.card, backgroundColor: Colors.stoneSoft, marginBottom: Spacing[1] },
  purchasedName:  { ...Typography.caption, color: Colors.text },
  boardsGrid:     { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing[3] },
  boardCard:      { width: '48%' },
});
