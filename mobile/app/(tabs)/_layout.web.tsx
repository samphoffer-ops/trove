import { useEffect, useState } from 'react';
import { Tabs } from 'expo-router';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { BlurView } from 'expo-blur';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Colors, Radius, Shadows, Spacing, Typography } from '@/lib/theme';
import { GridIcon, BoardsIcon, SearchIcon } from '@/components/Icons';
import { WEB_TAB_BAR } from '@/components/TabBarInset';

// Web only. iOS uses NativeTabs (_layout.tsx) for the system Liquid Glass
// bar, but NativeTabs has no real web design: its fallback is a dark
// segmented pill pinned to the top, over the header (#169). So on web this
// is the JS Tabs bar, drawn as a floating glass island matching the header
// controls (GlassHeader) and centered under the content column.
//
// Screens pad their scroll content by useTabBarInset(), which clears this
// bar (WEB_TAB_BAR: height + float margin). It sits at the bottom, so it
// never covers the GlassHeader.

const TAB_BAR_HEIGHT = WEB_TAB_BAR.height;
const TAB_BAR_MAX_WIDTH = 360;
const FLOAT_MARGIN = WEB_TAB_BAR.margin;
const ICON_SIZE = 22;

export default function TabsLayout() {
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  // Static export prerenders this in Node, where useWindowDimensions returns
  // a width no real browser matches. Any width-derived style would then
  // differ between the static HTML and the first client render (a hydration
  // mismatch). Use the real width only once mounted; before that the bar
  // takes its max width, which is also the desktop layout.
  const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); }, []);
  const available = mounted ? width - FLOAT_MARGIN * 2 - insets.left - insets.right : TAB_BAR_MAX_WIDTH;
  const barWidth = Math.min(TAB_BAR_MAX_WIDTH, Math.max(0, available));

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarStyle: [
          styles.tabBar,
          {
            width:  barWidth,
            bottom: insets.bottom + FLOAT_MARGIN,
            // Centered with left 50% + negative margin, so the position
            // doesn't depend on the window width at all.
            marginLeft: -barWidth / 2,
          },
        ],
        tabBarBackground: () => (
          <View style={styles.tabBg}>
            <BlurView intensity={60} tint="systemThinMaterialLight" style={StyleSheet.absoluteFill} />
            <View style={styles.tabTint} />
          </View>
        ),
        tabBarActiveTintColor:   Colors.text,
        tabBarInactiveTintColor: Colors.textMuted,
        // react-navigation puts labels beside icons on wide windows; this bar
        // stays compact at every width, so keep them stacked.
        tabBarLabelPosition: 'below-icon',
        tabBarLabelStyle: styles.label,
        tabBarItemStyle:  styles.item,
        tabBarIconStyle:  styles.iconSlot,
      }}
    >
      <Tabs.Screen
        name="feed"
        options={{
          title: 'Feed',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon focused={focused}><GridIcon color={color} size={ICON_SIZE} /></TabIcon>
          ),
        }}
      />
      <Tabs.Screen
        name="boards"
        options={{
          title: 'Boards',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon focused={focused}><BoardsIcon color={color} size={ICON_SIZE} /></TabIcon>
          ),
        }}
      />
      <Tabs.Screen
        name="search"
        options={{
          title: 'Search',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon focused={focused}><SearchIcon color={color} size={ICON_SIZE} /></TabIcon>
          ),
        }}
      />
    </Tabs>
  );
}

// Chartreuse capsule behind the selected tab's icon (active/selected state).
function TabIcon({ focused, children }: { focused: boolean; children: React.ReactNode }) {
  return <View style={[styles.iconPill, focused && styles.iconPillActive]}>{children}</View>;
}

const styles = StyleSheet.create({
  tabBar: {
    position:        'absolute',
    left:            '50%',
    height:          TAB_BAR_HEIGHT,
    paddingTop:      Spacing[2],
    // Explicit: otherwise react-navigation adds safe-area padding meant for a
    // bar docked to the screen edge, pushing the items off-center.
    paddingBottom:   Spacing[2],
    paddingHorizontal: Spacing[3],
    borderRadius:    Radius.nav,
    borderTopWidth:  0,
    backgroundColor: 'transparent',
    ...Shadows.elevated,
  },
  tabBg: {
    ...StyleSheet.absoluteFill,
    borderRadius: Radius.nav,
    overflow:     'hidden',
    borderWidth:  StyleSheet.hairlineWidth,
    borderColor:  Colors.border,
  },
  tabTint: {
    ...StyleSheet.absoluteFill,
    backgroundColor: Colors.bg,
    opacity:         0.7,
  },
  item:     { paddingVertical: 0 },
  iconSlot: { width: ICON_SIZE + Spacing[5] * 2, height: ICON_SIZE + Spacing[2] },
  iconPill: {
    height:            ICON_SIZE + Spacing[2],
    paddingHorizontal: Spacing[5],
    borderRadius:      Radius.pill,
    alignItems:        'center',
    justifyContent:    'center',
  },
  iconPillActive: { backgroundColor: Colors.accentLime },
  label: {
    ...Typography.label,
    fontSize:  Typography.price.fontSize,
    marginTop: Spacing[1] / 2,
  },
});
