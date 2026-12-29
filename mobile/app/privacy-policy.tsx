import { LegalDocument } from '@/components/LegalDocument';
import { pageMetadata } from '@/lib/siteMeta';

// Keep this in step with the App Store privacy label in
// docs/app-store-listing.md, section 2. Apple compares the two.
export default function PrivacyPolicy() {
  return (
    <LegalDocument
      title="Privacy Policy"
      updated="December 29, 2026"
      intro="This policy explains what information Trove collects, how it's used, who it's shared with, and the choices you have. Trove is a shopping discovery app: we help you find clothing from independent brands and send you to the brand's own site to buy."
      sections={[
        {
          heading: 'Information we collect',
          body:
            'Account information: your email address, username and display name. If you sign in with Apple or Google, we receive your email address (Apple may give us a private relay address instead) and your name.\n\n' +
            'Profile: the photo and bio you add, and the country you choose in Settings so prices show in your currency. We don\u2019t read your device\u2019s location.\n\n' +
            'Taste profile: the pieces you say yes or no to during onboarding, the styles and categories you ask never to see, and any changes you make to them later.\n\n' +
            'Boards and saves: the boards you create, their names and cover photos, whether each is public or private, and the products you save to them.\n\n' +
            'Activity in the app: the products you open, save, mark as not for you or tap through to a brand\u2019s site, which products the feed showed you, how long you spent on a product page, and the brands and people you follow.\n\n' +
            'Messages: the messages and products you send to other people in Trove, and any reports you make.\n\n' +
            'Push notification tokens: if you turn on notifications, a token that lets us send them to your device, along with your notification settings.\n\n' +
            'Crash reports: if the app crashes or hits an error, a report with technical details such as the app version, device model and what went wrong. Crash reports aren\u2019t linked to your account.\n\n' +
            'We don\u2019t collect payment information or what you buy. Purchases happen on the brand\u2019s own website, not in Trove.',
        },
        {
          heading: 'How we use your information',
          body:
            'We use your taste profile and activity to choose and order the products in your feed. ' +
            'We use your account information to run your account, your boards, and the social features you choose to use: following, messages and sharing. ' +
            'We use your activity, together with everyone else\u2019s, to understand how Trove is used and to improve it. ' +
            'We use crash reports only to find and fix problems in the app.\n\n' +
            'When you tap through to shop a product, Trove opens the brand\u2019s website in your browser. We record that you tapped through, but we don\u2019t see your payment details or what you buy on the brand\u2019s site.\n\n' +
            'We don\u2019t use your information for advertising, and we don\u2019t track you across other companies\u2019 apps or websites.',
        },
        {
          heading: 'Who we share information with',
          body:
            'We don\u2019t sell your personal information. We use these service providers to run Trove, and each gets only what it needs:\n\n' +
            'Supabase hosts our database, file storage and servers. It stores your account and app data, including photos you upload, on our behalf.\n\n' +
            'Sentry receives crash reports. We remove your account details, email addresses and web addresses\u2019 query strings from reports before they leave your device, and Sentry doesn\u2019t store your IP address.\n\n' +
            'Brands: when you tap through to shop, your browser opens the brand\u2019s own website, which receives what any website receives from your browser, such as your IP address. We don\u2019t send the brand your Trove account, name or email address. What happens on the brand\u2019s site is covered by that brand\u2019s own privacy policy.\n\n' +
            'Apple and Google handle sign-in if you choose Sign in with Apple or Sign in with Google.\n\n' +
            'Expo and Apple Push Notification service deliver push notifications. They receive your device\u2019s push token and the notification\u2019s text.\n\n' +
            'We may later work with affiliate partners that pay Trove a commission when you buy from a brand. If we do, we\u2019ll update this policy first.',
        },
        {
          heading: 'What other people on Trove can see',
          body:
            'Your username, display name, photo and bio are public, and so are your public boards and the products saved to them. Other Trove users can also see who and which brands you follow and how many followers you have, and people who follow you see your new public boards and saves in their Following feed.\n\n' +
            'A private board, and what\u2019s saved to it, is visible only to you. Your email address, country, taste profile and activity are never shown to other people.\n\n' +
            'Messages and products you send to someone are visible to that person. If you block someone, they can\u2019t message you or see your boards.',
        },
        {
          heading: 'Your choices and rights',
          body:
            'You can change your taste preferences, profile, country and notification settings at any time, make any board private or public, and delete any board.\n\n' +
            'You can permanently delete your account in the app from Settings \u2192 Delete account. This deletes your account and profile, your profile photo and board cover photos, your taste profile, boards and saves, follows, messages, activity history (including product views and click-outs), and push tokens. It can\u2019t be undone.\n\n' +
            'If you have questions about your data or want a copy of it, email us at the address below.',
        },
        {
          heading: 'Children\u2019s privacy',
          body:
            'Trove is not directed at children under 13, and we do not knowingly collect information from anyone under 13. If you believe a child has created an account, contact us and we\u2019ll remove it.',
        },
        {
          heading: 'Data retention',
          body:
            'We keep your information for as long as your account is open. When you delete your account, the information listed above, including the photos you uploaded, is permanently deleted.\n\n' +
            'One exception: reports. If you reported someone, or someone reported you, we keep the report, including the usernames at the time and the reported message, so we can keep Trove safe. The report is no longer linked to the deleted account.\n\n' +
            'Crash reports are kept by Sentry for a limited period and then deleted. They\u2019re never linked to your account.',
        },
        {
          heading: 'Changes to this policy',
          body:
            'If we make material changes to this policy, we\u2019ll update the date above and, where appropriate, tell you in the app.',
        },
        {
          heading: 'Contact us',
          body: 'Questions about this policy or your data? Email us at privacy@shoptrove.app.',
        },
      ]}
    />
  );
}

export const generateMetadata = () => pageMetadata({ title: 'Privacy Policy', description: 'What information Trove collects, how it is used, and the choices you have.', path: '/privacy-policy' });
