import { useEffect, useState } from 'react';
import { View, Text, TextInput, Pressable, StyleSheet, ActivityIndicator } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useBoardStore } from '@/store/useBoardStore';
import { PrivacySwitch } from '@/components/PrivacySwitch';
import { Colors, Radius, Typography, Spacing } from '@/lib/theme';
import { notify, confirmAction } from '@/lib/alerts';
import { Board } from '@/types';

// Edit-board sheet (#201): rename the board and choose who can see it.
// Owner only, opened from the board's header. Presented as a native iOS
// form sheet like board/new (registered in app/_layout.tsx).
export default function EditBoardSheet() {
  // shared: the Board has a public link (#230), which going private ends.
  const { id, shared } = useLocalSearchParams<{ id: string; shared?: string }>();
  const insets = useSafeAreaInsets();
  const fetchBoardById = useBoardStore(s => s.fetchBoardById);
  const updateBoard = useBoardStore(s => s.updateBoard);
  const [board, setBoard] = useState<Board | null>(null);
  const [name, setName] = useState('');
  const [isPrivate, setIsPrivate] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!id) return;
    fetchBoardById(id).then(b => {
      if (!b || !b.isOwner) { router.back(); return; }
      setBoard(b);
      setName(b.name);
      setIsPrivate(!b.is_public);
    });
  }, [id]);

  const trimmed = name.trim();
  const changed = !!board && (trimmed !== board.name || isPrivate === board.is_public);

  function handleSave() {
    if (!board || !trimmed || !changed || saving) return;
    if (shared === '1' && isPrivate && board.is_public) {
      confirmAction(
        `Make “${trimmed}” private?`,
        'Its shared link will stop working. If you share it again later, it gets a new link.',
        'Make private',
        () => { void save(); },
      );
      return;
    }
    void save();
  }

  async function save() {
    if (!board) return;
    setSaving(true);
    const changes: { name?: string; is_public?: boolean } = {};
    if (trimmed !== board.name) changes.name = trimmed;
    if (isPrivate === board.is_public) changes.is_public = !isPrivate;
    const error = await updateBoard(board.id, changes);
    setSaving(false);
    if (error) { notify('Couldn\'t save', 'Check your connection and try again.'); return; }
    router.back();
  }

  if (!board) {
    return (
      <View style={[styles.root, styles.loading, { paddingBottom: Math.max(insets.bottom, Spacing[5]) }]}>
        <ActivityIndicator color={Colors.accent} />
      </View>
    );
  }

  return (
    <View style={[styles.root, { paddingBottom: Math.max(insets.bottom, Spacing[5]) }]}>
      <Text style={styles.title}>Edit board</Text>
      <TextInput
        style={styles.input}
        placeholder="Board name"
        placeholderTextColor={Colors.textMuted}
        value={name}
        onChangeText={setName}
        returnKeyType="done"
        onSubmitEditing={handleSave}
        accessibilityLabel="Board name"
      />
      <PrivacySwitch isPrivate={isPrivate} onChange={setIsPrivate} />
      <Pressable
        style={[styles.saveBtn, (!trimmed || !changed) && styles.saveBtnDisabled]}
        onPress={handleSave}
        disabled={!trimmed || !changed || saving}
        accessibilityRole="button"
      >
        <Text style={styles.saveBtnText}>Save</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  root:      { backgroundColor: Colors.bg, paddingHorizontal: Spacing.screen, paddingTop: Spacing[6], gap: Spacing[4] },
  loading:   { minHeight: 200, alignItems: 'center', justifyContent: 'center' },
  title:     { ...Typography.headline, color: Colors.text },
  input: {
    borderWidth: 1.5, borderColor: Colors.border, borderRadius: Radius.full,
    paddingHorizontal: 16, paddingVertical: 13, ...Typography.body, color: Colors.text, backgroundColor: Colors.surface,
  },
  saveBtn:   { backgroundColor: Colors.accent, borderRadius: Radius.full, paddingVertical: 16, alignItems: 'center' },
  saveBtnDisabled: { opacity: 0.35 },
  saveBtnText: { ...Typography.cardTitle, color: Colors.text },
});
