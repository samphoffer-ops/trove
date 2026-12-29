import { View, Text, StyleSheet } from 'react-native';
import { Link } from 'expo-router';
import { Image } from 'expo-image';
import { MarketingLayout } from '@/components/MarketingLayout';
import { SiteHead } from '@/components/SiteHead';
import { site, href } from '@/lib/siteContent';
import { Colors, Radius, Typography, Spacing, serifTracking } from '@/lib/theme';
import { pageMetadata } from '@/lib/siteMeta';

type Person = { name: string; role?: string; bio?: string; photo?: string; link?: string };

export default function About() {
  const about = site.about;
  // The team section stays hidden until content/site.json → about.team has people.
  const team = about.team as Person[];
  return (
    <MarketingLayout>
      <SiteHead title="About" description={about.mission} path="/about" />
      <View style={styles.section}>
        <Text style={styles.eyebrow}>{about.eyebrow}</Text>
        <Text style={styles.headline}>{about.headline}</Text>

        {about.paragraphs.map(para => (
          <Text key={para} style={styles.paragraph}>{para}</Text>
        ))}

        <View style={styles.missionCard}>
          <Text style={styles.missionLabel}>{about.missionLabel}</Text>
          <Text style={styles.missionText}>{about.mission}</Text>
        </View>
      </View>

      {team.length > 0 && (
        <View style={[styles.section, styles.teamSection]}>
          <Text style={styles.eyebrow}>{about.teamLabel}</Text>
          {team.map(person => (
            <View key={person.name} style={styles.teamCard}>
              {person.photo
                ? <Image source={{ uri: person.photo }} style={styles.teamAvatar} contentFit="cover" />
                : <View style={styles.teamAvatar} />}
              <View style={{ flex: 1 }}>
                <Text style={styles.teamName}>{person.name}</Text>
                {person.role ? <Text style={styles.teamRole}>{person.role}</Text> : null}
                {person.bio ? <Text style={styles.teamBody}>{person.bio}</Text> : null}
                {person.link ? <Link href={href(person.link)} style={styles.teamLink}>{person.link.replace(/^https?:\/\//, '')}</Link> : null}
              </View>
            </View>
          ))}
        </View>
      )}
    </MarketingLayout>
  );
}

const styles = StyleSheet.create({
  section: { paddingTop: 56, paddingBottom: 48, maxWidth: 640 },
  eyebrow: { fontWeight: Typography.label.fontWeight, fontSize: 13, color: Colors.accent, textTransform: 'uppercase', letterSpacing: 0.8, marginBottom: Spacing[3] },
  headline: { fontFamily: Typography.display.fontFamily, fontSize: 34, color: Colors.text, letterSpacing: serifTracking(34), marginBottom: Spacing[5] },
  paragraph: { ...Typography.body, fontSize: 16.5, color: Colors.textMuted, lineHeight: 27, marginBottom: Spacing[4] },
  missionCard: { backgroundColor: Colors.surface, borderWidth: 1, borderColor: Colors.border, borderRadius: Radius.card, padding: 24, marginTop: Spacing[5] },
  missionLabel: { fontWeight: Typography.label.fontWeight, fontSize: 12.5, color: Colors.textMuted, textTransform: 'uppercase', letterSpacing: 0.8, marginBottom: Spacing[3] },
  missionText: { fontWeight: Typography.headlineSans.fontWeight, fontSize: 19, color: Colors.text, lineHeight: 27, letterSpacing: -0.3 },
  teamSection: { borderTopWidth: 1, borderTopColor: Colors.border, paddingTop: 40, gap: Spacing[5] },
  teamCard: { flexDirection: 'row', gap: 18, alignItems: 'flex-start' },
  teamAvatar: { width: 72, height: 72, borderRadius: 36, backgroundColor: Colors.stoneSoft },
  teamName: { ...Typography.headlineSans, fontSize: 16, color: Colors.text, marginBottom: Spacing[1] },
  teamRole: { ...Typography.caption, color: Colors.textMuted, marginBottom: Spacing[2] },
  teamBody: { ...Typography.body, fontSize: 14.5, color: Colors.textMuted, lineHeight: 22, maxWidth: 440 },
  teamLink: { ...Typography.caption, color: Colors.text, marginTop: Spacing[2] },
});

export const generateMetadata = () => pageMetadata({ title: 'About', description: site.about.mission, path: '/about' });
