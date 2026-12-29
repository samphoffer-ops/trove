import { useEffect } from 'react';
import { Redirect } from 'expo-router';
import { Platform, View, Text, Pressable, StyleSheet, ActivityIndicator } from 'react-native';
import { Link } from 'expo-router';
import { Image } from 'expo-image';
import { useAuthStore } from '@/store/useAuthStore';
import { Colors, Radius, Typography, Spacing, serifTracking } from '@/lib/theme';
import { MarketingLayout } from '@/components/MarketingLayout';
import { PhoneMockup } from '@/components/PhoneMockup';
import { useProductsStore } from '@/store/useProductsStore';
import { SiteHead } from '@/components/SiteHead';
import { site, href } from '@/lib/siteContent';
import { pageMetadata } from '@/lib/siteMeta';

function MarketingHome() {
  const home = site.home;
  const { products, fetchProducts } = useProductsStore();
  // Sam's own imagery (content/site.json → home.gallery) leads when present;
  // until then the wall shows live pieces from the catalog.
  const gallery = home.gallery as string[];
  useEffect(() => { if (gallery.length === 0) fetchProducts(); }, []);
  const showcase = products.slice(0, 12);

  return (
    <MarketingLayout>
      <SiteHead path="/" />
      {/* Hero */}
      <View style={styles.hero}>
        <View style={styles.heroCopy}>
          <Text style={styles.tagline}>{home.eyebrow}</Text>
          <Text style={styles.headline}>{home.headline}</Text>
          <Text style={styles.sub}>{home.body}</Text>
          <View style={styles.ctaRow}>
            <Link href={href(home.primaryCta.href)} asChild>
              <Pressable style={styles.heroCta}>
                <Text style={styles.heroCtaText}>{home.primaryCta.label}</Text>
              </Pressable>
            </Link>
            <Link href={href(home.secondaryCta.href)} asChild>
              <Pressable style={styles.heroCtaSecondary}>
                <Text style={styles.heroCtaText}>{home.secondaryCta.label}</Text>
              </Pressable>
            </Link>
          </View>
          {home.note ? <Text style={styles.note}>{home.note}</Text> : null}
        </View>
        <View style={styles.heroVisual}>
          <PhoneMockup width={240} source={{ uri: home.heroImage }} />
        </View>
      </View>

      {/* How it works */}
      <View style={styles.snapshotRow}>
        {home.steps.map(item => (
          <View key={item.label} style={styles.snapshotCard}>
            <Text style={styles.snapshotLabel}>{item.label}</Text>
            <Text style={styles.snapshotBody}>{item.body}</Text>
          </View>
        ))}
      </View>
      <Link href="/features" style={styles.seeHow}>See how it works →</Link>

      {/* Real brand strip — honest legitimacy, not fabricated social proof */}
      <View style={styles.brandStrip}>
        <Text style={styles.brandStripLabel}>{home.brandsLabel}</Text>
        <View style={styles.brandStripRow}>
          {home.brands.map(brand => (
            <Text key={brand} style={styles.brandStripName}>{brand}</Text>
          ))}
        </View>
      </View>

      {/* Imagery wall */}
      <View style={styles.feedSection}>
        <Text style={styles.feedHeadline}>{home.feedHeadline}</Text>
        <View style={styles.feedGrid}>
          {gallery.length > 0
            ? gallery.map(src => (
                <Image key={src} source={{ uri: src }} style={styles.galleryImg} contentFit="cover" />
              ))
            : showcase.map(p => (
                <View key={p.id} style={styles.feedCard}>
                  <Image source={{ uri: p.image }} style={styles.feedImg} contentFit="cover" />
                  <Text style={styles.feedBrand}>{p.brand}</Text>
                  <Text style={styles.feedName} numberOfLines={1}>{p.name}</Text>
                </View>
              ))}
        </View>
      </View>

      {/* Second CTA */}
      <View style={styles.bottomCta}>
        <Text style={styles.bottomCtaHeadline}>{home.closingHeadline}</Text>
        <Link href={href(home.primaryCta.href)} asChild>
          <Pressable style={styles.heroCtaCentered}>
            <Text style={styles.heroCtaText}>{home.primaryCta.label}</Text>
          </Pressable>
        </Link>
      </View>
    </MarketingLayout>
  );
}

