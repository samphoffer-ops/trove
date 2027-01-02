import { StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Colors } from '@/lib/theme';

// The top scroll edge (iOS 26 "soft" style): content that scrolls up under
// the status bar and the floating header controls fades into the page
// background instead of running hard under the clock and battery. Solid bg
// behind the status bar, then a soft fade over `fade` points below it.
//
// Draw it after the scroll view and before the header controls, so it sits
// on the content and under the glass. It's invisible at rest: content
// starts below it, over plain bg. Doesn't take touches.
//
// Tab screens pass GLASS_HEADER_HEIGHT, so the fade ends where the header
// controls do. A screen whose own controls scroll with the content (board
// detail) passes a short fade so they never sit in it at rest.
export function ScrollEdgeTop({ fade }: { fade: number }) {
  const insets = useSafeAreaInsets();
  const height = insets.top + fade;
  // Hold bg solid through the status bar, then ease out: a slow start and
  // a long tail read as a soft edge, not a band.
  const solid = insets.top / height;
  return (
    <View pointerEvents="none" style={[styles.root, { height }]}>
      <LinearGradient
        colors={[Colors.bg, Colors.bg, Colors.bgVeil, Colors.bgClear]}
        locations={[0, solid, solid + (1 - solid) * 0.45, 1]}
        style={StyleSheet.absoluteFill}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 5 },
});
