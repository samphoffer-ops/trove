import { useEffect, useState } from 'react';
import { View, Text, Pressable, StyleSheet, ActivityIndicator } from 'react-native';
import { useLocalSearchParams, router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { supabase } from '@/lib/supabase';
import { Colors, Typography, Spacing, Radius, DisplayScaling } from '@/lib/theme';

// A tapped Board link with the app installed (#230): shoptrove.app/b/<slug>
// opens here through universal links. It resolves the slug and hands over to
// the Board screen, which reads a public Board through RLS, signed in or not.
// A stopped, private or unknown link gets the same quiet page as the web.
// On the website this route never serves: vercel.json sends /b/* to the
// server-rendered page (api/board.mjs).
export default function SharedBoardLink() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const insets = useSafeAreaInsets();
  const [gone, setGone] = useState(false);

  useEffect(() => {
    if (!slug) { setGone(true); return; }
    let live = true;
    supabase.rpc('shared_board_id', { p_slug: slug }).then(({ data, error }) => {
      if (!live) return;
      if (error || typeof data !== 'string') setGone(true);
      else router.replace({ pathname: '/board/[id]', params: { id: data } });
    });
    return () => { live = false; };
  }, [slug]);

  if (!gone) {
    return (
      <View style={[styles.root, styles.center]}>
        <ActivityIndicator color={Colors.accent} />
      </View>
    );
  }

  return (
    <View style={[styles.root, { paddingTop: insets.top + Spacing[6] * 2, paddingBottom: insets.bottom + Spacing[6] }]}>
      <Text {...DisplayScaling} style={styles.title} accessibilityRole="header">This Board isn’t shared</Text>
      <Text style={styles.body}>The link may have been turned off, or it isn’t quite right.</Text>
      <Pressable style={styles.btn} onPress={() => router.replace('/')} accessibilityRole="button">
        <Text style={styles.btnText}>Go to Trove</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  root:    { flex: 1, backgroundColor: Colors.bg, paddingHorizontal: Spacing.screen },
  center:  { alignItems: 'center', justifyContent: 'center' },
  title:   { ...Typography.display, color: Colors.text },
  body:    { ...Typography.body, color: Colors.textMuted, marginTop: Spacing[4], maxWidth: 320 },
  btn:     { alignSelf: 'flex-start', marginTop: Spacing[6], backgroundColor: Colors.accent, borderRadius: Radius.full, paddingVertical: 14, paddingHorizontal: Spacing[6] },
  btnText: { ...Typography.cardTitle, color: Colors.text },
});
