import { useCallback, useEffect, useState } from 'react';
import { ActionSheetIOS, Platform } from 'react-native';
import { ActionSheet, type ActionSheetOption } from '@/components/ActionSheet';
import { notify, confirmAction } from '@/lib/alerts';
import * as haptics from '@/lib/haptics';
import {
  REPORT_REASONS, blockUser, fetchIsBlocked, reportUser, unblockUser, type ReportReason,
} from '@/lib/moderation';

interface SheetConfig {
  title?: string;
  message?: string;
  options: ActionSheetOption[];
}

// The native iOS action sheet, with the app's bottom sheet as the fallback
// on web and Android, where ActionSheetIOS doesn't exist.
function useActionSheet() {
  const [sheet, setSheet] = useState<SheetConfig | null>(null);
  // Remounts the fallback for each sheet, so one sheet opening another
  // (menu → report reasons) slides in again instead of staying hidden.
  const [key, setKey] = useState(0);

  const show = useCallback((config: SheetConfig) => {
    if (Platform.OS === 'ios') {
      const labels = [...config.options.map(o => o.label), 'Cancel'];
      const destructive = config.options.flatMap((o, i) => (o.destructive ? [i] : []));
      ActionSheetIOS.showActionSheetWithOptions(
        {
          title:   config.title,
          message: config.message,
          options: labels,
          cancelButtonIndex: labels.length - 1,
          destructiveButtonIndex: destructive.length ? destructive : undefined,
        },
        i => config.options[i]?.onPress(),
      );
      return;
    }
    setKey(k => k + 1);
    setSheet(config);
  }, []);

  const element = (
    <ActionSheet
      key={key}
      visible={!!sheet}
      title={sheet?.title}
      message={sheet?.message}
      options={sheet?.options ?? []}
      onCancel={() => setSheet(null)}
    />
  );

  return { show, element };
}

/**
 * Report and block for one other user (#96): the "…" menu on a thread or
 * profile, long-press on a message, and the confirmations that follow.
 * Render `sheet` once in the screen so the web/Android fallback can show.
 */
export function useSafetyActions(
  other: { id: string; name: string } | null,
  { onBlocked, onUnblocked }: { onBlocked?: () => void; onUnblocked?: () => void } = {},
) {
  const [blocked, setBlocked] = useState(false);
  const { show, element } = useActionSheet();
  const id = other?.id;
  const name = other?.name ?? 'this account';

  useEffect(() => {
    if (id) fetchIsBlocked(id).then(setBlocked);
  }, [id]);

  async function doBlock() {
    if (!id) return;
    const error = await blockUser(id);
    if (error) { notify('Couldn\'t block', 'Check your connection and try again.'); return; }
    setBlocked(true);
    onBlocked?.();
  }

  async function doUnblock() {
    if (!id) return;
    const error = await unblockUser(id);
    if (error) { notify('Couldn\'t unblock', 'Check your connection and try again.'); return; }
    setBlocked(false);
    onUnblocked?.();
  }

  function confirmBlock() {
    confirmAction(
      `Block ${name}?`,
      'They won\'t be able to message you, and your conversation will be hidden. They won\'t be told you blocked them.',
      'Block',
      doBlock,
    );
  }

  function confirmUnblock() {
    confirmAction(`Unblock ${name}?`, 'They\'ll be able to message you again.', 'Unblock', doUnblock, { destructive: false });
  }

  async function sendReport(reason: ReportReason, target: { shareId?: string; messageId?: string }) {
    if (!id) return;
    const error = await reportUser(id, reason, target);
    if (error) { notify('Couldn\'t send report', 'Check your connection and try again.'); return; }
    haptics.reportSent();
    if (blocked) {
      notify('Thanks for telling us', 'We review every report within 24 hours.');
    } else {
      confirmAction(
        'Thanks for telling us',
        `We review every report within 24 hours. You can also block ${name} so they can't message you.`,
        `Block ${name}`,
        doBlock,
        { cancelLabel: 'Done' },
      );
    }
  }

  function report(target: { shareId?: string; messageId?: string } = {}) {
    show({
      title:   target.shareId || target.messageId ? 'Report message' : `Report ${name}`,
      message: `Why are you reporting this? Only the Trove team sees reports, and ${name} isn't told.`,
      options: REPORT_REASONS.map(r => ({ label: r.label, onPress: () => sendReport(r.reason, target) })),
    });
  }

  /** The "…" menu: optional extra rows first, then report and block. */
  function openUserMenu(extra: ActionSheetOption[] = []) {
    show({
      title: name,
      options: [
        ...extra,
        { label: `Report ${name}`, onPress: () => report() },
        blocked
          ? { label: `Unblock ${name}`, onPress: confirmUnblock }
          : { label: `Block ${name}`, destructive: true, onPress: confirmBlock },
      ],
    });
  }

  /** Long-press on a message they sent. */
  function openMessageMenu(target: { shareId?: string; messageId?: string }) {
    haptics.quickActionsOpen();
    show({ options: [{ label: 'Report message', destructive: true, onPress: () => report(target) }] });
  }

  return { blocked, openUserMenu, openMessageMenu, confirmUnblock, sheet: element };
}
