'use client';

import { useEffect, useState, useTransition, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { Check, Pause, Play, Send, SkipForward, X } from 'lucide-react';
import { TWITCH_TTS_MAX_CHARS } from '@refx/shared';
import { sendTtsTest, ttsQueueAction, type TtsQueueAction } from '../../lib/twitch-tts-actions';
import { TTS_QUEUE_REFRESH_MS, ttsSourceLabel, ttsStatusLabel } from '../../lib/twitch-tts';
import { Art } from '../pond/art';
import { buttonClass } from '../ui/button';
import { inputClass } from '../ui/form';
import { EmptyState } from '../ui/empty-state';
import { noRepeat, useSwapGuard } from './use-swap-guard';

export interface TtsQueueItem {
  id: string;
  source: string;
  status: string;
  userLogin: string;
  userName: string;
  text: string;
  durationMs: number;
  /** Loyalty points paid (refunded if it never plays). */
  cost: number;
  /** "5m ago", worked out on the server. */
  ago: string;
}

const STATUS_TONE: Record<string, string> = {
  played: 'border-[var(--color-success)]/40 text-[var(--color-success)]',
  rejected: 'border-[var(--color-danger)]/40 text-[var(--color-danger)]',
  failed: 'border-[var(--color-danger)]/40 text-[var(--color-danger)]',
  expired: 'border-[var(--color-warning)]/40 text-[var(--color-warning)]',
  pending: 'border-[var(--color-warning)]/40 text-[var(--color-warning)]',
  playing: 'border-[var(--color-accent-line)] text-[var(--color-accent)]',
  queued: 'border-[var(--color-accent-line)] text-[var(--color-accent)]',
};

/** The small row buttons are a finger wide on a phone. */
const ROW_TAP = 'max-md:h-11 max-md:min-w-11';

function StatusChip({ status }: { status: string }) {
  return (
    <span
      className={`shrink-0 rounded border px-1.5 py-px text-2xs ${STATUS_TONE[status] ?? 'border-[var(--color-line-strong)] text-[var(--color-fg-muted)]'}`}
    >
      {ttsStatusLabel(status)}
    </span>
  );
}

function seconds(ms: number): string {
  return `${Math.max(1, Math.round(ms / 1000))}s`;
}

function who(item: TtsQueueItem): string {
  return item.userName.toLowerCase() === item.userLogin
    ? item.userName
    : `${item.userName} (${item.userLogin})`;
}

/** Where a message came from, what it cost, how long it runs and how old it is. */
function Facts({ item, currency }: { item: TtsQueueItem; currency: string }) {
  return (
    <>
      <span>{ttsSourceLabel(item.source)}</span>
      {item.cost > 0 && (
        <span>
          {item.cost.toLocaleString('en-US')} {currency}
        </span>
      )}
      <span>{seconds(item.durationMs)}</span>
      <span>{item.ago}</span>
    </>
  );
}

function ItemRow({
  item,
  currency,
  index,
  children,
}: {
  item: TtsQueueItem;
  currency: string;
  index?: number;
  children?: ReactNode;
}) {
  return (
    <div className="msg">
      <div className="min-w-0">
        <small>
          {index !== undefined && <span>{index}.</span>}
          <b>{who(item)}</b>
          <Facts item={item} currency={currency} />
        </small>
        <p>{item.text}</p>
      </div>
      {children && <span>{children}</span>}
    </div>
  );
}

/** Now playing, messages waiting for approval, the queue, a test box and recent history. */
export function TtsQueue({
  guildId,
  enabled,
  paused,
  currency,
  playing,
  pending,
  queued,
  history,
}: {
  guildId: string;
  enabled: boolean;
  paused: boolean;
  currency: string;
  playing: TtsQueueItem | null;
  pending: TtsQueueItem[];
  queued: TtsQueueItem[];
  history: TtsQueueItem[];
}) {
  const router = useRouter();
  const [busy, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [testText, setTestText] = useState('');
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  // Keep the lists current while the page is open.
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') router.refresh();
    }, TTS_QUEUE_REFRESH_MS);
    return () => clearInterval(timer);
  }, [router]);

  const act = (action: TtsQueueAction, id?: string) =>
    startTransition(async () => {
      try {
        const result = await ttsQueueAction(guildId, action, id);
        setError(result.ok ? null : (result.error ?? 'Something went wrong.'));
      } catch {
        setError('That didn’t work. Refresh the page and try again.');
      }
      router.refresh();
    });

  const moved = useSwapGuard(pending);
  const nowMoved = useSwapGuard(playing ? [playing] : []);
  const queueMoved = useSwapGuard(queued);
  const review = (action: 'approve' | 'reject', id: string, clicks: number) => {
    if (!moved(clicks)) act(action, id);
  };

  const sendTest = () =>
    startTransition(async () => {
      try {
        const result = await sendTtsTest(guildId, testText);
        setTestResult(result);
        if (result.ok) setTestText('');
      } catch {
        setTestResult({
          ok: false,
          message: 'Couldn’t reach the dashboard. Try again in a moment.',
        });
      }
      router.refresh();
    });

  const next = pending[0];

  return (
    <div className="flex flex-col gap-5" onKeyDown={noRepeat}>
      {!enabled && (
        <p className="note">Text to speech is off. Turn it on with the switch above and save.</p>
      )}
      {paused && (
        <p className="note">
          Paused. The overlay finishes the current message, then waits. New messages still queue up.
        </p>
      )}
      {error && (
        <p className="text-sm text-[var(--color-danger)]" role="alert">
          {error}
        </p>
      )}

      <section className="booth" data-in="rise" aria-label="The booth">
        <span className="shelf" aria-hidden="true" />
        <div className="stand">
          {pending.length > 2 && <span className="pile" aria-hidden="true" />}
          {pending.length > 1 && <span className="pile" aria-hidden="true" />}
          {next ? (
            <article key={next.id} className="paper" data-in="pop" aria-label="Next message">
              <div className="from">
                <b>{who(next)}</b>
                <Facts item={next} currency={currency} />
              </div>
              <p className="script" data-long={next.text.length > 110}>
                {next.text}
              </p>
              <div className="pbs">
                <button
                  type="button"
                  className="pb pb-yes"
                  aria-label={`Approve ${next.userName}’s message`}
                  disabled={busy}
                  onClick={(e) => review('approve', next.id, e.detail)}
                >
                  <Check className="h-5 w-5" aria-hidden /> Approve
                </button>
                <button
                  type="button"
                  className="pb pb-no"
                  aria-label={`Reject ${next.userName}’s message`}
                  title="Reject (refunds it)"
                  disabled={busy}
                  onClick={(e) => review('reject', next.id, e.detail)}
                >
                  <X className="h-5 w-5" aria-hidden /> Reject
                </button>
              </div>
            </article>
          ) : (
            <div className="paper rest">
              <b>Nothing waiting for a yes</b>
              <span>
                {queued.length > 0
                  ? `${queued.length} lined up to be read.`
                  : 'New messages show up here on their own.'}
              </span>
            </div>
          )}
        </div>
        <div className="room">
          <span className="lamp" data-on={Boolean(playing)} role="status">
            {playing ? 'On air' : paused ? 'Paused' : 'Off air'}
          </span>
          <span className="singer" aria-hidden="true">
            <Art n="frog" wear="headphones" />
          </span>
          <div className="cap" aria-label="Now playing">
            {playing ? (
              <>
                <small>
                  <b>{who(playing)}</b>
                  <Facts item={playing} currency={currency} />
                </small>
                <p>{playing.text}</p>
              </>
            ) : (
              <p>Nothing is playing. The OBS overlay reads the next message on its own.</p>
            )}
          </div>
        </div>
      </section>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="n-hint">Rejected and skipped messages are refunded.</span>
        <span className="flex gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => act(paused ? 'resume' : 'pause')}
            className={buttonClass('secondary', 'md')}
          >
            {paused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
            {paused ? 'Resume' : 'Pause'}
          </button>
          <button
            type="button"
            disabled={busy || !playing}
            onClick={(e) => playing && !nowMoved(e.detail) && act('skip', playing.id)}
            className={buttonClass('secondary', 'md')}
          >
            <SkipForward className="h-4 w-4" /> Skip
          </button>
        </span>
      </div>

      <div className="duo">
        <div className="col">
          <section className="n-card">
            {pending.length > 1 && (
              <>
                <div className="n-card-h">
                  <h2 className="n-h3">Needs approval ({pending.length - 1} more)</h2>
                </div>
                {pending.slice(1).map((item) => (
                  <ItemRow key={item.id} item={item} currency={currency}>
                    <button
                      type="button"
                      className={buttonClass('secondary', 'sm', ROW_TAP)}
                      aria-label={`Approve ${item.userName}’s message`}
                      disabled={busy}
                      onClick={(e) => review('approve', item.id, e.detail)}
                    >
                      Approve
                    </button>
                    <button
                      type="button"
                      className={buttonClass('ghost', 'sm', ROW_TAP)}
                      aria-label={`Reject ${item.userName}’s message`}
                      title="Reject (refunds it)"
                      disabled={busy}
                      onClick={(e) => review('reject', item.id, e.detail)}
                    >
                      Reject
                    </button>
                  </ItemRow>
                ))}
              </>
            )}
            <div className="n-card-h">
              <h2 className="n-h3">Queue ({queued.length})</h2>
              {queued.length + pending.length > 0 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    window.confirm(
                      'Skip every waiting message? Points and channel points are refunded.',
                    ) && act('clear')
                  }
                  className={buttonClass('ghost', 'sm', ROW_TAP)}
                >
                  Clear queue
                </button>
              )}
            </div>
            {queued.length === 0 && <p className="none">The queue is empty.</p>}
            {queued.map((item, index) => (
              <ItemRow key={item.id} item={item} currency={currency} index={index + 1}>
                <button
                  type="button"
                  className={buttonClass('ghost', 'sm', ROW_TAP)}
                  aria-label={`Skip ${item.userName}’s message`}
                  title="Skip (refunds it)"
                  disabled={busy}
                  onClick={(e) => !queueMoved(e.detail) && act('skip', item.id)}
                >
                  <X className="h-4 w-4" />
                </button>
              </ItemRow>
            ))}
          </section>

          <section className="n-card flex flex-col gap-3 p-5">
            <div>
              <h2 className="n-h3">Send a test</h2>
              <p className="n-hint">
                Reads a message on the overlay as the bot, even while offline. It goes through the
                same filters as viewers’ messages.
              </p>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                className={inputClass}
                value={testText}
                maxLength={TWITCH_TTS_MAX_CHARS}
                placeholder="Hello chat, this is a test."
                onChange={(e) => {
                  setTestText(e.target.value);
                  setTestResult(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && testText.trim() && !busy) {
                    e.preventDefault();
                    sendTest();
                  }
                }}
              />
              <button
                type="button"
                disabled={busy || !testText.trim()}
                onClick={sendTest}
                className={buttonClass('secondary', 'md', 'sm:shrink-0')}
              >
                <Send className="h-4 w-4" /> Send test
              </button>
            </div>
            {testResult && (
              <p
                className={`text-sm ${testResult.ok ? 'text-[var(--color-success)]' : 'text-[var(--color-danger)]'}`}
              >
                {testResult.message}
              </p>
            )}
          </section>
        </div>

        <section className="n-card self-start">
          <div className="n-card-h">
            <h2 className="n-h3">Recent</h2>
          </div>
          {history.length === 0 && <EmptyState compact title="Nothing read out yet." />}
          {history.map((item) => (
            <ItemRow key={item.id} item={item} currency={currency}>
              <StatusChip status={item.status} />
            </ItemRow>
          ))}
        </section>
      </div>
    </div>
  );
}
