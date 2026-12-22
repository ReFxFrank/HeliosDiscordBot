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
import { Art } from '../pond/art';
import { Badge } from '../ui/badge';
import { EmptyState } from '../ui/empty-state';
import { noRepeat, useSwapGuard } from './use-swap-guard';
import './rewards.css';

/** What a redemption cost, in words. */
const priceLabel = (item: RewardQueueItem, currency: string) =>
  item.cost > 0 ? `${item.cost.toLocaleString('en-US')} ${currency}` : 'free';

const sourceLabel = (item: RewardQueueItem) => (item.source === 'WEB' ? 'Web' : 'Chat');

/** One waiting redemption, pegged to the rail with its buttons. */
function Ticket({
  item,
  currency,
  children,
}: {
  item: RewardQueueItem;
  currency: string;
  children: ReactNode;
}) {
  const who = viewerLabel(item.displayName, item.login);
  return (
    <li className="rq-ticket">
      <span className="rq-peg" aria-hidden />
      <p className="rq-title">{item.rewardTitle}</p>
      <p className="rq-who">
        <span className="rq-face" aria-hidden>
          {who.slice(0, 1).toUpperCase()}
        </span>
        {who}
      </p>
      {item.input && <p className="rq-said">{item.input}</p>}
      <p className="rq-meta">
        {item.cost > 0 && <Art n="ribbit" w={18} />}
        <b>{priceLabel(item, currency)}</b>
        <span>{sourceLabel(item)}</span>
        <span>{item.ago}</span>
      </p>
      <div className="rq-do">{children}</div>
    </li>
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

  // The next ticket slides under the same buttons: a second tap mustn't answer it too.
  const moved = useSwapGuard(pending);
  const act = (item: RewardQueueItem, action: RewardQueueAction, clicks: number) => {
    if (moved(clicks)) return;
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
  const waiting = Math.max(pendingTotal, pending.length);
  const onTheRail = pending.reduce((sum, item) => sum + item.cost, 0);

  return (
    <div className="rq" onKeyDown={noRepeat}>
      <section className="rq-scene" aria-label="Waiting">
        {error && (
          <p role="alert" className="rq-error">
            {error}
          </p>
        )}
        {pending.length === 0 ? (
          <div className="rq-none">
            <Art n="frog" mood="sleep" w={96} />
            <p>Nothing waiting.</p>
          </div>
        ) : (
          <ul className="rq-rail">
            {pending.map((item) => (
              <Ticket key={item.id} item={item} currency={currency}>
                {item.checking ? (
                  // The bot checks web text and bans first, and may refund it
                  // itself: Done waits until it has (Refund doesn't).
                  <span
                    className="rq-check"
                    title="The bot is checking the text and whether the viewer is banned. It may refund it itself."
                  >
                    Checking…
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={busy && working === item.id}
                    onClick={(e) => act(item, 'done', e.detail)}
                    className="rq-btn rq-go"
                  >
                    <Check className="h-4 w-4" aria-hidden /> Done
                  </button>
                )}
                <button
                  type="button"
                  disabled={busy && working === item.id}
                  onClick={(e) => act(item, 'refund', e.detail)}
                  className="rq-btn"
                >
                  <Undo2 className="h-4 w-4" aria-hidden /> Refund
                </button>
              </Ticket>
            ))}
          </ul>
        )}
        <div className="rq-counter">
          {pending.length > 0 && pending.length < 4 && (
            <span className="rq-host" aria-hidden>
              <Art n="frog" wear="glasses" mood="happy" w={120} />
            </span>
          )}
          <h3>
            Waiting ({waiting.toLocaleString('en-US')})
            {onTheRail > 0 && waiting === pending.length
              ? `, ${onTheRail.toLocaleString('en-US')} ${currency}`
              : ''}
          </h3>
          {hiddenNote && <p>{hiddenNote}</p>}
        </div>
      </section>

      <section className="n-card" aria-label="Recent">
        <div className="n-card-h">
          <h2 className="n-h2">Recent</h2>
          <span className="n-hint">The latest first</span>
        </div>
        {recent.length === 0 ? (
          <div className="p-5">
            <EmptyState compact art="none" title="Nothing redeemed yet." />
          </div>
        ) : (
          <ul className="n-list">
            {recent.map((item) => {
              const by = resolvedByLabel(item.resolvedBy);
              const why = refundReasonLabel(item.refundReason);
              return (
                <li key={item.id} className="n-row">
                  <div className="min-w-0 flex-1 break-words">
                    <p className="n-row-t">
                      {viewerLabel(item.displayName, item.login)}{' '}
                      <span className="font-normal">{item.rewardTitle}</span>
                      {item.input && (
                        <span className="font-normal text-[var(--color-fg-muted)]">
                          {' '}
                          · {item.input}
                        </span>
                      )}
                    </p>
                    <p className="n-hint">
                      {priceLabel(item, currency)} · {sourceLabel(item)} · {item.ago}
                      {by && ` · ${by}`}
                      {by && why && `: ${why}`}
                    </p>
                  </div>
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
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
