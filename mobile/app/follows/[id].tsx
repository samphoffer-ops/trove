import { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, Pressable, StyleSheet, FlatList, ActivityIndicator } from 'react-native';
import { useLocalSearchParams, router } from 'expo-router';
import { Image } from 'expo-image';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChevronLeftIcon } from '@/components/Icons';
import { WebFrame } from '@/components/WebFrame';
import { useAuthStore } from '@/store/useAuthStore';
import { fetchFollowList, followUser, unfollowUser, FollowKind, FollowPerson, FOLLOW_PAGE_SIZE } from '@/lib/follows';
import { notify } from '@/lib/alerts';
import * as haptics from '@/lib/haptics';
import { goBack } from '@/lib/navigation';
import { Colors, Radius, Typography, Spacing, DisplayScaling, Animation, serifTracking } from '@/lib/theme';

// Someone's followers or following (#100), newest first. The two lists are
// one screen: the title is the switch, set large in the serif with the
// list you're not on muted, so the header is the editorial moment rather
// than a segmented control. People you have a block with never appear
// (migration 056 leaves them out server-side).

const MAX_WIDTH = 560;
const AVATAR = 44;

export default function FollowList() {
  const params = useLocalSearchParams<{ id: string; kind?: string; name?: string }>();
  const id = params.id;
  const insets = useSafeAreaInsets();
  const me = useAuthStore(s => s.user?.id);
  const [kind, setKind] = useState<FollowKind>(params.kind === 'following' ? 'following' : 'followers');
  const [people, setPeople] = useState<FollowPerson[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [busyIds, setBusyIds] = useState<Set<string>>(new Set());
  // Ignores a response for the list you've already switched away from.
  const request = useRef(0);

  const load = useCallback(async (which: FollowKind) => {
    if (!id) return;
    const n = ++request.current;
    setState('loading');
    setPeople([]);
    try {
      const page = await fetchFollowList(id, which);
      if (n !== request.current) return;
      setPeople(page);
      setHasMore(page.length === FOLLOW_PAGE_SIZE);
      setState('ready');
    } catch {
      if (n === request.current) setState('error');
    }
  }, [id]);

  useEffect(() => { load(kind); }, [kind, load]);

  async function loadMore() {
    if (!id || !hasMore || loadingMore || state !== 'ready' || people.length === 0) return;
    const n = request.current;
    setLoadingMore(true);
    try {
      const page = await fetchFollowList(id, kind, people[people.length - 1].followed_at);
      if (n !== request.current) return;
      setPeople(prev => [...prev, ...page.filter(p => !prev.some(q => q.id === p.id))]);
      setHasMore(page.length === FOLLOW_PAGE_SIZE);
    } catch {
      // Keeps what's shown; scrolling to the end again retries.
    } finally {
      setLoadingMore(false);
    }
  }

  function switchTo(next: FollowKind) {
    if (next === kind) return;
    haptics.onboardingSelect();
    setKind(next);
  }

  async function toggleFollow(person: FollowPerson) {
    if (busyIds.has(person.id)) return;
    const next = !person.i_follow;
    haptics.onboardingSelect();
    setBusyIds(s => new Set(s).add(person.id));
    setPeople(list => list.map(p => (p.id === person.id ? { ...p, i_follow: next } : p)));
    const error = next ? await followUser(person.id) : await unfollowUser(person.id);
    if (error) {
      setPeople(list => list.map(p => (p.id === person.id ? { ...p, i_follow: !next } : p)));
      notify(next ? 'Couldn\'t follow' : 'Couldn\'t unfollow', 'Check your connection and try again.');
    }
    setBusyIds(s => { const n = new Set(s); n.delete(person.id); return n; });
  }

  const isMine = id === me;
  const who = params.name?.trim();
  const emptyTitle = kind === 'followers' ? 'No followers yet' : 'Not following anyone';
  const emptyBody = kind === 'followers'
    ? (isMine ? 'When someone follows you, they\'ll show up here.' : `When someone follows ${who ?? 'them'}, they'll show up here.`)
    : (isMine ? 'Follow people from their profile to see them here.' : `${who ?? 'They'} hasn't followed anyone yet.`);

  const header = (
    <View style={styles.header}>
      {who ? <Text style={styles.eyebrow} numberOfLines={1}>{isMine ? 'You' : who}</Text> : null}
      <View style={styles.switch} accessibilityRole="tablist">
        {(['followers', 'following'] as const).map(k => (
          <Pressable
            key={k}
            onPress={() => switchTo(k)}
            accessibilityRole="tab"
            accessibilityState={{ selected: kind === k }}
            hitSlop={{ top: 8, bottom: 8 }}
          >
            <Text {...DisplayScaling} style={[styles.switchText, kind !== k && styles.switchTextMuted]}>
              {k === 'followers' ? 'Followers' : 'Following'}
            </Text>
          </Pressable>
        ))}
      </View>
    </View>
  );

  return (
    <WebFrame maxWidth={MAX_WIDTH}>
    <View style={[styles.root, { paddingTop: insets.top }]}>
      <View style={styles.topBar}>
        <Pressable onPress={() => goBack('/(tabs)/feed')} hitSlop={11} accessibilityRole="button" accessibilityLabel="Back">
          <ChevronLeftIcon />
        </Pressable>
      </View>

      <FlatList
        data={state === 'ready' ? people : []}
        keyExtractor={p => p.id}
        ListHeaderComponent={header}
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + Spacing[6] }]}
        onEndReached={loadMore}
        onEndReachedThreshold={0.5}
        showsVerticalScrollIndicator={false}
        renderItem={({ item }) => (
          <PersonRow
            person={item}
            isMe={item.id === me}
            busy={busyIds.has(item.id)}
            onToggle={() => toggleFollow(item)}
          />
        )}
        ListEmptyComponent={
          state === 'loading' ? (
            <View style={styles.status}><ActivityIndicator color={Colors.accent} /></View>
          ) : state === 'error' ? (
            <View style={styles.status}>
              <Text style={styles.emptyTitle}>Couldn't load</Text>
              <Text style={styles.emptyBody}>Check your connection and try again.</Text>
              <Pressable style={styles.retry} onPress={() => load(kind)} accessibilityRole="button">
                <Text style={styles.pillText}>Try again</Text>
              </Pressable>
            </View>
          ) : (
            <View style={styles.status}>
              <Text style={styles.emptyTitle}>{emptyTitle}</Text>
              <Text style={styles.emptyBody}>{emptyBody}</Text>
            </View>
          )
        }
        ListFooterComponent={loadingMore ? <ActivityIndicator style={styles.more} color={Colors.textMuted} /> : undefined}
      />
    </View>
    </WebFrame>
  );
}

