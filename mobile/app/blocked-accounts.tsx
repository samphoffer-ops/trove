import { useEffect, useState } from 'react';
import { View, Text, ScrollView, Pressable, StyleSheet, ActivityIndicator } from 'react-native';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Colors, Radius, Typography, Spacing, DisplayScaling, OneLineHeader } from '@/lib/theme';
import { confirmAction, notify } from '@/lib/alerts';
import { fetchBlockedAccounts, unblockUser } from '@/lib/moderation';
import { useShareStore } from '@/store/useShareStore';
import { ChevronLeftIcon } from '@/components/Icons';
import { WebFrame } from '@/components/WebFrame';
import { goBack } from '@/lib/navigation';
import { Profile } from '@/types';

// Settings → Blocked accounts (#96): everyone you've blocked, and the one
// place to unblock someone whose thread is hidden from the inbox.
export default function BlockedAccounts() {
  const insets = useSafeAreaInsets();
  const { fetchInbox } = useShareStore();
  const [accounts, setAccounts] = useState<Profile[] | null>(null);

  useEffect(() => { fetchBlockedAccounts().then(setAccounts); }, []);

  function confirmUnblock(p: Profile) {
    const name = p.display_name ?? p.username;
    confirmAction(`Unblock ${name}?`, 'They\'ll be able to message you again.', 'Unblock', async () => {
      const error = await unblockUser(p.id);
      if (error) { notify('Couldn\'t unblock', 'Check your connection and try again.'); return; }
      setAccounts(prev => (prev ?? []).filter(a => a.id !== p.id));
      // Their messages show in the inbox again.
      fetchInbox();
    }, { destructive: false });
  }

  return (
    <WebFrame maxWidth={480}>
    <View style={[styles.root, { paddingTop: insets.top }]}>
      <View style={styles.topBar}>
        <Pressable onPress={() => goBack('/settings')} hitSlop={11} accessibilityRole="button" accessibilityLabel="Back">
          <ChevronLeftIcon />
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <Text {...DisplayScaling} {...OneLineHeader} style={styles.pageLabel} accessibilityRole="header">blocked</Text>

        {accounts === null ? (
          <ActivityIndicator color={Colors.accent} style={styles.loader} />
        ) : accounts.length === 0 ? (
          <Text style={styles.emptyBody}>
            No one. When you block someone, they can't message you and your conversation is hidden. They'll show up here.
          </Text>
        ) : (
          <>
            <Text style={styles.intro}>They can't message you, and your conversations with them are hidden.</Text>
            {accounts.map(p => {
              const name = p.display_name ?? p.username;
              return (
                <View key={p.id} style={styles.row}>
                  <Pressable
                    style={styles.who}
                    onPress={() => router.push(`/user/${p.id}`)}
                    accessibilityRole="button"
                    accessibilityLabel={`${name}, @${p.username}`}
                  >
                    <View style={styles.avatar}>
                      {p.avatar_url ? (
                        <Image source={{ uri: p.avatar_url }} style={StyleSheet.absoluteFill} contentFit="cover" />
                      ) : (
                        <Text style={styles.avatarText}>{name[0]?.toUpperCase()}</Text>
                      )}
                    </View>
                    <View style={styles.info}>
                      <Text style={styles.name} numberOfLines={1}>{name}</Text>
                      <Text style={styles.username} numberOfLines={1}>@{p.username}</Text>
                    </View>
                  </Pressable>
                  <Pressable
                    style={styles.unblockBtn}
                    onPress={() => confirmUnblock(p)}
                    accessibilityRole="button"
                    accessibilityLabel={`Unblock ${name}`}
                  >
                    <Text style={styles.unblockText}>Unblock</Text>
                  </Pressable>
                </View>
              );
            })}
          </>
        )}
      </ScrollView>
    </View>
    </WebFrame>
  );
}

const AVATAR = 44;

const styles = StyleSheet.create({
  root:      { flex: 1, backgroundColor: Colors.bg },
  topBar:    { flexDirection: 'row', alignItems: 'center', height: 44, paddingHorizontal: Spacing.screen },
  content:   { paddingHorizontal: Spacing.screen, paddingBottom: 100 },
  pageLabel: { ...Typography.displayXl, color: Colors.text, paddingTop: Spacing[4], marginBottom: Spacing[6] },
  loader:    { marginTop: Spacing[6] },
  intro:     { ...Typography.caption, color: Colors.textMuted, marginBottom: Spacing[3] },
  emptyBody: { ...Typography.body, color: Colors.textMuted, maxWidth: 300 },

  row: {
    flexDirection: 'row', alignItems: 'center', gap: Spacing[4],
    paddingVertical: Spacing[4],
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: Colors.border,
  },
  who:    { flex: 1, flexDirection: 'row', alignItems: 'center', gap: Spacing[4] },
  avatar: {
    width: AVATAR, height: AVATAR, borderRadius: Radius.pill,
    backgroundColor: Colors.accent,
    alignItems: 'center', justifyContent: 'center', overflow: 'hidden',
  },
  avatarText: { ...Typography.headlineSans, color: Colors.surface },
  info:       { flex: 1, gap: Spacing[1] },
  name:       { ...Typography.cardTitle, color: Colors.text },
  username:   { ...Typography.caption, color: Colors.textMuted },
  unblockBtn: {
    paddingHorizontal: Spacing[4], height: 34, justifyContent: 'center',
    borderRadius: Radius.pill, borderWidth: 1, borderColor: Colors.border,
  },
  unblockText: { ...Typography.label, color: Colors.text },
});
