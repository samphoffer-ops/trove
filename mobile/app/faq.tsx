import { View, Text, StyleSheet } from 'react-native';
import { MarketingLayout } from '@/components/MarketingLayout';
import { SiteHead } from '@/components/SiteHead';
import { site } from '@/lib/siteContent';
import { Colors, Typography, Spacing, serifTracking } from '@/lib/theme';
import { pageMetadata } from '@/lib/siteMeta';

// Questions and answers come from content/site.json → faq.items.
export default function Faq() {
  const { headline, items } = site.faq;
  return (
    <MarketingLayout>
      <SiteHead title="FAQ" description={items[0]?.a} path="/faq" />
      <View style={styles.section}>
        <Text style={styles.headline}>{headline}</Text>
        {items.map(item => (
          <View key={item.q} style={styles.item}>
            <Text style={styles.q}>{item.q}</Text>
            <Text style={styles.a}>{item.a}</Text>
          </View>
        ))}
      </View>
    </MarketingLayout>
  );
}

const styles = StyleSheet.create({
  section: { paddingTop: 56, paddingBottom: 48, maxWidth: 680 },
  headline: { fontFamily: Typography.display.fontFamily, fontSize: 36, color: Colors.text, letterSpacing: serifTracking(36), marginBottom: Spacing[6] },
  item: { borderTopWidth: 1, borderTopColor: Colors.border, paddingVertical: Spacing[5], gap: Spacing[3] },
  q: { ...Typography.headlineSans, fontSize: 17, color: Colors.text },
  a: { ...Typography.body, fontSize: 16, color: Colors.textMuted, lineHeight: 25 },
});

export const generateMetadata = () => pageMetadata({ title: 'FAQ', description: site.faq.items[0]?.a, path: '/faq' });
