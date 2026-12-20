import { View, Text, Switch, StyleSheet, Pressable } from 'react-native';
import { Colors, Radius, Typography, Spacing } from '@/lib/theme';
import * as haptics from '@/lib/haptics';

// The board privacy setting (#201), shared by the new-board and edit-board
// sheets. A native switch, on = private, tinted chartreuse (the selected
// state). The line under it says who can see the board either way.
export function PrivacySwitch({ isPrivate, onChange }: { isPrivate: boolean; onChange: (next: boolean) => void }) {
  function set(next: boolean) {
    haptics.onboardingSelect();
    onChange(next);
  }
  return (
    <Pressable
      style={styles.row}
      onPress={() => set(!isPrivate)}
      accessibilityRole="switch"
      accessibilityState={{ checked: isPrivate }}
      accessibilityLabel="Private"
      accessibilityHint={isPrivate ? 'Only you can see this board' : 'Anyone can see this board on your profile'}
    >
      <View style={styles.text}>
        <Text style={styles.label}>Private</Text>
        <Text style={styles.caption}>
          {isPrivate ? 'Only you can see it.' : 'Anyone can see it on your profile.'}
        </Text>
      </View>
      <Switch
        value={isPrivate}
        onValueChange={set}
        trackColor={{ true: Colors.accentLime, false: Colors.border }}
        ios_backgroundColor={Colors.border}
        importantForAccessibility="no-hide-descendants"
        accessibilityElementsHidden
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row:     { flexDirection: 'row', alignItems: 'center', gap: Spacing[4], paddingHorizontal: Spacing[5], paddingVertical: Spacing[4], borderRadius: Radius.input, backgroundColor: Colors.surface },
  text:    { flex: 1 },
  label:   { ...Typography.cardTitle, color: Colors.text },
  caption: { ...Typography.caption, color: Colors.textMuted, marginTop: 2 },
});