function PersonRow({ person, isMe, busy, onToggle }: { person: FollowPerson; isMe: boolean; busy: boolean; onToggle: () => void }) {
  const name = person.display_name?.trim() || person.username;
  return (
    <Pressable
      style={styles.row}
      onPress={() => router.push(`/user/${person.id}`)}
      accessibilityRole="button"
      accessibilityLabel={`${name}, @${person.username}`}
      accessibilityHint="Opens their profile"
    >
      <View style={styles.avatar}>
        {person.avatar_url ? (
          <Image source={{ uri: person.avatar_url }} style={StyleSheet.absoluteFill} contentFit="cover" transition={Animation.micro} />
        ) : (
          <Text style={styles.avatarText}>{name[0]?.toUpperCase() ?? '?'}</Text>
        )}
      </View>
      <View style={styles.rowText}>
        <Text style={styles.rowName} numberOfLines={1}>{name}</Text>
        <Text style={styles.rowHandle} numberOfLines={1}>@{person.username}</Text>
      </View>
      {!isMe && (
        <Pressable
          style={[styles.pill, person.i_follow && styles.pillSelected]}
          onPress={onToggle}
          disabled={busy}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityState={{ selected: person.i_follow, busy }}
          accessibilityLabel={person.i_follow ? `Following ${name}` : `Follow ${name}`}
        >
          <Text style={styles.pillText}>{person.i_follow ? 'Following' : 'Follow'}</Text>
        </Pressable>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root:      { flex: 1, backgroundColor: Colors.bg },
  topBar:    { height: 44, justifyContent: 'center', paddingHorizontal: Spacing.screen },
  content:   { paddingHorizontal: Spacing.screen },

  header:    { paddingTop: Spacing[4], paddingBottom: Spacing[5] },
  eyebrow:   { ...Typography.label, color: Colors.textMuted, marginBottom: Spacing[2] },
  switch:    { flexDirection: 'row', alignItems: 'baseline', gap: Spacing[5] },
  switchText:{ ...Typography.display, fontSize: 34, lineHeight: 38, letterSpacing: serifTracking(34), color: Colors.text },
  switchTextMuted: { color: Colors.textLight },

  row:       { flexDirection: 'row', alignItems: 'center', gap: Spacing[4], paddingVertical: Spacing[4], borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: Colors.border },
  avatar:    { width: AVATAR, height: AVATAR, borderRadius: AVATAR / 2, backgroundColor: Colors.accent, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  avatarText:{ ...Typography.cardTitle, color: Colors.text },
  rowText:   { flex: 1, minWidth: 0 },
  rowName:   { ...Typography.cardTitle, color: Colors.text },
  rowHandle: { ...Typography.caption, color: Colors.textMuted },

  pill:      { paddingHorizontal: Spacing[5], paddingVertical: Spacing[3], borderRadius: Radius.full, backgroundColor: Colors.stoneSoft, minWidth: 96, alignItems: 'center' },
  pillSelected: { backgroundColor: Colors.accentLime },
  pillText:  { ...Typography.cardTitle, color: Colors.text },

  status:    { paddingTop: Spacing[6] },
  emptyTitle:{ ...Typography.headline, color: Colors.text, marginBottom: Spacing[2] },
  emptyBody: { ...Typography.body, color: Colors.textMuted, maxWidth: 320 },
  retry:     { marginTop: Spacing[5], alignSelf: 'flex-start', paddingHorizontal: Spacing[6], paddingVertical: Spacing[4], borderRadius: Radius.full, backgroundColor: Colors.stoneSoft },
  more:      { paddingVertical: Spacing[5] },
});
