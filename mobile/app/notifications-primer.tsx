import { useRef, useState } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Image } from 'expo-image';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Colors, Radius, Typography, Spacing, DisplayScaling } from '@/lib/theme';
import { productPlaceholder } from '@/lib/placeholder';
import { requestPushPermission, type PushOfferReason } from '@/lib/push';

// Explains notifications before iOS asks (#102). Opened by offerPush() in
// src/lib/push.ts at a moment where they make sense, such as right after the
// first save, never at launch. The system prompt only appears if the person
// taps "Turn on"; "Not now" leaves iOS's one-time prompt unused, so it can
// still be asked later. Native form sheet, registered in app/_layout.tsx.

const COPY: Record<PushOfferReason, { title: string; body: string }> = {
  first_save: {
    title: 'Hear when\nit drops',
    body: 'Trove can tell you when something you saved gets cheaper, or when a friend sends you a piece. Nothing else.',
  },
  price_watch: {
    title: 'Hear when\nit drops',
    body: 'Trove can tell you when something you saved gets cheaper, or when a friend sends you a piece. Nothing else.',
  },
  message: {
    title: 'Don’t miss\na reply',
    body: 'Trove can tell you when a friend writes back or sends you a piece, and when something you saved gets cheaper.',
  },
};

export default function NotificationsPrimer() {
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ reason?: string; image?: string; blurhash?: string; ratio?: string }>();
  const copy = COPY[(params.reason as PushOfferReason) ?? 'first_save'] ?? COPY.first_save;
  const ratio = Number(params.ratio) || 1.25;
  const [asking, setAsking] = useState(false);
  const closing = useRef(false);

  function close() {
    if (closing.current) return;
    closing.current = true;
    router.back();
  }

  async function turnOn() {
    if (asking) return;
    setAsking(true);
    // Whatever they answer, the sheet's job is done.
    await requestPushPermission().catch(() => {});
    close();
  }

  return (
    <View style={[styles.root, { paddingBottom: Math.max(insets.bottom, Spacing[5]) }]}>
      {params.image ? (
        <View style={styles.art}>
          <Image
            source={{ uri: params.image }}
            placeholder={productPlaceholder(params.blurhash, ratio)}
            placeholderContentFit="cover"
            contentFit="contain"
            style={[styles.artImage, { aspectRatio: 1 / ratio }]}
            accessibilityIgnoresInvertColors
          />
        </View>
      ) : null}

      <Text {...DisplayScaling} style={styles.title} accessibilityRole="header">{copy.title}</Text>
      <Text style={styles.body}>{copy.body}</Text>

      <Pressable
        style={({ pressed }) => [styles.primary, (pressed || asking) && styles.pressed]}
        onPress={turnOn}
        disabled={asking}
        accessibilityRole="button"
      >
        <Text style={styles.primaryText}>Turn on notifications</Text>
      </Pressable>
      <Pressable style={styles.secondary} onPress={close} hitSlop={8} accessibilityRole="button">
        <Text style={styles.secondaryText}>Not now</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  root:      { backgroundColor: Colors.bg, paddingHorizontal: Spacing.screen, paddingTop: Spacing[6] },
  art:       { alignItems: 'center', marginBottom: Spacing[5] },
  artImage:  { height: 168, borderRadius: Radius.card, backgroundColor: Colors.stoneSoft },
  title:     { ...Typography.display, color: Colors.text, textAlign: 'center' },
  body:      { ...Typography.subhead, color: Colors.textMuted, textAlign: 'center', marginTop: Spacing[3], marginBottom: Spacing[6] },
  primary:   { backgroundColor: Colors.accent, borderRadius: Radius.full, paddingVertical: 16, alignItems: 'center' },
  pressed:   { opacity: 0.7 },
  primaryText:   { ...Typography.cardTitle, color: Colors.text },
  secondary:     { paddingVertical: 14, alignItems: 'center', marginTop: Spacing[1] },
  secondaryText: { ...Typography.cardTitle, color: Colors.textMuted },
});
