import { useEffect, useRef } from 'react';
import { View, Text, Pressable, StyleSheet, Modal, Animated, TouchableWithoutFeedback } from 'react-native';
import { Colors, Radius, Typography, Spacing } from '@/lib/theme';

export interface ActionSheetOption {
  label: string;
  destructive?: boolean;
  onPress: () => void;
}

interface Props {
  visible: boolean;
  title?: string;
  message?: string;
  options: ActionSheetOption[];
  onCancel: () => void;
}

// Alert.alert's options-array form (used for Android previously) is just as
// invisible on web as the plain confirm form — same root cause as alerts.ts.
// This is the bottom-sheet equivalent, same visual pattern as Save/Share/Invite.
export function ActionSheet({ visible, title, message, options, onCancel }: Props) {
  const slideAnim = useRef(new Animated.Value(400)).current;

  useEffect(() => {
    if (visible) Animated.spring(slideAnim, { toValue: 0, useNativeDriver: true, bounciness: 4 }).start();
  }, [visible]);

  function close(action?: () => void) {
    Animated.timing(slideAnim, { toValue: 400, duration: 200, useNativeDriver: true }).start(() => {
      onCancel();
      action?.();
    });
  }

  if (!visible) return null;

  return (
    <Modal transparent visible={visible} onRequestClose={() => close()} animationType="none">
      <TouchableWithoutFeedback onPress={() => close()}>
        <View style={styles.backdrop} />
      </TouchableWithoutFeedback>
      <View style={styles.sheetWrap}>
        <Animated.View style={[styles.sheet, { transform: [{ translateY: slideAnim }] }]}>
          <View style={styles.handle} />
          {(title || message) && (
            <View style={styles.header}>
              {title ? <Text style={styles.title}>{title}</Text> : null}
              {message ? <Text style={styles.message}>{message}</Text> : null}
            </View>
          )}
          {options.map((opt, i) => (
            <Pressable key={i} style={styles.row} onPress={() => close(opt.onPress)}>
              <Text style={[styles.label, opt.destructive && styles.labelDestructive]}>{opt.label}</Text>
            </Pressable>
          ))}
          <Pressable style={styles.cancelRow} onPress={() => close()}>
            <Text style={styles.cancelLabel}>Cancel</Text>
          </Pressable>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop:  { ...StyleSheet.absoluteFill, backgroundColor: Colors.overlay },
  sheetWrap: { flex: 1, justifyContent: 'flex-end' },
  sheet:     { backgroundColor: Colors.surface, borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingBottom: 20 },
  handle:    { width: 36, height: 4, borderRadius: 2, backgroundColor: Colors.border, alignSelf: 'center', marginTop: 12, marginBottom: 8 },
  header:    { paddingHorizontal: Spacing.screen, paddingTop: Spacing[3], paddingBottom: Spacing[4], alignItems: 'center', gap: Spacing[1] },
  title:     { ...Typography.cardTitle, color: Colors.text, textAlign: 'center' },
  message:   { ...Typography.caption, color: Colors.textMuted, textAlign: 'center' },
  row:       { paddingVertical: 16, paddingHorizontal: Spacing.screen, borderTopWidth: 1, borderTopColor: Colors.border, alignItems: 'center' },
  label:     { ...Typography.body, color: Colors.text },
  labelDestructive: { color: Colors.destructive },
  cancelRow: { paddingVertical: 16, paddingHorizontal: Spacing.screen, marginTop: 8, alignItems: 'center' },
  cancelLabel: { ...Typography.cardTitle, color: Colors.textMuted },
});
