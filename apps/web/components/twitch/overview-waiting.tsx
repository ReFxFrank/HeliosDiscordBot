'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ttsQueueAction } from '../../lib/twitch-tts-actions';
import { rewardQueueAction } from '../../lib/twitch-rewards-actions';
import { REWARDS_QUEUE_ERROR_MS, refundConfirmText } from '../../lib/twitch-rewards';
import { useDashboardPath } from '../dashboard-links';
import { Art } from '../pond/art';
import { pond } from '../pond/pond';
import { Badge } from '../ui/badge';
import { buttonClass } from '../ui/button';
import { useSwapGuard } from './use-swap-guard';

interface WaitingItem {
  id: string;
  who: string;
  meta: string;
  text: string;
}

export interface Waiting {
  voice: WaitingItem[];
  voiceTotal: number;
  rewards: (WaitingItem & { cost: number; checking: boolean })[];
  rewardTotal: number;
  currency: string;
}

/** How long the buttons stay shut after a row left and the next one moved into its place. */
const SETTLE_MS = 600;

/** The oldest few things that wait for a yes or no. The full queues have their own pages. */
export function WaitingCard({ guildId, waiting }: { guildId: string; waiting: Waiting }) {
  const dash = useDashboardPath();
  const router = useRouter();
  const card = useRef<HTMLElement>(null);
  const [picked, setPicked] = useState<'voice' | 'rewards' | null>(null);
  // Answered rows leave at once, ahead of the page's next data.
  const [gone, setGone] = useState<string[]>([]);
  const [said, setSaid] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  // From a press until its row has left and things have settled, so that a
  // double tap can't answer whatever moves into the same spot.
  const [held, setHeld] = useState(false);
  const busy = pending || held;

  // An error is about a row the refresh may since have removed: don't leave it up.
  useEffect(() => {
    if (!error) return;
    const timer = setTimeout(() => setError(null), REWARDS_QUEUE_ERROR_MS);
    return () => clearTimeout(timer);
  }, [error]);

  const voice = waiting.voice.filter((item) => !gone.includes(item.id));
  const rewards = waiting.rewards.filter((item) => !gone.includes(item.id));
  const voiceN = waiting.voiceTotal - (waiting.voice.length - voice.length);
  const rewardN = waiting.rewardTotal - (waiting.rewards.length - rewards.length);
  const tab = picked ?? (voiceN === 0 && rewardN > 0 ? 'rewards' : 'voice');
  const rows = tab === 'voice' ? voice : rewards;
  const total = tab === 'voice' ? voiceN : rewardN;
  // Once something is shown the tab stays put: swapping it by itself would put
  // other buttons under the pointer.
  if (picked === null && (voiceN > 0 || rewardN > 0)) setPicked(tab);
  // The page's next data may move the rows as well.
  const moved = useSwapGuard([...voice, ...rewards]);

  const answer = (
    id: string,
    send: () => Promise<{ ok: boolean; error?: string }>,
    done: string,
    eat: boolean,
  ) => {
    setHeld(true);
    const release = () => setTimeout(() => setHeld(false), SETTLE_MS);
    startTransition(async () => {
      setError(null);
      try {
        const result = await send();
        if (!result.ok) {
          setError(result.error ?? 'Something went wrong.');
          router.refresh();
          release();
          return;
        }
      } catch {
        setError('That didn’t work. Refresh the page and try again.');
        release();
        return;
      }
      const leave = () => {
        setGone((ids) => [...ids, id]);
        setSaid(done);
        router.refresh();
        release();
      };
      const row = card.current?.querySelector(`[data-id="${CSS.escape(id)}"]`) ?? null;
      const frog = card.current?.querySelector('.taker') ?? null;
      if (eat && row) pond.snap(card.current, frog, row, { done: leave });
      else leave();
      // The pressed button leaves with its row: keep the keyboard in the card.
      card.current?.focus();
    });
  };

  return (
    <section
      ref={card}
      tabIndex={-1}
      className="n-card wait"
      data-in="rise"
      aria-label="Waiting for you"
    >
      <div className="n-card-h">
        <h2 className="n-h2">Waiting for you</h2>
        <div className="n-seg" role="group" aria-label="Show">
          {(
            [
              ['voice', 'Voice', voiceN],
              ['rewards', 'Rewards', rewardN],
            ] as const
          ).map(([key, label, n]) => (
            <button
              key={key}
              type="button"
              aria-pressed={tab === key}
              onClick={() => {
                setPicked(key);
                setSaid(null);
                setError(null);
              }}
            >
              {label} <b className="num">{n}</b>
            </button>
          ))}
        </div>
      </div>
      {error && (
        <p role="alert" className="wait-error">
          {error}
        </p>
      )}
      <div className="wait-list">
        {rows.map((item) => (
          <article key={item.id} data-id={item.id} className="wait-one">
            <p className="wait-who">
              <b>{item.who}</b>
              <small>{item.meta}</small>
            </p>
            <p className="wait-say">
              {item.text}
              {'cost' in item && typeof item.cost === 'number' && item.cost > 0 && (
                <small className="num">
                  {item.cost.toLocaleString('en-US')} {waiting.currency}
                </small>
              )}
            </p>
            <div className="wait-do">
              {'checking' in item && item.checking ? (
                <Badge tone="info" dot>
                  Checking…
                </Badge>
              ) : (
                <button
                  type="button"
                  className={buttonClass('primary', 'sm')}
                  disabled={busy}
                  aria-label={`${tab === 'voice' ? 'Approve' : 'Mark done'}: ${item.who}`}
                  onClick={(e) => {
                    if (moved(e.detail)) return;
                    if (tab === 'voice')
                      answer(
                        item.id,
                        () => ttsQueueAction(guildId, 'approve', item.id),
                        `${item.who}’s message is in the queue.`,
                        true,
                      );
                    else
                      answer(
                        item.id,
                        () => rewardQueueAction(guildId, item.id, 'done'),
                        `${item.who}’s reward is done.`,
                        true,
                      );
                  }}
                >
                  {tab === 'voice' ? 'Approve' : 'Done'}
                </button>
              )}
              <button
                type="button"
                className={buttonClass('secondary', 'sm')}
                disabled={busy}
                aria-label={`${tab === 'voice' ? 'Reject' : 'Refund'}: ${item.who}`}
                onClick={(e) => {
                  if (moved(e.detail)) return;
                  if (tab === 'voice') {
                    answer(
                      item.id,
                      () => ttsQueueAction(guildId, 'reject', item.id),
                      `${item.who}’s message was rejected.`,
                      false,
                    );
                    return;
                  }
                  const question = refundConfirmText(
                    { displayName: item.who, cost: 'cost' in item ? Number(item.cost) : 0 },
                    waiting.currency,
                  );
                  if (question && !window.confirm(question)) return;
                  answer(
                    item.id,
                    () => rewardQueueAction(guildId, item.id, 'refund'),
                    `${item.who} was refunded.`,
                    false,
                  );
                }}
              >
                {tab === 'voice' ? 'Reject' : 'Refund'}
              </button>
            </div>
          </article>
        ))}
      </div>
      <div className="wait-frog">
        <div>
          <p role="status" className="n-hint">
            {[
              said,
              total === 0
                ? tab === 'voice'
                  ? 'No messages are waiting for you.'
                  : 'No rewards are waiting for you.'
                : total > rows.length
                  ? `${total - rows.length} more waiting.`
                  : null,
            ]
              .filter(Boolean)
              .join(' ')}
          </p>
          <Link href={dash(guildId, tab === 'voice' ? '/twitch/tts' : '/twitch/rewards')}>
            {tab === 'voice' ? 'Open text to speech' : 'Open rewards'}
          </Link>
        </div>
        <Art n="frog" wear="glasses" className="taker" w={88} />
      </div>
    </section>
  );
}
