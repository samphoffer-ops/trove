import { View, Text, Pressable, StyleSheet } from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuthStore } from '@/store/useAuthStore';
import { TroveMark } from '@/components/TroveMark';
import { Colors, Radius, Typography, Spacing, DisplayScaling } from '@/lib/theme';

// Shown once, right after an account is deleted (#29). The session is
// already cleared (useAuthStore.deleteAccount); Done goes to the sign-in
// screen. No back gesture: there's nothing to go back to.
export default function AccountDeleted() {
  const insets = useSafeAreaInsets();
  const clearAccountDeleted = useAuthStore(s => s.clearAccountDeleted);

  function done() {
    clearAccountDeleted();
    router.replace('/');
  }

  return (
    <View style={[styles.root, { paddingTop: insets.top, paddingBottom: Math.max(insets.bottom, Spacing[4]) }]}>
      <View style={styles.body}>
        <TroveMark size={56} color={Colors.accent} />
        <Text {...DisplayScaling} style={styles.title} accessibilityRole="header">account deleted</Text>
        <Text style={styles.copy}>
          Your profile, boards, saved pieces, photos and messages have been permanently deleted.
        </Text>
        <Text style={styles.copy}>Thanks for spending time on Trove.</Text>
      </View>
      <Pressable
        style={({ pressed }) => [styles.doneBtn, pressed && styles.pressed]}
        onPress={done}
        accessibilityRole="button"
      >
        <Text style={styles.doneText}>Done</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  root:     { flex: 1, backgroundColor: Colors.bg, paddingHorizontal: Spacing.screen },
  body:     { flex: 1, justifyContent: 'center' },
  title:    { ...Typography.displayXl, color: Colors.text, marginTop: Spacing[6], marginBottom: Spacing[4] },
  copy:     { ...Typography.body, color: Colors.textMuted, marginBottom: Spacing[3], maxWidth: 340 },
  doneBtn:  { backgroundColor: Colors.accent, borderRadius: Radius.full, paddingVertical: 16, alignItems: 'center' },
  pressed:  { opacity: 0.85 },
  doneText: { ...Typography.cardTitle, color: Colors.surface },
});
