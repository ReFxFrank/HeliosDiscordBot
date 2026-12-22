'use client';

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useTransition,
  type CSSProperties,
  type KeyboardEvent,
} from 'react';
import { flushSync } from 'react-dom';
import { useRouter } from 'next/navigation';
import { ArrowDownWideNarrow, Check, Loader2, Play, Timer, Undo2, X } from 'lucide-react';
import {
  TTS_QUEUE_NEW_MS,
  TTS_QUEUE_POLL_MS,
  ttsQueueAudioPath,
  ttsReviewMessage,
  type TtsQueueItem,
  type TtsReviewOutcome,
} from '../../../lib/tts-queue';
import { reviewQueuedTtsAction } from '../../../lib/viewer-tts-queue-actions';
import { Art } from '../art';
import { pond } from '../pond';
import { lily, secondsLeft } from './pad';
import { PadOutline, River, Snapper } from './river';

type Decision = 'approve' | 'reject';

/** How long clicks are ignored after another message slid under the pointer. */
const SWAP_GUARD_MS = 600;
/** Waiting messages listed beside the card before "Show more". */
const LISTED = 3;
/** A playing message longer than this is cut off on the little screen, so it is written out below. */
const SCREEN_FITS = 70;

/** A copy of the record without one key. */
function without<T>(record: Readonly<Record<string, T>>, key: string): Record<string, T> {
  const next = { ...record };
  delete next[key];
  return next;
}

/** "12s long". */
const length = (ms: number) => `${Math.max(1, Math.round(ms / 1000))}s long`;

/** A person's initial on a disc whose colour follows their name. */
const TINTS = ['#f3c969', '#f9e3dc', '#cfe3bf', '#cbe0b8', '#eab4a6'];
function Face({ name }: { name: string }) {
  const tint = TINTS[[...name].reduce((sum, c) => sum + c.charCodeAt(0), 0) % TINTS.length];
  return (
    <span className="face" style={{ '--s': '50px', '--f': tint } as CSSProperties} aria-hidden>
      {[...name][0]?.toUpperCase()}
    </span>
  );
}

function Who({ item }: { item: TtsQueueItem }) {
  return (
    <div className="who">
      <Face name={item.userName} />
      <div className="x-grow">
        <h3>
          {item.userName}
          {item.userLogin && item.userLogin !== item.userName.toLowerCase() && (
            <span className="login"> @{item.userLogin}</span>
          )}
        </h3>
        <p className="d-note">
          {item.sourceLabel}, {item.voiceLabel}
        </p>
      </div>
    </div>
  );
}

/** Plain text, exactly as it will be read (React escapes it). */
function Said({ text }: { text: string }) {
  return (
    <p className="read" data-long={text.length > 110 || undefined}>
      {text}
    </p>
  );
}

const Wave = ({ bars }: { bars: readonly number[] }) => (
  <span className="wave" data-on="true" aria-hidden>
    {bars.map((h, i) => (
      <i key={i} style={{ '--h': h, '--n': (i * 3) % 5 } as CSSProperties} />
    ))}
  </span>
);

/**
 * The queue, for the broadcaster and mods: the oldest waiting message on the
 * big card with Listen (the clip the bot already rendered), Reject and Approve,
 * the rest upstream (picking one brings it to the card), then what's playing
 * and up next. Re-renders the page every few seconds while the tab is visible,
 * so new messages show up by themselves. The server is the judge: nothing
 * leaves until it has answered, and a second mod deciding the same one is told
 * it's already handled. `demo` (dev preview): answers locally, no polling, no
 * audio.
 */
