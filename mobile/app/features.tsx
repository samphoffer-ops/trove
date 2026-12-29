import { View, Text, StyleSheet } from 'react-native';
import { MarketingLayout } from '@/components/MarketingLayout';
import { PhoneMockup } from '@/components/PhoneMockup';
import { Colors, Typography, serifTracking } from '@/lib/theme';
import { SiteHead } from '@/components/SiteHead';
import { site } from '@/lib/siteContent';
import { pageMetadata } from '@/lib/siteMeta';

export default function Features() {
  return (
    <MarketingLayout>
      <SiteHead title="Features" description={site.features.headline} path="/features" />
      <View style={styles.intro}>
        <Text style={styles.introHeadline}>{site.features.headline}</Text>
      </View>

      {site.features.sections.map((s, i) => (
        <View key={s.eyebrow} style={[styles.row, i % 2 === 1 && styles.rowReverse]}>
          <View style={styles.copy}>
            <Text style={styles.eyebrow}>{s.eyebrow}</Text>
            <Text style={styles.headline}>{s.headline}</Text>
            <Text style={styles.body}>{s.body}</Text>
          </View>
          <View style={styles.visual}>
            <PhoneMockup width={220} source={{ uri: s.image }} />
          </View>
        </View>
      ))}
    </MarketingLayout>
  );
}

const styles = StyleSheet.create({
  intro: { paddingTop: 56, paddingBottom: 24 },
  introHeadline: { fontFamily: Typography.display.fontFamily, fontSize: 36, color: Colors.text, letterSpacing: serifTracking(36), maxWidth: 600 },
  row: {
    flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center',
    gap: 40, paddingVertical: 48, borderTopWidth: 1, borderTopColor: Colors.border,
  },
  rowReverse: { flexDirection: 'row-reverse' },
  copy: { flex: 1, minWidth: 300, gap: 14 },
  eyebrow: { fontWeight: Typography.label.fontWeight, fontSize: 13, color: Colors.accent, textTransform: 'uppercase', letterSpacing: 0.8 },
  headline: { fontFamily: Typography.display.fontFamily, fontSize: 30, color: Colors.text, letterSpacing: serifTracking(30), lineHeight: 36 },
  body: { ...Typography.body, fontSize: 16, color: Colors.textMuted, lineHeight: 25, maxWidth: 440 },
  visual: { flex: 1, minWidth: 220, alignItems: 'center' },
});

export const generateMetadata = () => pageMetadata({ title: 'Features', description: site.features.headline, path: '/features' });
