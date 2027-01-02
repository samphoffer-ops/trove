import { NativeTabs } from 'expo-router/native-tabs';
import { Colors, Typography } from '@/lib/theme';

// System tab bar (UITabBarController via react-native-screens), so iOS 26+
// renders the real Liquid Glass bar. Deliberately no backgroundColor,
// blurEffect or shadow: any of those replaces the system glass appearance.
//
// Feed, Boards, and Search (#63, back in 1.0 on 2026-11-14 over spec §3).
// Search takes the system search role, so iOS 26.1+ draws it as the separate
// round search button at the end of the bar and supplies its own icon and
// localized title. Profile and settings are reached from the header
// (GlassHeader).
//
// disableAutomaticContentInsets: each tab screen pads its own scroll
// content, top for the floating GlassHeader and bottom for the tab bar
// (useTabBarInset). The automatic adjustment only reaches the first scroll
// view in a screen's first-child chain, so leaving it on made insets depend
// on view nesting rather than on the chrome.
export default function TabsLayout() {
  return (
    <NativeTabs
      tintColor={Colors.text}
      labelStyle={{ fontWeight: '500', fontSize: Typography.label.fontSize }}
    >
      <NativeTabs.Trigger name="feed" disableAutomaticContentInsets>
        <NativeTabs.Trigger.Icon sf={{ default: 'square.grid.2x2', selected: 'square.grid.2x2.fill' }} />
        <NativeTabs.Trigger.Label>Feed</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="boards" disableAutomaticContentInsets>
        <NativeTabs.Trigger.Icon sf={{ default: 'rectangle.stack', selected: 'rectangle.stack.fill' }} />
        <NativeTabs.Trigger.Label>Boards</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="search" role="search" disableAutomaticContentInsets />
    </NativeTabs>
  );
}
