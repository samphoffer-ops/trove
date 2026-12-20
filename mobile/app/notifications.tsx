import { useCallback, useEffect, useState } from 'react';
import { View, Text, ScrollView, Pressable, StyleSheet, Switch, AppState, Linking } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Colors, Radius, Typography, Spacing, DisplayScaling, OneLineHeader } from '@/lib/theme';
import { ChevronLeftIcon } from '@/components/Icons';
import { WebFrame } from '@/components/WebFrame';
import { goBack } from '@/lib/navigation';
import { notify } from '@/lib/alerts';
import * as haptics from '@/lib/haptics';
import { useAuthStore } from '@/store/useAuthStore';
import {
  DEFAULT_PREFERENCES, fetchPushPreferences, getPushPermission, pushSupported,
  requestPushPermission, savePushPreference,
  type PushPermission, type PushPreferences, type PushType,
} from '@/lib/push';

// Settings → Notifications (#102): turn notifications on if iOS hasn't
// been asked yet (or send people to iOS Settings if they said no), and
// switch each type on or off. The switches are stored server-side
// (notification_preferences, migration 052), so send-push respects them.

const ROWS: { type: PushType; title: string; detail: string }[] = [
  { type: 'messages',    title: 'Messages',      detail: 'When someone sends you a piece or a note' },
  { type: 'followers',   title: 'New followers', detail: 'When someone starts following you' },
  { type: 'price_drops', title: 'Price drops',   detail: 'When something you saved gets cheaper' },
];

export default function NotificationSettings() {
  const insets = useSafeAreaInsets();
  const userId = useAuthStore(s => s.user?.id);
  const [permission, setPermission] = useState<PushPermission | null>(null);
  const [prefs, setPrefs] = useState<PushPreferences>(DEFAULT_PREFERENCES);
  const [loaded, setLoaded] = useState(false);

  const refreshPermission = useCallback(() => {
    getPushPermission().then(setPermission).catch(() => setPermission('denied'));
  }, []);

  useEffect(() => {
    refreshPermission();
    fetchPushPreferences().then(p => { setPrefs(p); setLoaded(true); }).catch(() => setLoaded(true));
    // Coming back from iOS Settings: pick up the new answer.
    const sub = AppState.addEventListener('change', s => { if (s === 'active') refreshPermission(); });
    return () => sub.remove();
  }, [refreshPermission]);

  async function toggle(type: PushType, on: boolean) {
    if (!userId) return;
    haptics.onboardingSelect();
    setPrefs(p => ({ ...p, [type]: on }));
    const { error } = await savePushPreference(userId, type, on);
    if (error) {
      setPrefs(p => ({ ...p, [type]: !on }));
      notify('Couldn’t save that', 'Try again in a moment.');
    }
  }

  async function turnOn() {
    if (permission === 'denied') { Linking.openSettings(); return; }
    setPermission(await requestPushPermission());
  }

  const off = permission === 'undetermined' || permission === 'denied';

  return (
    <WebFrame maxWidth={960}>
    <View style={[styles.root, { paddingTop: insets.top }]}>
      <View style={styles.topBar}>
        <Pressable onPress={() => goBack('/settings')} hitSlop={11} accessibilityRole="button" accessibilityLabel="Back">
          <ChevronLeftIcon />
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <Text {...DisplayScaling} {...OneLineHeader} style={styles.pageLabel} accessibilityRole="header">notifications</Text>

        {!pushSupported ? (
          <Text style={styles.note}>Notifications come to the Trove app on your phone.</Text>
        ) : off ? (
          <View style={styles.callout}>
            <Text style={styles.calloutTitle}>Notifications are off</Text>
            <Text style={styles.calloutBody}>
              {permission === 'denied'
                ? 'Turn them on for Trove in iOS Settings to hear about replies and price drops.'
                : 'Hear about replies, new followers and price drops on things you saved.'}
            </Text>
            <Pressable style={({ pressed }) => [styles.calloutBtn, pressed && styles.pressed]} onPress={turnOn} accessibilityRole="button">
              <Text style={styles.calloutBtnText}>{permission === 'denied' ? 'Open Settings' : 'Turn on notifications'}</Text>
            </Pressable>
          </View>
        ) : null}

        {ROWS.map(row => (
          <View key={row.type} style={styles.row}>
            <View style={styles.rowText}>
              <Text style={styles.rowTitle}>{row.title}</Text>
              <Text style={styles.rowDetail}>{row.detail}</Text>
            </View>
            <Switch
              value={prefs[row.type]}
              onValueChange={on => toggle(row.type, on)}
              disabled={!loaded}
              trackColor={{ true: Colors.accentLime, false: Colors.border }}
              ios_backgroundColor={Colors.border}
              accessibilityLabel={row.title}
            />
          </View>
        ))}
      </ScrollView>
    </View>
    </WebFrame>
  );
}

const styles = StyleSheet.create({
  root:        { flex: 1, backgroundColor: Colors.bg },
  topBar:      { flexDirection: 'row', alignItems: 'center', height: 44, paddingHorizontal: Spacing.screen },
  pageLabel:   { ...Typography.displayXl, color: Colors.text, paddingTop: Spacing[4], marginBottom: Spacing[6] },
  content:     { paddingHorizontal: Spacing.screen, paddingBottom: 100 },
  note:        { ...Typography.body, color: Colors.textMuted, marginBottom: Spacing[5] },

  callout:        { backgroundColor: Colors.surface, borderRadius: Radius.modal, padding: Spacing[5], marginBottom: Spacing[5], gap: Spacing[3] },
  calloutTitle:   { ...Typography.headline, color: Colors.text },
  calloutBody:    { ...Typography.body, color: Colors.textMuted },
  calloutBtn:     { backgroundColor: Colors.accent, borderRadius: Radius.full, paddingVertical: 14, alignItems: 'center', marginTop: Spacing[2] },
  calloutBtnText: { ...Typography.cardTitle, color: Colors.text },
  pressed:        { opacity: 0.7 },

  row:       { flexDirection: 'row', alignItems: 'center', gap: Spacing[4], paddingVertical: Spacing[4], borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: Colors.border },
  rowText:   { flex: 1, gap: 2 },
  rowTitle:  { ...Typography.body, color: Colors.text },
  rowDetail: { ...Typography.caption, color: Colors.textMuted },
});
