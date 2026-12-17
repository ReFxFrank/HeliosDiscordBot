'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Check, Loader2, Play, Square, X } from 'lucide-react';
import {
  TTS_QUEUE_NEW_MS,
  TTS_QUEUE_POLL_MS,
  ttsQueueAudioPath,
  ttsReviewMessage,
  type TtsQueueItem,
  type TtsReviewOutcome,
} from '../../../../../lib/tts-queue';
import { reviewQueuedTtsAction } from '../../../../../lib/viewer-tts-queue-actions';

type Decision = 'approve' | 'reject';

/** A copy of the record without one key. */
function without(record: Readonly<Record<string, string>>, key: string): Record<string, string> {
  const next = { ...record };
  delete next[key];
  return next;
}

/** "12s long". */
const length = (ms: number) => `${Math.max(1, Math.round(ms / 1000))}s long`;

/**
 * The queue itself, for the broadcaster and mods: every waiting message,
 * oldest first, with Play (the clip the bot already rendered), Approve and
 * Reject, then what's playing and up next. Re-renders the page every few
 * seconds while the tab is visible, so new messages show up by themselves
 * (briefly highlighted). A message someone handled disappears at once; the
 * server is the judge, so a second mod clicking the same one is told it's
 * already handled. `demo` (dev preview): buttons answer locally, no polling,
 * no audio.
 */
