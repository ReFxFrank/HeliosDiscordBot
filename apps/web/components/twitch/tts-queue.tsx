'use client';

import { useEffect, useState, useTransition, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { Check, Pause, Play, Send, SkipForward, X } from 'lucide-react';
import { TWITCH_TTS_MAX_CHARS } from '@refx/shared';
import { sendTtsTest, ttsQueueAction, type TtsQueueAction } from '../../lib/twitch-tts-actions';
import { TTS_QUEUE_REFRESH_MS, ttsSourceLabel, ttsStatusLabel } from '../../lib/twitch-tts';
import { GlassCard } from '../ui/glass-card';
import { buttonClass } from '../ui/button';
import { inputClass } from '../ui/form';
import { EmptyState } from '../ui/empty-state';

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

const actionButtonClass = buttonClass('secondary', 'md');
const iconButtonClass = 'rounded-md p-1.5 text-[var(--color-fg-muted)] disabled:opacity-50';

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
  const name =
    item.userName.toLowerCase() === item.userLogin
      ? item.userName
      : `${item.userName} (${item.userLogin})`;
  return (
    <div className="flex items-start gap-3 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface-sunken)] px-3 py-2">
      {index !== undefined && (
        <span className="w-5 shrink-0 pt-0.5 text-xs text-[var(--color-fg-muted)]">{index}</span>
      )}
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--color-fg-muted)]">
          <span className="font-medium text-[var(--color-fg-secondary)]">{name}</span>
          <span>{ttsSourceLabel(item.source)}</span>
          {item.cost > 0 && (
            <span>
              {item.cost.toLocaleString('en-US')} {currency}
            </span>
          )}
          <span>{seconds(item.durationMs)}</span>
          <span>{item.ago}</span>
        </p>
        <p className="break-words text-sm text-[var(--color-fg)]">{item.text}</p>
      </div>
      {children && <div className="flex shrink-0 items-center gap-1">{children}</div>}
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
      const result = await ttsQueueAction(guildId, action, id);
      setError(result.ok ? null : (result.error ?? 'Something went wrong.'));
      router.refresh();
    });

  const sendTest = () =>
    startTransition(async () => {
      const result = await sendTtsTest(guildId, testText);
      setTestResult(result);
      if (result.ok) setTestText('');
      router.refresh();
    });

  return (
    <div className="flex flex-col gap-4">
      <GlassCard className="flex flex-col gap-3 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-[var(--color-fg)]">Now playing</h3>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => act(paused ? 'resume' : 'pause')}
              className={actionButtonClass}
            >
              {paused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
              {paused ? 'Resume' : 'Pause'}
            </button>
            <button
              type="button"
              disabled={busy || !playing}
              onClick={() => act('skip')}
              className={actionButtonClass}
            >
              <SkipForward className="h-4 w-4" /> Skip
            </button>
          </div>
        </div>
        {!enabled && (
          <p className="rounded-lg border border-[var(--color-warning)]/30 bg-[var(--color-warning)]/10 px-3 py-2 text-sm text-[var(--color-warning)]">
            Text to speech is off. Turn it on below and save.
          </p>
        )}
        {paused && (
          <p className="rounded-lg border border-[var(--color-line)] bg-[var(--color-surface-sunken)] px-3 py-2 text-sm text-[var(--color-fg-secondary)]">
            Paused. The overlay finishes the current message, then waits. New messages still queue
            up.
          </p>
        )}
        {error && <p className="text-sm text-[var(--color-danger)]">{error}</p>}
        {playing ? (
          <ItemRow item={playing} currency={currency} />
        ) : (
          <p className="text-sm text-[var(--color-fg-muted)]">
            Nothing is playing. The OBS overlay reads the next message on its own.
          </p>
        )}

        {pending.length > 0 && (
          <>
            <h3 className="pt-2 text-sm font-semibold text-[var(--color-fg)]">
              Needs approval ({pending.length})
            </h3>
            {pending.map((item) => (
              <ItemRow key={item.id} item={item} currency={currency}>
                <button
                  type="button"
                  aria-label={`Approve ${item.userName}’s message`}
                  title="Approve"
                  disabled={busy}
                  onClick={() => act('approve', item.id)}
                  className={`${iconButtonClass} hover:text-[var(--color-success)]`}
                >
                  <Check className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  aria-label={`Reject ${item.userName}’s message`}
                  title="Reject (refunds it)"
                  disabled={busy}
                  onClick={() => act('reject', item.id)}
                  className={`${iconButtonClass} hover:text-[var(--color-danger)]`}
                >
                  <X className="h-4 w-4" />
                </button>
              </ItemRow>
            ))}
          </>
        )}

        <div className="flex items-center justify-between gap-3 pt-2">
          <h3 className="text-sm font-semibold text-[var(--color-fg)]">Queue ({queued.length})</h3>
          {queued.length + pending.length > 0 && (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                window.confirm(
                  'Skip every waiting message? Points and channel points are refunded.',
                ) && act('clear')
              }
              className="text-xs text-[var(--color-fg-muted)] hover:text-[var(--color-danger)]"
            >
              Clear queue
            </button>
          )}
        </div>
        {queued.length === 0 && <p className="text-sm text-[var(--color-fg-muted)]">The queue is empty.</p>}
        {queued.map((item, index) => (
          <ItemRow key={item.id} item={item} currency={currency} index={index + 1}>
            <button
              type="button"
              aria-label={`Skip ${item.userName}’s message`}
              title="Skip (refunds it)"
              disabled={busy}
              onClick={() => act('skip', item.id)}
              className={`${iconButtonClass} hover:text-[var(--color-danger)]`}
            >
              <X className="h-4 w-4" />
            </button>
          </ItemRow>
        ))}
      </GlassCard>

      <GlassCard className="flex flex-col gap-3 p-5">
        <div>
          <h3 className="text-sm font-semibold text-[var(--color-fg)]">Send a test</h3>
          <p className="text-xs text-[var(--color-fg-muted)]">
            Reads a message on the overlay as the bot, even while offline. It goes through the same
            filters as viewers’ messages.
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
      </GlassCard>

      <GlassCard className="flex flex-col gap-3 p-5">
        <h3 className="text-sm font-semibold text-[var(--color-fg)]">Recent</h3>
        {history.length === 0 && <EmptyState compact title="Nothing read out yet." />}
        {history.map((item) => (
          <ItemRow key={item.id} item={item} currency={currency}>
            <StatusChip status={item.status} />
          </ItemRow>
        ))}
      </GlassCard>
    </div>
  );
}
