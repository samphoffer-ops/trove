import { ReactNode, useCallback } from 'react';
import { Pressable, StyleSheet, View, ViewStyle } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { BlurView } from 'expo-blur';
import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { TroveLockup } from '@/components/TroveLockup';
import { GearIcon, MessageIcon, ProfileIcon } from '@/components/Icons';
import { useShareStore } from '@/store/useShareStore';
import { Colors, Radius, Spacing } from '@/lib/theme';
import { webColumn } from '@/components/WebFrame';

const CONTROL_SIZE = 44; // Apple's minimum hit target

// Height of the header row below the safe area. Screens pad their scroll
// content by insets.top + GLASS_HEADER_HEIGHT so it starts below the
// controls and then scrolls underneath them.
export const GLASS_HEADER_HEIGHT = CONTROL_SIZE + Spacing[4] * 2;

// Glass is only for controls floating over content (design spec §3), so the
// header itself has no background: just the three controls, each its own
// piece of glass. On iOS < 26 (and web) there's no Liquid Glass, so fall
// back to a light system blur.
export function Glass({ style, children }: { style: ViewStyle; children: ReactNode }) {
  if (isLiquidGlassAvailable()) {
    return <GlassView glassEffectStyle="regular" isInteractive style={style}>{children}</GlassView>;
  }
  // The blur is absolutely positioned, and on web CSS paints positioned
  // elements over non-positioned siblings, so the icon would sit under it
  // (#169). Give the children their own stacking layer above the blur.
  return (
    <View style={[style, styles.fallbackClip]}>
      <BlurView intensity={60} tint="systemThinMaterialLight" style={StyleSheet.absoluteFill} />
      <View style={styles.fallbackContent}>{children}</View>
    </View>
  );
}

// Lockup left; messages, profile and settings right (design spec §7, with
// the DMs button restored per #13/#94). On web the
// controls sit in the same centered column as the screen's content, so on a
// desktop window they line up with the grid instead of the window edges.
export function GlassHeader({ maxWidth }: { maxWidth?: number } = {}) {
  const insets = useSafeAreaInsets();
  const unreadCount = useShareStore(s => s.unreadCount);
  const fetchInbox = useShareStore(s => s.fetchInbox);
  // Refresh the unread dot whenever a screen with the header comes back into
  // view, e.g. after reading a thread.
  useFocusEffect(useCallback(() => { void fetchInbox(); }, [fetchInbox]));
  const unread = unreadCount > 0;
  return (
    <View style={[styles.root, { paddingTop: insets.top + Spacing[4] }]} pointerEvents="box-none">
      <View style={[styles.row, webColumn(maxWidth)]} pointerEvents="box-none">
        <Pressable
          onPress={() => router.navigate('/(tabs)/feed')}
          accessibilityRole="button"
          accessibilityLabel="Trove, go to feed"
        >
          <Glass style={styles.logoCapsule}>
            <TroveLockup size="sm" color={Colors.text} />
          </Glass>
        </Pressable>

        <View style={styles.actions}>
          <Pressable
            onPress={() => router.push('/inbox')}
            accessibilityRole="button"
            accessibilityLabel={unread ? `Messages, ${unreadCount} unread` : 'Messages'}
          >
            <Glass style={styles.circle}>
              <MessageIcon color={Colors.text} size={20} />
            </Glass>
            {/* Outside the glass so it isn't clipped by the fallback blur's
                rounded mask; ringed in warm white so it reads over photos. */}
            {unread && <View style={styles.unreadDot} pointerEvents="none" />}
          </Pressable>
          <Pressable onPress={() => router.push('/profile')} accessibilityRole="button" accessibilityLabel="Profile">
            <Glass style={styles.circle}>
              <ProfileIcon color={Colors.text} size={20} />
            </Glass>
          </Pressable>
          <Pressable onPress={() => router.push('/settings')} accessibilityRole="button" accessibilityLabel="Settings">
            <Glass style={styles.circle}>
              <GearIcon color={Colors.text} size={20} />
            </Glass>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    position:          'absolute',
    top: 0, left: 0, right: 0,
    zIndex:            10,
    paddingHorizontal: Spacing[5],
    paddingBottom:     Spacing[4],
  },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  actions: { flexDirection: 'row', gap: Spacing[3] },
  logoCapsule: {
    height:            CONTROL_SIZE,
    paddingHorizontal: Spacing[5],
    borderRadius:      Radius.pill,
    justifyContent:    'center',
  },
  circle: {
    width:          CONTROL_SIZE,
    height:         CONTROL_SIZE,
    borderRadius:   Radius.pill,
    alignItems:     'center',
    justifyContent: 'center',
  },
  // Same coral as the inbox's unread badge (inbox/index.tsx), so "unread"
  // is one colour everywhere.
  unreadDot: {
    position:        'absolute',
    top:             Spacing[1],
    right:           Spacing[1],
    width:           Spacing[4],
    height:          Spacing[4],
    borderRadius:    Radius.pill,
    backgroundColor: Colors.accent,
    borderWidth:     2,
    borderColor:     Colors.bg,
  },
  fallbackClip: { overflow: 'hidden' },
  // Positioned and later in order, so it paints above the absolute blur.
  fallbackContent: { position: 'relative', zIndex: 1 },
});
