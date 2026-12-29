import { View, Text, Pressable, StyleSheet, Linking } from 'react-native';
import { MarketingLayout } from '@/components/MarketingLayout';
import { Colors, Radius, Typography, serifTracking } from '@/lib/theme';
import { SiteHead } from '@/components/SiteHead';
import { site } from '@/lib/siteContent';
import { pageMetadata } from '@/lib/siteMeta';

const { headline, body, email: CONTACT_EMAIL } = site.contact;

export default function Contact() {
  return (
    <MarketingLayout>
      <SiteHead title="Contact" description={body} path="/contact" />
      <View style={styles.section}>
        <Text style={styles.headline}>{headline}</Text>
        <Text style={styles.body}>{body}</Text>
        <Pressable style={styles.emailBtn} onPress={() => Linking.openURL(`mailto:${CONTACT_EMAIL}`)}>
          <Text style={styles.emailBtnText}>{CONTACT_EMAIL}</Text>
        </Pressable>
      </View>
    </MarketingLayout>
  );
}

const styles = StyleSheet.create({
  section: { paddingTop: 64, paddingBottom: 80, gap: 18, maxWidth: 520 },
  headline: { fontFamily: Typography.display.fontFamily, fontSize: 36, color: Colors.text, letterSpacing: serifTracking(36) },
  body: { ...Typography.body, fontSize: 16.5, color: Colors.textMuted, lineHeight: 26 },
  emailBtn: { backgroundColor: Colors.accent, borderRadius: Radius.full, paddingHorizontal: 24, paddingVertical: 15, alignSelf: 'flex-start', marginTop: 8 },
  emailBtnText: { ...Typography.headlineSans, fontSize: 15.5, color: Colors.text },
});

export const generateMetadata = () => pageMetadata({ title: 'Contact', description: site.contact.body, path: '/contact' });
