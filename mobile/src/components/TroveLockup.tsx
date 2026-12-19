import { StyleSheet, Text, View } from 'react-native';
import { Colors, Spacing, Typography } from '@/lib/theme';
import { TroveMark } from './TroveMark';

// Mark + "trove", matched to Sam's lockup artwork (#173): the word is about
// 0.8 × the mark's height and sits close to it (gap ≈ 0.16 × mark height).
// The word is set in Young Serif; a custom-drawn wordmark can replace
// <Wordmark> below without anything else changing.
const SIZES = {
  sm: { mark: 30, word: 24, gap: Spacing[1] },
  lg: { mark: 56, word: 44, gap: Spacing[3] },
};

interface Props {
  size?: keyof typeof SIZES;
  color?: string;
}

export function TroveLockup({ size = 'sm', color = Colors.text }: Props) {
  const s = SIZES[size];
  return (
    <View style={[styles.row, { gap: s.gap }]} accessible accessibilityRole="image" accessibilityLabel="Trove">
      <TroveMark size={s.mark} color={color} />
      <Wordmark size={s.word} color={color} />
    </View>
  );
}

export function Wordmark({ size, color }: { size: number; color: string }) {
  return (
    <Text
      allowFontScaling={false}
      // Default tracking, as in the artwork: the wordmark isn't tightened like
      // the serif headers are.
      style={[Typography.wordmark, { fontSize: size, color }]}
    >
      trove
    </Text>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
});