export default function Index() {
  const { session, loading, profile, profileLoading } = useAuthStore();

  // The loading flag only flips once the client-side auth listener fires,
  // which never happens during static export's server-side render — gating
  // on it there bakes a bare spinner into the marketing homepage's HTML
  // instead of real content. Skip the gate for that pass only; real
  // browsers (where `window` exists) keep the spinner as before.
  if (typeof window !== 'undefined' && (loading || (session && profileLoading))) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.accent }}>
        <ActivityIndicator color={Colors.bg} />
      </View>
    );
  }

  // Logged-out web visitors land on the marketing site. The native app (already
  // installed from the App Store) skips straight to sign-in — the App Store
  // listing does the "convince them" job there instead.
  if (!session) {
    if (Platform.OS === 'web') return <MarketingHome />;
    return <Redirect href="/(auth)/sign-in" />;
  }

  if (!profile?.onboarding_completed_at) return <Redirect href="/onboarding" />;
  return <Redirect href="/(tabs)/feed" />;
}

const styles = StyleSheet.create({
  hero: {
    flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center',
    gap: 40, paddingTop: 56, paddingBottom: 64,
  },
  heroCopy: { flex: 1, minWidth: 320, gap: 16 },
  tagline:  { fontWeight: Typography.label.fontWeight, fontSize: 14, color: Colors.accent, textTransform: 'uppercase', letterSpacing: 1 },
  headline: { fontFamily: Typography.display.fontFamily, fontSize: 44, color: Colors.text, letterSpacing: serifTracking(44), lineHeight: 50 },
  sub:      { ...Typography.body, fontSize: 17, color: Colors.textMuted, lineHeight: 26, maxWidth: 460 },
  ctaRow:   { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing[4], marginTop: 8 },
  heroCta:  { backgroundColor: Colors.accent, borderRadius: Radius.full, paddingHorizontal: 28, paddingVertical: 16 },
  heroCtaSecondary: { borderRadius: Radius.full, paddingHorizontal: 28, paddingVertical: 15, borderWidth: 1, borderColor: Colors.text },
  note:     { ...Typography.caption, color: Colors.textMuted },
  heroCtaCentered: { backgroundColor: Colors.accent, borderRadius: Radius.full, paddingHorizontal: 28, paddingVertical: 16, alignSelf: 'center', marginTop: 8 },
  heroCtaText: { ...Typography.headlineSans, color: Colors.text },
  heroVisual: { flex: 1, minWidth: 240, alignItems: 'center' },

  snapshotRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 16, paddingVertical: 40 },
  snapshotCard: { flex: 1, minWidth: 200, backgroundColor: Colors.surface, borderRadius: Radius.card, padding: 22, borderWidth: 1, borderColor: Colors.border },
  snapshotLabel: { fontWeight: Typography.label.fontWeight, fontSize: 13, color: Colors.accent, textTransform: 'uppercase', letterSpacing: 0.8, marginBottom: Spacing[3] },
  snapshotBody: { fontWeight: Typography.headlineSans.fontWeight, fontSize: 16, color: Colors.text, lineHeight: 22 },
  seeHow: { ...Typography.cardTitle, fontSize: 14.5, color: Colors.text, textDecorationLine: 'none' } as any,

  brandStrip: { paddingVertical: 40, borderTopWidth: 1, borderTopColor: Colors.border, marginTop: 16 },
  brandStripLabel: { fontWeight: Typography.label.fontWeight, fontSize: 12.5, color: Colors.textMuted, textTransform: 'uppercase', letterSpacing: 0.8, marginBottom: Spacing[4] },
  brandStripRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 28 },
  brandStripName: { fontWeight: Typography.headlineSans.fontWeight, fontSize: 17, color: Colors.text, letterSpacing: -0.2 },

  feedSection: { paddingTop: 64, paddingBottom: 32 },
  feedHeadline: { fontFamily: Typography.display.fontFamily, fontSize: 28, color: Colors.text, letterSpacing: serifTracking(28), marginBottom: Spacing[6] },
  feedGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 16 },
  feedCard: { width: 160 },
  galleryImg: { flexGrow: 1, flexBasis: 220, aspectRatio: 4 / 5, borderRadius: Radius.card, backgroundColor: Colors.stoneSoft },
  feedImg:  { width: 160, height: 200, borderRadius: Radius.card, backgroundColor: Colors.stoneSoft, marginBottom: Spacing[3] },
  feedBrand:{ ...Typography.label, color: Colors.textMuted },
  feedName: { ...Typography.cardTitle, color: Colors.text, marginTop: Spacing[1] },

  bottomCta: { alignItems: 'center', textAlign: 'center', paddingVertical: 72, gap: 20 } as any,
  bottomCtaHeadline: { fontFamily: Typography.display.fontFamily, fontSize: 26, color: Colors.text, textAlign: 'center', maxWidth: 480, letterSpacing: serifTracking(26) },
});

export const generateMetadata = () => pageMetadata({ path: '' });
