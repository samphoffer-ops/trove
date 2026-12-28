import { useState } from 'react';
import { View, Text, StyleSheet, LayoutChangeEvent, useWindowDimensions } from 'react-native';
import Animated, { SharedValue, useAnimatedStyle, useReducedMotion, interpolate, Extrapolation } from 'react-native-reanimated';
import { Product } from '@/types';
import { Colors, Typography, Spacing, DisplayScaling } from '@/lib/theme';
import { WEB_CONTENT_MAX_WIDTH } from './WebFrame';
import { ProductCard } from './ProductCard';
import { ImpressionCell, type BlockRootProps } from './FeedImpressions';

// How far the stacked column drifts against the lead product while the block
// crosses the screen. Subtle on purpose (docs/design-spec.md §5).
const PARALLAX_DRIFT = 14;
const MAX_WIDTH = WEB_CONTENT_MAX_WIDTH;

// Wide windows (desktop web, iPad) lay the bento out as one row instead of
// the phone's lead-plus-stack, sized so a whole section sits inside about one
// window with the next one showing below it (#212). Below this width the
// phone layout is unchanged.
export const BENTO_WIDE_MIN_WIDTH = 700;
// Picks per bento: lead + two on a phone, lead + three in the wide row.
export function bentoSize(windowWidth: number): number {
  return windowWidth >= BENTO_WIDE_MIN_WIDTH ? 4 : 3;
}
// The other tiles sit at this fraction of the lead's height: the lead still
// leads, the row reads as an edit rather than a grid.
const SUPPORT_SCALE = 0.68;
// The lead image is at most this share of the window's height, so the title,
// the row, the card captions and a strip of what follows all fit.
const LEAD_MAX_VIEWPORT = 0.5;
const LEAD_MIN_HEIGHT = 220;

interface Props {
  title:    string;
  products: Product[];               // lead first; 3 on a phone, 4 when wide
  scrollY:  SharedValue<number>;     // feed scroll offset
  isSaved:  (id: string) => boolean;
  onSave:   (product: Product) => void;
  onQuickActions: (product: Product, anchor: { x: number; y: number }) => void;
  // The feed's impression tracking (FeedImpressions.tsx) measures this root.
  rootProps?: BlockRootProps;
}

// Editorial bento block (§7 Feed): an oversized serif header naming the
// mini-edit, one lead product at ~60% width and two stacked beside it.
// Breaks the grid on purpose. Must be a direct child of the feed's scroll
// content so its layout y is a scroll offset.
export function EditorialBento({ title, products, scrollY, isSaved, onSave, onQuickActions, rootProps }: Props) {
  const { width: screenW, height: screenH } = useWindowDimensions();
  const reduceMotion = useReducedMotion();
  const [blockY, setBlockY] = useState(0);
  const [lead, ...stacked] = products;
  const wide = screenW >= BENTO_WIDE_MIN_WIDTH;

  function handleLayout(e: LayoutChangeEvent) {
    setBlockY(e.nativeEvent.layout.y);
    rootProps?.onLayout(e);
  }

  // Images themselves are never transformed; the stacked column moves as a
  // whole, from +drift as the block enters to -drift as it leaves.
  const stackedStyle = useAnimatedStyle(() => {
    if (reduceMotion) return { transform: [{ translateY: 0 }] };
    const translateY = interpolate(
      scrollY.value,
      [blockY - screenH, blockY + screenH * 0.5],
      [PARALLAX_DRIFT, -PARALLAX_DRIFT],
      Extrapolation.CLAMP,
    );
    return { transform: [{ translateY }] };
  });

  const card = (p: Product) => (
    <ImpressionCell productId={p.id}>
      <ProductCard product={p} saved={isSaved(p.id)} onSave={onSave} onQuickActions={onQuickActions} />
    </ImpressionCell>
  );

  let row: React.ReactNode;
  if (wide) {
    // Each tile's width comes from its own image ratio (product.ratio is
    // height/width), so every image shows whole at its real shape: nothing
    // is cropped or letterboxed. Solve for the lead height that fills the
    // column, then cap it against the window height; a capped row is
    // narrower and sits centered.
    const available = Math.min(screenW, MAX_WIDTH) - Spacing.screen * 2;
    const gaps = Spacing[5] * stacked.length;
    const aspect = (p: Product) => 1 / (p.ratio || 1.25);
    const unitWidth = aspect(lead) + SUPPORT_SCALE * stacked.reduce((sum, p) => sum + aspect(p), 0);
    const leadMax = Math.max(LEAD_MIN_HEIGHT, screenH * LEAD_MAX_VIEWPORT);
    const leadH = Math.min((available - gaps) / unitWidth, leadMax);
    row = (
      <View style={styles.wideRow}>
        <View style={{ width: leadH * aspect(lead) }}>{card(lead)}</View>
        <Animated.View style={[styles.wideSupport, stackedStyle]}>
          {stacked.map(p => (
            <View key={p.id} style={{ width: leadH * SUPPORT_SCALE * aspect(p) }}>{card(p)}</View>
          ))}
        </Animated.View>
      </View>
    );
  } else {
    row = (
      <View style={styles.row}>
        <View style={styles.lead}>{card(lead)}</View>
        <Animated.View style={[styles.stacked, stackedStyle]}>
          {stacked.map(p => <View key={p.id}>{card(p)}</View>)}
        </Animated.View>
      </View>
    );
  }

  return (
    <View ref={rootProps?.ref} style={styles.block} onLayout={handleLayout}>
      <View style={[styles.rule, styles.ruleTop]} />
      <Text {...DisplayScaling} style={styles.title} accessibilityRole="header">{title}</Text>
      {row}
      <View style={[styles.rule, styles.ruleBottom]} />
    </View>
  );
}

const styles = StyleSheet.create({
  block: {
    width:             '100%',
    maxWidth:          MAX_WIDTH,
    alignSelf:         'center',
    paddingHorizontal: Spacing.screen,
    paddingTop:        Spacing[6],
    paddingBottom:     Spacing[6],
  },
  // Section opens and closes with a rule, so the grid visibly pauses and resumes
  rule: { height: StyleSheet.hairlineWidth, backgroundColor: Colors.borderStrong },
  ruleTop:    { marginBottom: Spacing[5] },
  ruleBottom: { marginTop: Spacing[6] },
  title: {
    ...Typography.displayXl,
    color:        Colors.text,
    marginBottom: Spacing[5],
  },
  row: {
    flexDirection: 'row',
    alignItems:    'flex-start',
    gap:           Spacing.gutter,
  },
  lead:    { flex: 3 },
  stacked: { flex: 2 },
  wideRow: {
    flexDirection:  'row',
    alignItems:     'flex-start',
    justifyContent: 'center',
    gap:            Spacing[5],
  },
  wideSupport: {
    flexDirection: 'row',
    alignItems:    'flex-start',
    gap:           Spacing[5],
  },
});