export function ModQueue({
  guildId,
  approval,
  pending,
  upNext,
  maxAgeMinutes,
  currency,
  demo,
  highlight = [],
}: {
  guildId: string;
  approval: boolean;
  pending: TtsQueueItem[];
  upNext: TtsQueueItem[];
  maxAgeMinutes: number;
  currency: string;
  /** What the preview's buttons answer. */
  demo?: 'ok' | 'handled' | 'error';
  /** Shown as just arrived from the start (the dev preview has no polling to show it). */
  highlight?: readonly string[];
}) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [handled, setHandled] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState<Readonly<Record<string, Decision>>>({});
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  const [status, setStatus] = useState<{ n: number; ok: boolean; message: string } | null>(null);
  const [fresh, setFresh] = useState<ReadonlySet<string>>(() => new Set(highlight));
  const [playing, setPlaying] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  /** Decided messages still on their way off the screen. */
  const [ghosts, setGhosts] = useState<readonly { item: TtsQueueItem; height: number }[]>([]);
  const river = useRef<HTMLElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const acts = useRef<HTMLDivElement>(null);
  const listen = useRef<HTMLButtonElement>(null);
  const emptied = useRef<HTMLHeadingElement>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const known = useRef<Set<string> | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const sending = useRef(new Set<string>());
  const pick = useRef<string | null>(null);
  const shown = useRef<{ id: string | null; name: string } | null>(null);
  const holdUntil = useRef(0);

  const waiting = pending.filter((item) => !handled.has(item.id));
  const front = waiting.find((item) => item.id === picked) ?? waiting[0];
  const rest = waiting.filter((item) => item !== front);
  const listed = all
    ? rest
    : rest.filter((item, i) => i < LISTED || busy[item.id] || errors[item.id]);
  const onAir = upNext.find((item) => item.status === 'playing');
  const queued = upNext.filter((item) => item !== onAir);

  const say = (ok: boolean, message: string) =>
    setStatus((was) => ({ n: (was?.n ?? 0) + 1, ok, message }));

  const stop = () => {
    audio.current?.pause();
    setPlaying(null);
  };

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

  // Another message is on the card. If nobody here moved it (another mod took it,
  // or it ran out of time), say so and don't let a click already on its way decide
  // the new one. Before paint, so no click can land in between.
  const frontId = front?.id ?? null;
  useLayoutEffect(() => {
    const was = shown.current;
    shown.current = { id: frontId, name: front?.userName ?? '' };
    if (!was || was.id === frontId) return;
    // A picked message that left isn't picked any more.
    if (pick.current && !pending.some((item) => item.id === pick.current)) pick.current = null;
    if (playing && playing !== frontId) stop();
    const gone = was.id !== null && !pending.some((item) => item.id === was.id);
    if (was.id && gone && !sending.current.has(was.id) && !handled.has(was.id)) {
      holdUntil.current = Date.now() + SWAP_GUARD_MS;
      say(false, `${was.name}’s message isn’t waiting any more.`);
    }
    const gsap = pond.gsap;
    if (!gsap || pond.still() || !card.current || frontId === null) return;
    gsap.killTweensOf(card.current);
    gsap.fromTo(
      card.current,
      { x: -90, y: 26, scale: 0.86, rotation: -4, opacity: 0 },
      {
        x: 0,
        y: 0,
        scale: 1,
        rotation: 0,
        opacity: 1,
        duration: 0.4,
        ease: 'back.out(1.2)',
        clearProps: 'transform,opacity',
      },
    );
    // Only a change of front matters here; the rest is read as it is then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frontId]);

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

  /** The decided card leaves: up the frog's tongue, or down into the river. */
  const sendOff = (id: string, decision: Decision) => {
    const root = river.current;
    const ghost = root?.querySelector<HTMLElement>(`[data-ghost="${CSS.escape(id)}"]`) ?? null;
    const gone = () => setGhosts((prev) => prev.filter((g) => g.item.id !== id));
    const gsap = pond.gsap;
    if (!root || !ghost || !gsap) return gone();
    if (decision === 'approve') {
      pond.snap(root, root.querySelector('.snap-frog'), ghost, { eat: true, done: gone });
      return;
    }
    const box = root.getBoundingClientRect();
    const at = ghost.getBoundingClientRect();
    gsap
      .timeline({ onComplete: gone })
      .to(ghost, { rotation: 6, y: 34, duration: 0.13, ease: 'power2.in' })
      .call(() =>
        pond.splash(root, at.left - box.left + at.width / 2, at.bottom - box.top, { size: 560 }),
      )
      .to(ghost, {
        y: 200,
        scale: 0.6,
        rotation: 14,
        opacity: 0,
        duration: 0.32,
        ease: 'power2.in',
      });
  };

  /** The server has answered and the message is no longer waiting. */
  const settle = (item: TtsQueueItem, decision: Decision, result: TtsReviewOutcome) => {
    // Nothing to move if the mod has gone on to another message meanwhile.
    const onCard = pick.current === null || pick.current === item.id;
    const move = result.ok && onCard && !pond.still();
    // The next message slides in under the same buttons: a second, impatient press isn't meant for it.
    if (onCard) holdUntil.current = Date.now() + SWAP_GUARD_MS;
    const height = card.current?.offsetHeight ?? 0;
    const hadFocus = acts.current?.contains(document.activeElement) ?? false;
    if (pick.current === item.id) pick.current = null;
    pond.resort(river.current, '.up', () =>
      flushSync(() => {
        setBusy((prev) => without(prev, item.id));
        setHandled((prev) => new Set(prev).add(item.id));
        setPicked((prev) => (prev === item.id ? null : prev));
        say(result.ok, `${item.userName}: ${result.message}`);
        if (move) setGhosts((prev) => [...prev, { item, height }]);
      }),
    );
    // The buttons went with the last message: don't leave the keyboard nowhere.
    if (hadFocus && !acts.current) emptied.current?.focus({ preventScroll: true });
    if (move) sendOff(item.id, decision);
  };

  const decide = (item: TtsQueueItem, decision: Decision) => {
    if (sending.current.has(item.id) || Date.now() < holdUntil.current) return;
    sending.current.add(item.id);
    if (playing === item.id) stop();
    setBusy((prev) => ({ ...prev, [item.id]: decision }));
    setErrors((prev) => without(prev, item.id));
    startTransition(async () => {
      let result: TtsReviewOutcome;
      if (demo) {
        await new Promise((done) => setTimeout(done, 600));
        result =
          demo === 'ok'
            ? { ok: true, message: '' }
            : { ok: false, reason: demo, message: ttsReviewMessage({ ok: false, reason: demo }) };
      } else {
        try {
          result = await reviewQueuedTtsAction(guildId, item.id, decision);
        } catch {
          result = {
            ok: false,
            reason: 'error',
            message: ttsReviewMessage({ ok: false, reason: 'error' }),
          };
        }
      }
      // The row knows what a reject hands back and whether time is short, so
      // say exactly that (the server's answer is the neutral wording).
      if (result.ok) {
        result = {
          ...result,
          message: ttsReviewMessage({
            ok: true,
            decision,
            refund: item.refund,
            expiresSoon: item.expiresSoon,
          }),
        };
      }
      // Done, or someone else already did it: either way it isn't waiting.
      if (result.ok || result.reason === 'handled' || result.reason === 'gone') {
        settle(item, decision, result);
      } else {
        const message = result.message;
        setBusy((prev) => without(prev, item.id));
        setErrors((prev) => ({ ...prev, [item.id]: message }));
      }
      sending.current.delete(item.id);
      if (!demo) router.refresh();
    });
  };

  /** Bring one from upstream onto the card. */
  const lead = (id: string) => {
    pick.current = id;
    pond.resort(river.current, '.up', () => flushSync(() => setPicked(id)));
    listen.current?.focus();
  };

  // A held key or a double click must not decide the next message unread.
  const noRepeat = (e: KeyboardEvent) => {
    if (e.repeat && (e.key === 'Enter' || e.key === ' ')) e.preventDefault();
  };

  const left = front ? secondsLeft(front.expires) : null;
  const pad = lily(left === null ? 1 : left / (maxAgeMinutes * 60), 300, 284);
  const working = front ? busy[front.id] : undefined;

  return (
    <>
      <River ref={river}>
        <div className="big">
          <h2 className="sr">
            Waiting for approval{waiting.length > 0 ? ` (${waiting.length})` : ''}
          </h2>
          {!approval && front && (
            <p className="off-note" role="note">
              Approval is off, so new messages play without waiting for a mod. The streamer can
              switch on “Mods approve each message” on the dashboard.
            </p>
          )}
          <svg className="pad" viewBox="0 0 600 600" aria-hidden>
            <PadOutline />
            {front && (
              <g className="big-pad">
                <path
                  d={pad.pad}
                  transform="translate(0 11)"
                  fill="#4a2c24"
                  stroke="#4a2c24"
                  strokeWidth="6"
                  strokeLinejoin="round"
                />
                <path
                  d={pad.pad}
                  fill={front.expiresSoon ? '#e9a595' : '#8dbb73'}
                  stroke="#4a2c24"
                  strokeWidth="6"
                  strokeLinejoin="round"
                />
                <path
                  d={pad.veins}
                  fill="none"
                  stroke="#4a2c24"
                  strokeOpacity="0.24"
                  strokeWidth="7"
                  strokeLinecap="round"
                />
              </g>
            )}
          </svg>
          {front && (
            <p className="left num" data-soon={front.expiresSoon || undefined}>
              <small>1 of {waiting.length} waiting</small>
              <span>{front.expires}</span>
            </p>
          )}
          <div className="lane">
            <div className="d-card front" ref={card}>
              {front ? (
                <>
                  <Who item={front} />
                  <Said text={front.text} />
                  <p className="d-note sub">
                    <span>
                      {length(front.durationMs)}, sent {front.ago}
                    </span>
                    {fresh.has(front.id) && <span className="new">Just arrived</span>}
                  </p>
                  {errors[front.id] && (
                    <p className="oops" role="alert">
                      {errors[front.id]}
                    </p>
                  )}
                </>
              ) : approval ? (
                <div className="none">
                  <Art n="lotus" w={92} />
                  <h3 ref={emptied} tabIndex={-1}>
                    Nothing waiting right now
                  </h3>
                  <p>New messages show up here by themselves.</p>
                </div>
              ) : (
                <div className="none">
                  <span className="off-frog" aria-hidden>
                    <Art n="frog" mood="sleep" wear="nightcap" />
                    <Art n="zzz" w={40} />
                  </span>
                  <h3 ref={emptied} tabIndex={-1}>
                    Approval is off
                  </h3>
                  <p role="note">
                    New messages play without waiting for a mod. The streamer can switch on “Mods
                    approve each message” on the dashboard.
                  </p>
                </div>
              )}
            </div>
            {ghosts.map(({ item, height }) => (
              <div
                key={item.id}
                className="d-card ghost"
                data-ghost={item.id}
                style={{ height }}
                aria-hidden
              >
                <Who item={item} />
                <Said text={item.text} />
              </div>
            ))}
          </div>
          {front && (
            <div className="acts" ref={acts} onKeyDown={noRepeat}>
              <button
                type="button"
                className="d-btn d-btn-paper hear"
                ref={listen}
                onClick={() => !working && preview(front.id)}
                aria-disabled={working ? true : undefined}
                aria-pressed={playing === front.id}
                aria-label={`${playing === front.id ? 'Stop' : 'Listen to'} ${front.userName}’s message`}
              >
                {playing === front.id ? (
                  <>
                    <Wave bars={[0.5, 1, 0.7]} />
                    Stop
                  </>
                ) : (
                  <>
                    <Play aria-hidden className="i" size={20} />
                    Listen
                  </>
                )}
              </button>
              <button
                type="button"
                className="d-btn d-btn-paper no"
                onClick={(e) => e.detail < 2 && decide(front, 'reject')}
                aria-disabled={working ? true : undefined}
                aria-label={`Reject ${front.userName}’s message`}
              >
                {working === 'reject' ? (
                  <Loader2 aria-hidden className="i animate-spin" size={22} />
                ) : (
                  <X aria-hidden className="i" size={22} strokeWidth={2.6} />
                )}
                Reject
              </button>
              <button
                type="button"
                className="d-btn yes"
                onClick={(e) => e.detail < 2 && decide(front, 'approve')}
                aria-disabled={working ? true : undefined}
                aria-label={`Approve ${front.userName}’s message`}
              >
                {working === 'approve' ? (
                  <Loader2 aria-hidden className="i animate-spin" size={24} />
                ) : (
                  <Check aria-hidden className="i" size={26} strokeWidth={2.8} />
                )}
                Approve
              </button>
            </div>
          )}
          <div className="word" role="status">
            {status && (
              <span key={status.n} data-ok={status.ok} data-in="pop">
                {status.message}
              </span>
            )}
          </div>
        </div>

        {rest.length > 0 && (
          <div className="upstream">
            <ol className="ups" aria-label="Also waiting">
              {listed.map((item) => {
                const share = (secondsLeft(item.expires) ?? Infinity) / (maxAgeMinutes * 60);
                const small = lily(share, 24, 21);
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      className="up"
                      data-flip-id={item.id}
                      onClick={() => lead(item.id)}
                    >
                      <svg viewBox="0 0 48 48" aria-hidden>
                        <path
                          d={small.pad}
                          transform="translate(0 2)"
                          fill="#4a2c24"
                          stroke="#4a2c24"
                          strokeWidth="2.6"
                          strokeLinejoin="round"
                        />
                        <path
                          d={small.pad}
                          fill={item.expiresSoon ? '#e9a595' : '#8dbb73'}
                          stroke="#4a2c24"
                          strokeWidth="2.6"
                          strokeLinejoin="round"
                        />
                        <path
                          d={small.veins}
                          fill="none"
                          stroke="#4a2c24"
                          strokeOpacity="0.24"
                          strokeWidth="1.6"
                          strokeLinecap="round"
                        />
                      </svg>
                      <span className="up-say">
                        <span className="sr">Answer now: </span>
                        <b className="cut">{item.userName}</b>
                        <span className="bit">{item.text}</span>
                        {fresh.has(item.id) && <span className="new">Just arrived</span>}
                        <span className="num time">
                          {errors[item.id] ??
                            (busy[item.id] ? 'Sending your answer…' : item.expires)}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
            {rest.length > LISTED && (
              <button
                type="button"
                className="d-btn d-btn-paper d-btn-sm more"
                aria-expanded={all}
                onClick={() => setAll((was) => !was)}
              >
                {all ? 'Show fewer' : `Show ${rest.length - listed.length} more`}
              </button>
            )}
          </div>
        )}

        <aside className="air" aria-label="Playing and up next">
          <Snapper />
          <div className="set">
            <div className="set-pic">
              <Art n="forest" />
              <span className="set-host" aria-hidden>
                <Art n="frog" wear="headphones" />
              </span>
              {onAir && (
                <p className="set-say">
                  <b>{onAir.userName}</b>
                  <span>{onAir.text}</span>
                </p>
              )}
            </div>
            <div className="set-bar">
              <span>{onAir ? 'Playing on stream now' : 'Nothing is playing'}</span>
              {onAir && <Wave bars={[0.5, 0.9, 0.65, 1, 0.55, 0.8]} />}
            </div>
            {onAir && (
              <div className="set-more">
                {onAir.text.length > SCREEN_FITS && <p aria-hidden>{onAir.text}</p>}
                <p className="meta">
                  {onAir.sourceLabel}, {onAir.voiceLabel}, sent {onAir.ago}
                </p>
              </div>
            )}
          </div>
          <div className="next">
            <h2>Up next</h2>
            <ol>
              {queued.map((item) => (
                <li key={item.id}>
                  <b>{item.userName}</b>: {item.text}
                  <span className="num meta">
                    {item.status === 'playing' ? 'Playing, ' : ''}
                    {item.sourceLabel}, {item.voiceLabel}, sent {item.ago}
                    {/* Approving doesn't stop the clock: it still expires if it hasn't played in time. */}
                    {item.expires ? `, ${item.expires}` : ''}
                  </span>
                </li>
              ))}
              {queued.length === 0 && <li>Nothing approved is waiting to play.</li>}
            </ol>
          </div>
        </aside>
      </River>

      <section className="d-sec rules">
        <div className="d-wrap">
          <div className="d-card know" data-in="rise">
            <h2>How the river runs</h2>
            <ul>
              <li>
                <ArrowDownWideNarrow aria-hidden className="i" size={22} />
                <span>
                  Oldest first, and approved messages play in order. Pick one upstream to answer it
                  sooner.
                </span>
              </li>
              <li>
                <Undo2 aria-hidden className="i" size={22} />
                <span>
                  Rejected messages get their {currency} or channel points back. Bits can’t be
                  refunded.
                </span>
              </li>
              <li>
                <Timer aria-hidden className="i" size={22} />
                <span>
                  Anything that hasn’t played within {maxAgeMinutes} minute
                  {maxAgeMinutes === 1 ? '' : 's'} of being sent expires and is refunded the same
                  way, approved or not.
                </span>
              </li>
            </ul>
          </div>
        </div>
      </section>
    </>
  );
}
