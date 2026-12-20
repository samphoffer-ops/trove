import { useEffect, useState } from 'react';
import { View, Text, ScrollView, StyleSheet, Platform, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Colors, Radius, Typography, Spacing, DisplayScaling, OneLineHeader } from '@/lib/theme';
import { TroveLockup } from '@/components/TroveLockup';

// At this width and up (desktop browsers, landscape iPad) the auth screens
// split into an editorial column and a form column instead of one phone column.
const WIDE_BREAKPOINT = 960;
// The form column never grows past this, at any width.
const FORM_MAX_WIDTH = 400;
// iOS shrinks the heading to fit one line on narrow phones. Web can't shrink
// text to fit (it would truncate instead), so there the heading wraps.
const titleFit = Platform.OS === 'web' ? {} : OneLineHeader;

interface Props {
  kicker: string;
  title: string;
  subtitle: string;
  children: React.ReactNode;
  // The "switch to sign-up / sign-in" link, set below the form.
  footer: React.ReactNode;
}

// Shared frame for sign-in and sign-up, so the two read as one flow. On a
// phone: lockup at the top, heading and form low on the screen within thumb
// reach, scrolling with the keyboard. On a wide screen: the lockup and an
// oversized serif statement on the left, the form in its own column on the
// right, split by a hairline.
export function AuthShell({ kicker, title, subtitle, children, footer }: Props) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  // Static web export prerenders in Node, where the window width is not the
  // browser's. Until mounted, web renders the single column, which also works
  // at any width, so the static HTML and the first client render agree.
  const [mounted, setMounted] = useState(Platform.OS !== 'web');
  useEffect(() => { setMounted(true); }, []);
  const wide = mounted && width >= WIDE_BREAKPOINT;
  const centered = Platform.OS === 'web' && !wide && mounted && width >= 600;

  const heading = (
    <View style={styles.headingWrap}>
      <Text style={styles.kicker}>{kicker}</Text>
      <Text {...DisplayScaling} {...titleFit} style={wide ? styles.titleWide : styles.title}>{title}</Text>
      <Text style={styles.subtitle}>{subtitle}</Text>
    </View>
  );

  const form = (
    <View style={styles.formColumn}>
      {heading}
      {children}
      <View style={styles.footer}>{footer}</View>
    </View>
  );

  if (wide) {
    return (
      <View style={[styles.root, styles.split]}>
        <View style={styles.editorial}>
          <TroveLockup size="sm" color={Colors.text} />
          <View style={styles.statementWrap}>
            <Text {...DisplayScaling} style={styles.statement}>Find things{'\n'}worth keeping.</Text>
            <Text style={styles.statementSub}>
              Clothing from independent brands, picked to your taste.
            </Text>
          </View>
        </View>
        <ScrollView
          style={styles.formPane}
          contentContainerStyle={styles.formPaneContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {form}
        </ScrollView>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      {/* Tapping outside the fields dismisses the keyboard; with the keyboard
          up the form scrolls inside the safe area. */}
      <ScrollView
        contentContainerStyle={[
          styles.narrow,
          centered && styles.narrowCentered,
          { paddingTop: insets.top + Spacing[5], paddingBottom: insets.bottom + Spacing[5] },
        ]}
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        alwaysBounceVertical={false}
        showsVerticalScrollIndicator={false}
      >
        <View style={[styles.narrowInner, centered && styles.narrowInnerCentered]}>
          <TroveLockup size="sm" color={Colors.text} />
          {form}
        </View>
      </ScrollView>
    </View>
  );
}

// Field, button and divider styles shared by both screens.
export const authStyles = StyleSheet.create({
  fields: { width: '100%', gap: Spacing[3], marginBottom: Spacing[5] },
  input: {
    width:             '100%',
    borderRadius:      Radius.full,
    paddingHorizontal: 20,
    paddingVertical:   14,
    ...Typography.body,
    color:           Colors.text,
    backgroundColor: Colors.stoneSoft,
  },
  btn: {
    width:           '100%',
    backgroundColor: Colors.accent,
    borderRadius:    Radius.full,
    paddingVertical: 15,
    alignItems:      'center',
    marginBottom:    Spacing[6],
  },
  btnDisabled: { opacity: 0.5 },
  btnText: { ...Typography.cardTitle, color: Colors.text },
  dividerRow: { width: '100%', flexDirection: 'row', alignItems: 'center', gap: Spacing[3], marginBottom: Spacing[5] },
  dividerLine: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: Colors.borderStrong },
  dividerText: { ...Typography.label, color: Colors.textMuted },
  oauthGroup: { width: '100%', gap: Spacing[3] },
  oauthBtn: {
    width:           '100%',
    flexDirection:   'row',
    alignItems:      'center',
    justifyContent:  'center',
    gap:             10,
    paddingVertical: 13,
    borderRadius:    Radius.full,
    borderWidth:     1,
    borderColor:     Colors.borderStrong,
    backgroundColor: Colors.surface,
  },
  oauthText: { ...Typography.cardTitle, color: Colors.text },
  legal:     { ...Typography.caption, color: Colors.textMuted, marginTop: Spacing[5] },
  legalLink: { fontWeight: Typography.cardTitle.fontWeight, color: Colors.text },
  link:      { paddingVertical: Spacing[3] },
  linkText:  { ...Typography.body, color: Colors.textMuted },
  linkAccent: { fontWeight: Typography.cardTitle.fontWeight, color: Colors.text },
});

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: Colors.bg },

  // Phone / narrow: lockup at the top, everything else pushed low.
  narrow: { flexGrow: 1, paddingHorizontal: Spacing.screen },
  narrowCentered: { alignItems: 'center', justifyContent: 'center' },
  narrowInner: { flexGrow: 1, width: '100%', justifyContent: 'space-between', gap: Spacing[6] * 2 },
  narrowInnerCentered: { flexGrow: 0, maxWidth: FORM_MAX_WIDTH, gap: Spacing[6] * 2 },

  // Wide: two columns split by a hairline.
  split: { flexDirection: 'row' },
  editorial: {
    flex:              1.15,
    justifyContent:    'space-between',
    paddingHorizontal: Spacing[6] * 2,
    paddingVertical:   Spacing[6] * 2,
    borderRightWidth:  StyleSheet.hairlineWidth,
    borderRightColor:  Colors.borderStrong,
  },
  statementWrap: { maxWidth: 520, gap: Spacing[5] },
  statement: { ...Typography.displayXl, color: Colors.text },
  statementSub: { ...Typography.subhead, color: Colors.textMuted, maxWidth: 380 },
  formPane: { flex: 1 },
  formPaneContent: {
    flexGrow:          1,
    justifyContent:    'center',
    alignItems:        'center',
    paddingHorizontal: Spacing[6] * 2,
    paddingVertical:   Spacing[6] * 2,
  },

  formColumn: { width: '100%', maxWidth: FORM_MAX_WIDTH },
  headingWrap: { marginBottom: Spacing[6] },
  kicker: {
    ...Typography.label,
    color:         Colors.textMuted,
    textTransform: 'uppercase',
    letterSpacing: 1.2,
    marginBottom:  Spacing[4],
  },
  title:     { ...Typography.displayXl, color: Colors.text, marginBottom: Spacing[3] },
  titleWide: { ...Typography.display,   color: Colors.text, marginBottom: Spacing[3] },
  subtitle:  { ...Typography.subhead,   color: Colors.textMuted },
  footer: { marginTop: Spacing[5], alignItems: 'flex-start' },
});
