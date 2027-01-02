import { Platform } from 'react-native';
import { initialWindowMetrics, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Spacing } from '@/lib/theme';

// The system tab bar's footprint, measured in the simulator because neither
// react-native-screens nor expo-router exposes the bar's frame to JS:
//
// - iOS 26+ (Liquid Glass): the bar and the round search button float a
//   fixed distance off the bottom edge, overlapping the home-indicator
//   area rather than stacking above it. The bar is 62pt tall, 21pt off the
//   edge, so its top sits 83pt up on both the iPhone 16 Pro (34pt home
//   indicator) and the iPhone SE (none).
// - Before iOS 26: UIKit's classic 49pt bar, stacked on the home
//   indicator inset.
const FLOATING_TAB_BAR = { height: 62, margin: 21 };
const CLASSIC_TAB_BAR_HEIGHT = 49;
// The web build's own floating bar (app/(tabs)/_layout.web.tsx draws it).
export const WEB_TAB_BAR = { height: 68, margin: Spacing[5] };
// Android's Material 3 navigation bar (not shipped; kept sensible).
const ANDROID_TAB_BAR_HEIGHT = 80;

const iosMajor = Platform.OS === 'ios' ? parseInt(String(Platform.Version), 10) : 0;

// How far the floating tab bar reaches up from the bottom of a tab screen,
// so scroll content can end fully clear of it (and of the search button).
//
// The tab screen's native safe area (what useSafeAreaInsets reads inside a
// tab) settles on the home indicator alone, without the bar, so the bar is
// added here. If a tab's safe area ever does include the bar, the larger
// value wins instead of the two adding up.
//
// The tab triggers set disableAutomaticContentInsets, so this is the one
// place a tab screen's bottom inset comes from.
export function useTabBarInset(): number {
  const insets = useSafeAreaInsets();
  if (Platform.OS === 'web') return insets.bottom + WEB_TAB_BAR.height + WEB_TAB_BAR.margin;
  const windowBottom = initialWindowMetrics?.insets.bottom ?? insets.bottom;
  const bar =
    Platform.OS === 'android' ? windowBottom + ANDROID_TAB_BAR_HEIGHT
    : iosMajor >= 26 ? FLOATING_TAB_BAR.height + FLOATING_TAB_BAR.margin
    : windowBottom + CLASSIC_TAB_BAR_HEIGHT;
  return Math.max(insets.bottom, bar);
}
