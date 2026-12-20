// Crash reporting (Sentry). Everything here is a no-op unless a DSN is set,
// so a checkout without EXPO_PUBLIC_SENTRY_DSN runs exactly as before.
//
//   EXPO_PUBLIC_SENTRY_DSN    the project's DSN; unset = reporting off
//   EXPO_PUBLIC_SENTRY_DEV=1  also report from development builds / Metro
//   EXPO_PUBLIC_SENTRY_TEST   'event' sends one test error at launch;
//                             'crash' force-crashes natively once per install,
//                             5s after launch. Preview builds only.
//
// Privacy: no user is ever attached (no Supabase id, email or name), the SDK's
// default PII is off, and URL query strings and email addresses are scrubbed
// from breadcrumbs and messages before anything leaves the device.
import * as Sentry from '@sentry/react-native';
import { requireOptionalNativeModule } from 'expo';
import Constants from 'expo-constants';
import type { ComponentType } from 'react';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

const DSN = process.env.EXPO_PUBLIC_SENTRY_DSN;
const REPORT_IN_DEV = process.env.EXPO_PUBLIC_SENTRY_DEV === '1';
const TEST_MODE = process.env.EXPO_PUBLIC_SENTRY_TEST;

// expo-application's native module, looked up softly: importing the package
// throws on a dev client built before it was added.
const app = requireOptionalNativeModule<{
  nativeApplicationVersion: string | null;
  nativeBuildVersion: string | null;
}>('ExpoApplication');

const enabled = !!DSN && Platform.OS !== 'web' && (!__DEV__ || REPORT_IN_DEV);

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const scrub = (s: string) => s.replace(EMAIL, '[email]');
const stripQuery = (url: string) => url.split('?')[0];

export function initCrashReporting() {
  if (!enabled) return;

  Sentry.init({
    dsn: DSN,
    environment: __DEV__ ? 'development' : 'production',
    sendDefaultPii: false,
    // Release and dist default to `<bundleId>@<version>+<build>` / `<build>`,
    // which is what the EAS build uploads source maps and dSYMs under.
    beforeSend(event) {
      delete event.user;
      if (event.message) event.message = scrub(event.message);
      event.exception?.values?.forEach(v => { if (v.value) v.value = scrub(v.value); });
      if (event.request?.url) event.request.url = stripQuery(event.request.url);
      return event;
    },
    beforeBreadcrumb(crumb) {
      if (crumb.message) crumb.message = scrub(crumb.message);
      // Supabase REST URLs carry row filters (ids) in the query string.
      if (typeof crumb.data?.url === 'string') crumb.data.url = stripQuery(crumb.data.url);
      if (typeof crumb.data?.to === 'string') crumb.data.to = stripQuery(crumb.data.to);
      if (typeof crumb.data?.from === 'string') crumb.data.from = stripQuery(crumb.data.from);
      return crumb;
    },
  });

  // Native contexts already carry these; tags make them filterable in Sentry.
  Sentry.setTag('app_version', app?.nativeApplicationVersion ?? Constants.expoConfig?.version ?? 'unknown');
  Sentry.setTag('build_number', app?.nativeBuildVersion ?? 'unknown');

  if (TEST_MODE === 'event') {
    Sentry.captureException(new Error('Trove Sentry test event'));
  } else if (TEST_MODE === 'crash') {
    const key = 'trove.sentryTestCrashDone';
    AsyncStorage.getItem(key).then(done => {
      if (done) return;
      AsyncStorage.setItem(key, '1').then(() => setTimeout(() => Sentry.nativeCrash(), 5000));
    });
  }
}

/** Wraps the root component: Sentry's error boundary and touch breadcrumbs. */
export function withCrashReporting<P extends Record<string, unknown>>(Root: ComponentType<P>) {
  return enabled ? Sentry.wrap(Root) : Root;
}
