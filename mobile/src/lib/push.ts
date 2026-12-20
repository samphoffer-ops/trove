// Push notifications (#102): permission, this device's Expo push token, the
// per-type preferences, and what happens when a notification arrives or is
// tapped. Sending is server-side (supabase/functions/send-push).
//
// When to ask: never at launch. Following Apple's guidance, the app first
// explains what notifications are for, in context, on its own sheet
// (app/notifications-primer.tsx), and only shows the system prompt when the
// person taps "Turn on". offerPush() decides whether that sheet may show:
// only while iOS hasn't asked yet, at most twice, and a week apart.
// Settings → Notifications can always turn them on.
//
// Hooks for later issues:
//   * #103 (DMs, followers): call offerPush('message') after someone sends
//     their first message, and suppressForegroundPush() on a thread screen so
//     its own messages don't banner over it.
//   * #104 (price drops): offerPush('price_watch') where it fits; sending
//     uses sendPush() from supabase/functions/_shared/push.ts.
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import Constants from 'expo-constants';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router, type Href } from 'expo-router';
import { supabase } from '@/lib/supabase';

export type PushType = 'messages' | 'followers' | 'price_drops';
export type PushPermission = 'granted' | 'denied' | 'undetermined';
export type PushOfferReason = 'first_save' | 'message' | 'price_watch';

export const pushSupported = Platform.OS === 'ios' || Platform.OS === 'android';

// ---------------------------------------------------------------- permission

function toPermission(p: Notifications.NotificationPermissionsStatus): PushPermission {
  const ios = p.ios?.status;
  if (p.granted
    || ios === Notifications.IosAuthorizationStatus.PROVISIONAL
    || ios === Notifications.IosAuthorizationStatus.EPHEMERAL) return 'granted';
  return p.canAskAgain ? 'undetermined' : 'denied';
}

export async function getPushPermission(): Promise<PushPermission> {
  if (!pushSupported) return 'denied';
  return toPermission(await Notifications.getPermissionsAsync());
}

/** Shows the system prompt (if iOS still allows it) and registers on yes. */
export async function requestPushPermission(): Promise<PushPermission> {
  if (!pushSupported) return 'denied';
  const result = toPermission(await Notifications.requestPermissionsAsync({
    ios: { allowAlert: true, allowBadge: true, allowSound: true },
  }));
  if (result === 'granted') await registerPushToken();
  return result;
}

// ---------------------------------------------------------------- token

let currentToken: string | null = null;

/**
 * Stores this device's token for the signed-in user. Safe to call often:
 * on launch and sign-in it re-registers, which also moves a shared phone's
 * token to whoever is signed in now. Does nothing without permission.
 */
export async function registerPushToken(): Promise<void> {
  if (!pushSupported) return;
  try {
    if ((await getPushPermission()) !== 'granted') return;
    const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
    currentToken = token;
    const { error } = await supabase.rpc('register_push_token', { p_token: token, p_platform: Platform.OS });
    if (error && __DEV__) console.warn('[push] token not stored:', error.message);
  } catch (e) {
    // No APNs entitlement (Expo Go, an unsigned simulator build) or offline.
    if (__DEV__) console.warn('[push] no token:', e);
  }
}

/** Call before signing out, while the session can still reach the database. */
export async function unregisterPushToken(): Promise<void> {
  if (!currentToken) return;
  const token = currentToken;
  currentToken = null;
  const { error } = await supabase.rpc('unregister_push_token', { p_token: token });
  if (error && __DEV__) console.warn('[push] token not removed:', error.message);
}

// ---------------------------------------------------------------- the ask

const OFFER_KEY = 'trove.pushOffer';
const MAX_OFFERS = 2;
const OFFER_GAP_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Opens the notifications sheet if now is a good moment to explain them:
 * iOS hasn't asked yet, the sheet has shown fewer than twice, and not in the
 * past week. Returns whether it opened.
 */
export interface PushOfferImage { image: string; blurhash?: string | null; ratio?: number | null }

