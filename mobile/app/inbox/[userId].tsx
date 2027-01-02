import { PUBLIC_PROFILE_COLUMNS } from '@/lib/profiles';
import { useEffect, useRef, useState } from 'react';
import {
  View, Text, ScrollView, Pressable, StyleSheet, Animated,
  ActivityIndicator, TextInput, KeyboardAvoidingView, Platform, useWindowDimensions, type ScrollViewInstance,
} from 'react-native';
import { useLocalSearchParams, router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuthStore } from '@/store/useAuthStore';
import { useShareStore } from '@/store/useShareStore';
import { useBoardStore } from '@/store/useBoardStore';
import { supabase } from '@/lib/supabase';
import { ChevronLeftIcon, DotsIcon } from '@/components/Icons';
import { useSafetyActions } from '@/components/useSafetyActions';
import { notify } from '@/lib/alerts';
import { sendErrorAlert } from '@/lib/moderation';
import { offerPush, suppressForegroundPush } from '@/lib/push';
import { ProductCard } from '@/components/ProductCard';
import { Colors, Radius, Typography, Spacing, DisplayScaling } from '@/lib/theme';
import { Share, Product } from '@/types';
import { WebFrame } from '@/components/WebFrame';
import { goBack, openSaveSheet } from '@/lib/navigation';

const MAX_WIDTH = 480;

