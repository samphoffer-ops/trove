import Svg, { G, Path } from 'react-native-svg';
import { Text } from 'react-native';
import { Colors, Typography } from '@/lib/theme';
import { MARK_FULL_PATH, MARK_SMALL_PATH, WORDMARK_PATH } from './markPaths';

// Mark + "trove", drawn from Sam's lockup artwork (assets/trove-lockup.svg,
// the v2 file with Sam's letter spacing). The word is the artwork's outlined
// lettering, not live text, so spacing, size and gap match it exactly.
//
// Lockup space (from the artwork): the mark sits on a 200×200 canvas placed
// with translate(-7.5583 -3.12) scale(0.343558); its ink spans x 0.374–53.36,
// y 3.466–58.59. The word spans x 62.387–176.831, y 16.544–46.596.
const MARK_TRANSFORM = 'translate(-7.5583 -3.12) scale(0.343558)';
const LOCKUP = { x: 0.374, y: 3.466, w: 176.457, h: 55.124 };
// The rough hand-printed mark turns to noise when small (see TroveMark).
const SMALL_BELOW = 64;

const SIZES = {
  sm: { mark: 30 },
  lg: { mark: 56 },
};

interface Props {
  size?: keyof typeof SIZES;
  color?: string;
}

export function TroveLockup({ size = 'sm', color = Colors.text }: Props) {
  const height = SIZES[size].mark;
  const width = height * (LOCKUP.w / LOCKUP.h);
  return (
    <Svg
      width={width}
      height={height}
      viewBox={`${LOCKUP.x} ${LOCKUP.y} ${LOCKUP.w} ${LOCKUP.h}`}
      accessible
      accessibilityRole="image"
      accessibilityLabel="Trove"
    >
      <G transform={MARK_TRANSFORM}>
        <Path d={height < SMALL_BELOW ? MARK_SMALL_PATH : MARK_FULL_PATH} fill={color} fillRule="evenodd" />
      </G>
      <Path d={WORDMARK_PATH} fill={color} />
    </Svg>
  );
}

// The launch screen sets the word on its own as live text, positioned against
// the native splash. Sam's lettering is Young Serif opened up by about 0.02em,
// so the text gets that tracking to match the artwork's width.
const ARTWORK_TRACKING_EM = 0.02;

export function Wordmark({ size, color }: { size: number; color: string }) {
  return (
    <Text
      allowFontScaling={false}
      style={[Typography.wordmark, { fontSize: size, color, letterSpacing: size * ARTWORK_TRACKING_EM }]}
    >
      trove
    </Text>
  );
}
