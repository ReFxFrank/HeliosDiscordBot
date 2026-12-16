'use client';

import { useEffect, useState, useTransition, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { Check, Undo2 } from 'lucide-react';
import { rewardQueueAction, type RewardQueueAction } from '../../lib/twitch-rewards-actions';
import {
  REWARDS_QUEUE_ERROR_MS,
  REWARDS_QUEUE_REFRESH_MS,
  hiddenPendingNote,
  refundConfirmText,
  refundReasonLabel,
  resolvedByLabel,
  viewerLabel,
  type RewardQueueItem,
} from '../../lib/twitch-rewards';
import { Card } from '../ui/glass-card';
import { Badge } from '../ui/badge';
import { buttonClass } from '../ui/button';
import { EmptyState } from '../ui/empty-state';

function ItemRow({
  item,
  currency,
  children,
}: {
  item: RewardQueueItem;
  currency: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface-sunken)] px-3 py-2 sm:flex-row sm:items-start">
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--color-fg-muted)]">
          <span className="font-medium text-[var(--color-fg-secondary)]">
            {viewerLabel(item.displayName, item.login)}
          </span>
          <span>{item.cost > 0 ? `${item.cost.toLocaleString('en-US')} ${currency}` : 'free'}</span>
          <span>{item.ago}</span>
          <Badge tone={item.source === 'WEB' ? 'info' : 'neutral'}>
            {item.source === 'WEB' ? 'Web' : 'Chat'}
          </Badge>
        </p>
        <p className="text-sm text-[var(--color-fg)]">
          <span className="font-medium">{item.rewardTitle}</span>
          {item.input && (
            <span className="break-words text-[var(--color-fg-secondary)]"> · {item.input}</span>
          )}
        </p>
      </div>
      {children && <div className="flex shrink-0 flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}

/** Redemptions waiting for the streamer (newest first) and the latest resolved ones. */
export function RewardsQueue({
  guildId,
  currency,
  pending,
  pendingTotal,
  recent,
}: {
  guildId: string;
  currency: string;
  pending: RewardQueueItem[];
  /** Every waiting redemption, including ones older than the list shows. */
  pendingTotal: number;
  recent: RewardQueueItem[];
}) {
  const router = useRouter();
  const [busy, startTransition] = useTransition();
  const [working, setWorking] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Keep the lists current while the page is open.
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') router.refresh();
    }, REWARDS_QUEUE_REFRESH_MS);
    return () => clearInterval(timer);
  }, [router]);

  // An error is about a row the refresh may since have removed: don't leave it up.
  useEffect(() => {
    if (!error) return;
    const timer = setTimeout(() => setError(null), REWARDS_QUEUE_ERROR_MS);
    return () => clearTimeout(timer);
  }, [error]);

  const act = (item: RewardQueueItem, action: RewardQueueAction) => {
    const question = action === 'refund' ? refundConfirmText(item, currency) : null;
    if (question && !window.confirm(question)) return;
    setError(null);
    setWorking(item.id);
    startTransition(async () => {
      try {
        const result = await rewardQueueAction(guildId, item.id, action);
        setError(result.ok ? null : (result.error ?? 'Something went wrong.'));
      } catch {
        setError('Something went wrong.');
      } finally {
        setWorking(null);
        router.refresh();
      }
    });
  };

  const hiddenNote = hiddenPendingNote(pending.length, pendingTotal);

  return (
    <div className="flex flex-col gap-4">
      <Card className="flex flex-col gap-3 p-5">
        <h3 className="text-sm font-semibold text-[var(--color-fg)]">
          Waiting ({Math.max(pendingTotal, pending.length).toLocaleString('en-US')})
        </h3>
        {error && <p className="text-sm text-[var(--color-danger)]">{error}</p>}
        {hiddenNote && <p className="text-xs text-[var(--color-fg-muted)]">{hiddenNote}</p>}
        {pending.length === 0 ? (
          <EmptyState compact art="pad" title="Nothing waiting." />
        ) : (
          pending.map((item) => (
            <ItemRow key={item.id} item={item} currency={currency}>
              {item.checking ? (
                // The bot checks web text and bans first, and may refund it
                // itself: Done waits until it has (Refund doesn't).
                <span title="The bot is checking the text and whether the viewer is banned. It may refund it itself.">
                  <Badge tone="info" dot>
                    Checking…
                  </Badge>
                </span>
              ) : (
                <button
                  type="button"
                  disabled={busy && working === item.id}
                  onClick={() => act(item, 'done')}
                  className={buttonClass('secondary', 'sm')}
                >
                  <Check className="h-4 w-4" aria-hidden /> Done
                </button>
              )}
              <button
                type="button"
                disabled={busy && working === item.id}
                onClick={() => act(item, 'refund')}
                className={buttonClass('ghost', 'sm')}
              >
                <Undo2 className="h-4 w-4" aria-hidden /> Refund
              </button>
            </ItemRow>
          ))
        )}
      </Card>

      <Card className="flex flex-col gap-3 p-5">
        <h3 className="text-sm font-semibold text-[var(--color-fg)]">Recent</h3>
        {recent.length === 0 ? (
          <EmptyState compact art="none" title="Nothing redeemed yet." />
        ) : (
          recent.map((item) => {
            const by = resolvedByLabel(item.resolvedBy);
            const why = refundReasonLabel(item.refundReason);
            return (
              <ItemRow key={item.id} item={item} currency={currency}>
                {by && (
                  <span className="text-xs text-[var(--color-fg-subtle)]">
                    {by}
                    {why && `: ${why}`}
                  </span>
                )}
                {item.checking ? (
                  // Skips the queue, but the bot hasn't checked it yet.
                  <Badge tone="info" dot>
                    Checking…
                  </Badge>
                ) : (
                  <Badge tone={item.status === 'REFUNDED' ? 'warning' : 'success'}>
                    {item.status === 'REFUNDED' ? 'Refunded' : 'Done'}
                  </Badge>
                )}
              </ItemRow>
            );
          })
        )}
      </Card>
    </div>
  );
}