export function TtsModQueue({
  guildId,
  approval,
  pending,
  upNext,
  maxAgeMinutes,
  demo = false,
  highlight = [],
}: {
  guildId: string;
  approval: boolean;
  pending: TtsQueueItem[];
  upNext: TtsQueueItem[];
  maxAgeMinutes: number;
  demo?: boolean;
  /** Shown as just arrived from the start (the dev preview has no polling to show it). */
  highlight?: readonly string[];
}) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [handled, setHandled] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  const [status, setStatus] = useState<TtsReviewOutcome | null>(null);
  const [fresh, setFresh] = useState<ReadonlySet<string>>(() => new Set(highlight));
  const [playing, setPlaying] = useState<string | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const known = useRef<Set<string> | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  // Keep the list current while someone is looking at it.
  useEffect(() => {
    if (demo) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') router.refresh();
    }, TTS_QUEUE_POLL_MS);
    return () => clearInterval(timer);
  }, [demo, router]);

  // Highlight messages that arrived since the last render (not the first one).
  const ids = pending.map((item) => item.id).join(' ');
  useEffect(() => {
    const now = ids ? ids.split(' ') : [];
    if (known.current === null) {
      known.current = new Set(now);
      return;
    }
    const seen = known.current;
    const added = now.filter((id) => !seen.has(id));
    for (const id of now) seen.add(id);
    if (added.length === 0) return;
    setFresh((prev) => new Set([...prev, ...added]));
    // Not cleared on the next render (that comes every few seconds), only on unmount.
    timers.current.push(
      setTimeout(() => {
        setFresh((prev) => {
          const next = new Set(prev);
          for (const id of added) next.delete(id);
          return next;
        });
      }, TTS_QUEUE_NEW_MS),
    );
  }, [ids]);

  useEffect(
    () => () => {
      for (const timer of timers.current) clearTimeout(timer);
      audio.current?.pause();
    },
    [],
  );

  const stop = () => {
    audio.current?.pause();
    setPlaying(null);
  };

  const preview = (id: string) => {
    if (playing === id) {
      stop();
      return;
    }
    audio.current?.pause();
    setErrors((prev) => without(prev, id));
    if (demo) {
      // No clip in the preview: just show the playing state for a moment.
      setPlaying(id);
      timers.current.push(setTimeout(() => setPlaying((now) => (now === id ? null : now)), 2_500));
      return;
    }
    const player = new Audio(ttsQueueAudioPath(guildId, id));
    audio.current = player;
    setPlaying(id);
    player.onended = () => setPlaying((now) => (now === id ? null : now));
    player.onerror = () => {
      setPlaying((now) => (now === id ? null : now));
      setErrors((prev) => ({ ...prev, [id]: 'That clip can’t be played any more.' }));
    };
    player.play().catch(() => {
      setPlaying((now) => (now === id ? null : now));
    });
  };

  const decide = (item: TtsQueueItem, decision: Decision) => {
    if (busy.has(item.id) || handled.has(item.id)) return;
    if (playing === item.id) stop();
    setBusy((prev) => new Set(prev).add(item.id));
    setErrors((prev) => without(prev, item.id));
    startTransition(async () => {
      let result: TtsReviewOutcome;
      if (demo) {
        result = { ok: true, message: '' };
      } else {
        try {
          result = await reviewQueuedTtsAction(guildId, item.id, decision);
        } catch {
          result = { ok: false, reason: 'error', message: ttsReviewMessage({ ok: false, reason: 'error' }) };
        }
      }
      // The row knows what a reject hands back and whether time is short, so
      // say exactly that (the server's answer is the neutral wording).
      if (result.ok) {
        result = {
          ...result,
          message: ttsReviewMessage({ ok: true, decision, refund: item.refund, expiresSoon: item.expiresSoon }),
        };
      }
      setBusy((prev) => {
        const next = new Set(prev);
        next.delete(item.id);
        return next;
      });
      // Done, or someone else already did it: either way it isn't waiting.
      if (result.ok || result.reason === 'handled' || result.reason === 'gone') {
        setHandled((prev) => new Set(prev).add(item.id));
        setStatus({ ...result, message: `${item.userName}: ${result.message}` });
      } else {
        setErrors((prev) => ({ ...prev, [item.id]: result.message }));
      }
      if (!demo) router.refresh();
    });
  };

  const waiting = pending.filter((item) => !handled.has(item.id));

  return (
    <>
      {!approval && (
        <p className="tlb-panel trw-queue-note" role="note">
          Approval is off, so new messages play without waiting for a mod. The streamer can switch
          on “Mods approve each message” on the dashboard.
        </p>
      )}

      <section className="tlb-panel trw-history" aria-labelledby="trw-queue-title">
        <h2 id="trw-queue-title" className="trw-section-title">
          Waiting for approval{waiting.length > 0 ? ` (${waiting.length})` : ''}
        </h2>
        <p className="trw-queue-lead">
          Oldest first. Approved messages play in order; rejected ones get their points back (Bits
          can’t be refunded). Anything that hasn’t played within {maxAgeMinutes} minute
          {maxAgeMinutes === 1 ? '' : 's'} of being sent expires and is refunded the same way,
          approved or not.
        </p>
        <p className="trw-result trw-queue-status" data-ok={status ? String(status.ok) : undefined} role="status">
          {status?.message ?? ''}
        </p>
        {waiting.length === 0 ? (
          <p className="trw-empty">Nothing waiting right now. New messages show up here by themselves.</p>
        ) : (
          <ol className="trw-history-list">
            {waiting.map((item) => {
              const working = busy.has(item.id);
              const error = errors[item.id];
              return (
                <li
                  key={item.id}
                  className="trw-history-row trw-queue-row"
                  data-new={fresh.has(item.id) || undefined}
                >
                  <div className="trw-history-head">
                    <span className="trw-queue-who">
                      <strong>{item.userName}</strong>
                      {item.userLogin && item.userLogin !== item.userName.toLowerCase() && (
                        <span className="trw-queue-login">@{item.userLogin}</span>
                      )}
                    </span>
                    {item.expires && (
                      <span className="trw-pill" data-tone="warning">
                        {item.expires}
                      </span>
                    )}
                  </div>
                  {/* Plain text, exactly as it will be read (React escapes it). */}
                  <p className="trw-queue-text">{item.text}</p>
                  <p className="trw-history-meta">
                    <span>{item.sourceLabel}</span>
                    <span>{item.voiceLabel}</span>
                    <span>{length(item.durationMs)}</span>
                    <span>{item.ago}</span>
                  </p>
                  <div className="trw-queue-actions">
                    <button
                      type="button"
                      className="trw-link-button"
                      onClick={() => preview(item.id)}
                      disabled={working}
                      aria-pressed={playing === item.id}
                      aria-label={`${playing === item.id ? 'Stop' : 'Play'} ${item.userName}’s message`}
                    >
                      {playing === item.id ? (
                        <Square aria-hidden className="trw-icon" />
                      ) : (
                        <Play aria-hidden className="trw-icon" />
                      )}
                      {playing === item.id ? 'Stop' : 'Listen'}
                    </button>
                    <span className="trw-queue-decide">
                      <button
                        type="button"
                        className="trw-btn trw-btn-ghost"
                        onClick={() => decide(item, 'reject')}
                        disabled={working}
                        aria-label={`Reject ${item.userName}’s message`}
                      >
                        <X aria-hidden className="trw-icon" />
                        Reject
                      </button>
                      <button
                        type="button"
                        className="trw-btn trw-btn-primary"
                        onClick={() => decide(item, 'approve')}
                        disabled={working}
                        aria-label={`Approve ${item.userName}’s message`}
                      >
                        {working ? (
                          <Loader2 aria-hidden className="trw-icon animate-spin" />
                        ) : (
                          <Check aria-hidden className="trw-icon" />
                        )}
                        Approve
                      </button>
                    </span>
                  </div>
                  {error && (
                    <p className="trw-result" data-ok="false" role="alert">
                      {error}
                    </p>
                  )}
                </li>
              );
            })}
          </ol>
        )}
      </section>

      <section className="tlb-panel trw-history" aria-labelledby="trw-queue-next-title">
        <h2 id="trw-queue-next-title" className="trw-section-title">
          Playing and up next
        </h2>
        {upNext.length === 0 ? (
          <p className="trw-empty">Nothing approved is waiting to play.</p>
        ) : (
          <ol className="trw-history-list">
            {upNext.map((item) => (
              <li key={item.id} className="trw-history-row">
                <div className="trw-history-head">
                  <span className="trw-queue-who">
                    <strong>{item.userName}</strong>
                  </span>
                  <span className="trw-pill" data-tone={item.status === 'playing' ? 'accent' : undefined}>
                    {item.status === 'playing' ? 'Playing' : 'Up next'}
                  </span>
                </div>
                <p className="trw-history-input">{item.text}</p>
                <p className="trw-history-meta">
                  <span>{item.sourceLabel}</span>
                  <span>{item.voiceLabel}</span>
                  <span>{item.ago}</span>
                  {/* Approving doesn't stop the clock: it still expires if it hasn't played in time. */}
                  {item.expires && <span>{item.expires}</span>}
                </p>
              </li>
            ))}
          </ol>
        )}
      </section>
    </>
  );
}