function timeAgo(iso: string) {
  const mins = Math.max(1, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

export default function Conversation() {
  const { userId, name: paramName } = useLocalSearchParams<{ userId: string; name: string }>();
  const insets = useSafeAreaInsets();
  const { user } = useAuthStore();
  const { markRead, sendMessage, fetchInbox } = useShareStore();
  const { isProductSaved } = useBoardStore();
  const [shares, setShares] = useState<Share[]>([]);
  const [loading, setLoading] = useState(true);
  const [otherName, setOtherName] = useState(paramName ?? 'Messages');
  const [reply, setReply] = useState('');
  const [sending, setSending] = useState(false);
  const scrollRef = useRef<ScrollViewInstance>(null);
  // Report and block (#96). Blocking hides the thread, so leave it.
  const safety = useSafetyActions(userId ? { id: userId, name: otherName } : null, {
    onBlocked: () => { fetchInbox(); goBack('/inbox'); },
  });
  const { width } = useWindowDimensions();
  // Shared products render at the feed's card width (spec §7 Feed).
  const cardWidth = (Math.min(width, MAX_WIDTH) - Spacing.screen * 2 - Spacing.gutter) / 2;

  // iOS large-title pattern: the oversized name heads the thread, and the
  // small name in the top bar fades in once it has scrolled away.
  const scrollY = useRef(new Animated.Value(0)).current;
  const [titleBottom, setTitleBottom] = useState(80);
  const barTitleOpacity = scrollY.interpolate({
    inputRange: [titleBottom - 24, titleBottom],
    outputRange: [0, 1],
    extrapolate: 'clamp',
  });

  async function load() {
    if (!user || !userId) return;
    const { data } = await supabase
      .from('shares')
      .select(`*, profiles!shares_sender_id_fkey(${PUBLIC_PROFILE_COLUMNS})`)
      .or(`and(sender_id.eq.${user.id},recipient_id.eq.${userId}),and(sender_id.eq.${userId},recipient_id.eq.${user.id})`)
      .order('created_at', { ascending: true });

    const list = (data ?? []) as Share[];
    setShares(list);

    const theirShare = list.find(s => s.sender_id === userId);
    if (theirShare?.profiles) {
      setOtherName(theirShare.profiles.display_name ?? theirShare.profiles.username ?? paramName ?? 'Messages');
    }

    list.filter(s => s.sender_id === userId && !s.read_at).forEach(s => markRead(s.id));
    setLoading(false);
    setTimeout(() => scrollRef.current?.scrollToEnd({ animated: false }), 50);
  }

  useEffect(() => { load(); }, [user, userId]);

  // A push from the person on screen (#103) doesn't banner over their own
  // thread: the thread reloads to show the new message instead.
  const loadRef = useRef(load);
  loadRef.current = load;
  useEffect(() => {
    if (!userId) return;
    return suppressForegroundPush(data => {
      if (data.type !== 'messages' || data.sender_id !== userId) return false;
      void loadRef.current();
      return true;
    });
  }, [userId]);

  // Live thread (#93): new shares from the person on screen arrive over
  // Realtime (066 publishes shares). RLS (shares_read) means only rows sent
  // to me reach this channel. Each one reloads the thread, which also marks
  // it read. After a reconnect, reload once to pick up anything missed.
  useEffect(() => {
    if (!user || !userId) return;
    let subscribedOnce = false;
    const channel = supabase
      .channel(`thread:${user.id}:${userId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'shares', filter: `sender_id=eq.${userId}` },
        payload => {
          if ((payload.new as Share).recipient_id !== user.id) return;
          void loadRef.current();
        },
      )
      .subscribe(status => {
        if (status !== 'SUBSCRIBED') return;
        if (subscribedOnce) void loadRef.current();
        subscribedOnce = true;
      });
    return () => { void supabase.removeChannel(channel); };
  }, [user?.id, userId]);

  async function handleSend() {
    if (!reply.trim() || !userId || sending) return;
    setSending(true);
    const error = await sendMessage(userId, reply.trim());
    if (error) {
      // Keeps the draft so the sender can edit it (content filter, 049).
      const alert = sendErrorAlert(error);
      notify(alert.title, alert.message);
      setSending(false);
      return;
    }
    setReply('');
    await load();
    setSending(false);
    // Having just written to someone is when hearing back matters: explain
    // notifications if iOS hasn't asked yet (src/lib/push.ts decides).
    void offerPush('message');
    setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 100);
  }

  return (
    <WebFrame maxWidth={MAX_WIDTH}>
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={0}
    >
    <View style={[styles.root, { paddingTop: insets.top }]}>
      <View style={styles.topBar}>
        <Pressable onPress={() => goBack('/inbox')} hitSlop={11} accessibilityRole="button" accessibilityLabel="Back">
          <ChevronLeftIcon />
        </Pressable>
        <Animated.Text style={[styles.topBarTitle, { opacity: barTitleOpacity }]} numberOfLines={1} importantForAccessibility="no">
          {otherName}
        </Animated.Text>
        <Pressable
          onPress={() => safety.openUserMenu([{ label: 'View profile', onPress: () => router.push(`/user/${userId}`) }])}
          hitSlop={11}
          accessibilityRole="button"
          accessibilityLabel={`More options for ${otherName}`}
        >
          <DotsIcon color={Colors.text} size={22} />
        </Pressable>
      </View>

      {loading ? (
        <View style={styles.loader}>
          <ActivityIndicator color={Colors.accent} />
        </View>
      ) : (
        <Animated.ScrollView
          ref={scrollRef}
          contentContainerStyle={styles.content}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          scrollEventThrottle={16}
          onScroll={Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], { useNativeDriver: true })}
        >
          {/* The thread's editorial moment (spec §1): the other person's name, oversized and left-aligned */}
          {/* Tapping the name opens their profile (#99), like a contact in Messages */}
          <Pressable
            onPress={() => router.push(`/user/${userId}`)}
            onLayout={e => setTitleBottom(e.nativeEvent.layout.y + e.nativeEvent.layout.height)}
            accessibilityRole="button"
            accessibilityHint="Opens their profile"
          >
            <Text {...DisplayScaling} style={styles.name} numberOfLines={2} accessibilityRole="header">
              {otherName}
            </Text>
          </Pressable>

          {shares.length === 0 ? (
            <Text style={styles.emptyBody}>Nothing shared yet.</Text>
          ) : (
            shares.map(share => {
              const isFromMe = share.sender_id === user?.id;
              const p = share.product_data;

              return (
                // Long-press a message they sent to report it (#96); VoiceOver
                // gets the same as a custom action.
                <Pressable
                  key={share.id}
                  style={[styles.bubble, isFromMe && styles.bubbleMe]}
                  onLongPress={isFromMe ? undefined : () => safety.openMessageMenu({ shareId: share.id })}
                  delayLongPress={350}
                  accessibilityActions={isFromMe ? undefined : [{ name: 'report', label: 'Report message' }]}
                  onAccessibilityAction={e => { if (e.nativeEvent.actionName === 'report') safety.openMessageMenu({ shareId: share.id }); }}
                >
                  <Text style={styles.bubbleMeta}>
                    {isFromMe ? 'You' : otherName} · {timeAgo(share.created_at)}
                  </Text>

                  {p ? (
                    <View style={{ width: cardWidth }}>
                      <ProductCard
                        product={{ ...p, id: share.product_id ?? p.id }}
                        saved={isProductSaved(share.product_id!)}
                        onSave={openSaveSheet}
                      />
                    </View>
                  ) : null}

                  {share.message ? (
                    <View style={[styles.message, isFromMe ? styles.messageMe : styles.messageThem]}>
                      <Text style={styles.messageText}>{share.message}</Text>
                    </View>
                  ) : null}
                </Pressable>
              );
            })
          )}
        </Animated.ScrollView>
      )}

      {safety.blocked ? (
        // Reached only by an open screen at the moment of blocking or a
        // stale link: blocked threads are hidden from the inbox.
        <View style={[styles.replyBar, styles.blockedBar, { paddingBottom: insets.bottom + Spacing[3] }]}>
          <Text style={styles.blockedText}>You blocked {otherName}.</Text>
          <Pressable onPress={safety.confirmUnblock} hitSlop={11} accessibilityRole="button">
            <Text style={styles.unblockText}>Unblock</Text>
          </Pressable>
        </View>
      ) : (
      /* Reply bar: the send button is the screen's one primary action */
      <View style={[styles.replyBar, { paddingBottom: insets.bottom + Spacing[3] }]}>
        <TextInput
          style={styles.replyInput}
          placeholder="Message"
          placeholderTextColor={Colors.textMuted}
          value={reply}
          onChangeText={setReply}
          multiline
          maxLength={500}
          returnKeyType="send"
          blurOnSubmit={false}
          onSubmitEditing={handleSend}
        />
        <Pressable
          style={[styles.sendBtn, (!reply.trim() || sending) && styles.sendBtnDisabled]}
          onPress={handleSend}
          disabled={!reply.trim() || sending}
          accessibilityRole="button"
          accessibilityLabel="Send"
        >
          {sending
            ? <ActivityIndicator size="small" color={Colors.ink} />
            : <Text style={styles.sendBtnText}>↑</Text>}
        </Pressable>
      </View>
      )}
      {safety.sheet}
    </View>
    </KeyboardAvoidingView>
    </WebFrame>
  );
}

const CONTROL = 40;

const styles = StyleSheet.create({
  root:   { flex: 1, backgroundColor: Colors.bg },
  topBar: {
    flexDirection: 'row', alignItems: 'center', gap: Spacing[4],
    height: 44, paddingHorizontal: Spacing.screen,
  },
  topBarTitle:  { ...Typography.cardTitle, color: Colors.text, flex: 1, textAlign: 'center' },
  loader: { flex: 1, alignItems: 'center', justifyContent: 'center' },

  content: { paddingHorizontal: Spacing.screen, paddingBottom: Spacing[5], gap: Spacing[5] },
  name:    { ...Typography.display, color: Colors.text, paddingTop: Spacing[4], marginBottom: Spacing[3] },

  bubble:     { gap: Spacing[2], alignItems: 'flex-start' },
  bubbleMe:   { alignItems: 'flex-end' },
  bubbleMeta: { ...Typography.caption, color: Colors.textMuted },

  message: {
    backgroundColor: Colors.surface, borderRadius: Radius.md,
    paddingHorizontal: Spacing[4], paddingVertical: Spacing[3],
    maxWidth: '85%',
  },
  messageThem: { borderBottomLeftRadius: Radius.badge },
  messageMe:   { borderBottomRightRadius: Radius.badge },
  messageText: { ...Typography.body, color: Colors.text },

  replyBar: {
    flexDirection: 'row', alignItems: 'flex-end', gap: Spacing[3],
    paddingHorizontal: Spacing.screen, paddingTop: Spacing[4],
    borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: Colors.border,
    backgroundColor: Colors.bg,
  },
  replyInput: {
    flex: 1, minHeight: CONTROL, maxHeight: 120,
    borderWidth: 1, borderColor: Colors.border, borderRadius: Radius.md,
    paddingHorizontal: Spacing[4], paddingTop: Spacing[3], paddingBottom: Spacing[3],
    ...Typography.body, color: Colors.text,
    backgroundColor: Colors.surface,
  },
  sendBtn: {
    width: CONTROL, height: CONTROL, borderRadius: Radius.pill,
    backgroundColor: Colors.accent,
    alignItems: 'center', justifyContent: 'center',
  },
  sendBtnDisabled: { opacity: 0.3 },
  sendBtnText: { ...Typography.headlineSans, color: Colors.ink },

  blockedBar:  { alignItems: 'center', justifyContent: 'space-between' },
  blockedText: { ...Typography.body, color: Colors.textMuted, flex: 1 },
  unblockText: { ...Typography.cardTitle, color: Colors.text },

  emptyBody: { ...Typography.body, color: Colors.textMuted, maxWidth: 300 },
});