export async function offerPush(reason: PushOfferReason, art?: PushOfferImage): Promise<boolean> {
  if (!pushSupported) return false;
  try {
    if ((await getPushPermission()) !== 'undetermined') return false;
    const raw = await AsyncStorage.getItem(OFFER_KEY);
    const seen: { count: number; last: number } = raw ? JSON.parse(raw) : { count: 0, last: 0 };
    if (seen.count >= MAX_OFFERS || Date.now() - seen.last < OFFER_GAP_MS) return false;
    await AsyncStorage.setItem(OFFER_KEY, JSON.stringify({ count: seen.count + 1, last: Date.now() }));
    router.push({
      pathname: '/notifications-primer',
      params: {
        reason,
        ...(art ? { image: art.image, blurhash: art.blurhash ?? '', ratio: String(art.ratio ?? '') } : {}),
      },
    });
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- preferences

export type PushPreferences = Record<PushType, boolean>;
export const DEFAULT_PREFERENCES: PushPreferences = { messages: true, followers: true, price_drops: true };

export async function fetchPushPreferences(): Promise<PushPreferences> {
  const { data } = await supabase
    .from('notification_preferences')
    .select('messages, followers, price_drops')
    .maybeSingle();
  return { ...DEFAULT_PREFERENCES, ...(data ?? {}) };
}

export async function savePushPreference(userId: string, type: PushType, on: boolean): Promise<{ error?: string }> {
  const { error } = await supabase
    .from('notification_preferences')
    .upsert({ user_id: userId, [type]: on, updated_at: new Date().toISOString() }, { onConflict: 'user_id' });
  return error ? { error: error.message } : {};
}

// ---------------------------------------------------------------- arriving and tapping

type Suppressor = (data: Record<string, unknown>) => boolean;
const suppressors = new Set<Suppressor>();

/**
 * While the returned cleanup hasn't run, notifications for which `fn`
 * returns true don't show while the app is open (e.g. messages from the
 * thread on screen). Returns the cleanup.
 */
export function suppressForegroundPush(fn: Suppressor): () => void {
  suppressors.add(fn);
  return () => { suppressors.delete(fn); };
}

let handlerSet = false;

/** Call once at startup: how notifications show while the app is open. */
export function initPushHandling() {
  if (!pushSupported || handlerSet) return;
  handlerSet = true;
  Notifications.setNotificationHandler({
    handleNotification: async (n) => {
      const data = (n.request.content.data ?? {}) as Record<string, unknown>;
      const show = ![...suppressors].some(fn => fn(data));
      return { shouldShowBanner: show, shouldShowList: show, shouldPlaySound: false, shouldSetBadge: false };
    },
  });
  Notifications.addPushTokenListener(() => { void registerPushToken(); });
}

/** The in-app path a tapped notification should open, if it carries one. */
export function pathFromNotification(response: Notifications.NotificationResponse | null): string | null {
  if (!response || response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return null;
  const url = response.notification.request.content.data?.url;
  // In-app paths only: '/inbox/…', not '//evil.example' or a full URL.
  return typeof url === 'string' && /^\/(?!\/)/.test(url) ? url : null;
}

/**
 * Opens the screen a tapped notification points to, once the app is ready
 * to navigate (launch finished, signed in). Covers taps that launched the
 * app as well as taps while it was running. Mount once, in the root layout.
 */
export function usePushRouting(ready: boolean) {
  const [pending, setPending] = useState<string | null>(null);

  // Not useLastNotificationResponse(): it throws on web, which would take
  // the marketing site down with it.
  useEffect(() => {
    if (!pushSupported) return;
    const take = (r: Notifications.NotificationResponse | null) => {
      const path = pathFromNotification(r);
      if (path) setPending(path);
    };
    take(Notifications.getLastNotificationResponse());
    const sub = Notifications.addNotificationResponseReceivedListener(take);
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (!ready || !pending) return;
    setPending(null);
    Notifications.clearLastNotificationResponse();
    router.push(pending as Href);
  }, [ready, pending]);
}
