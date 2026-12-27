'use client';

import {
  useEffect,
  useId,
  useRef,
  useState,
  useTransition,
  type CSSProperties,
  type FormEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { useRouter } from 'next/navigation';
import { flushSync } from 'react-dom';
import { Send } from 'lucide-react';
import { ttsTextLength } from '@refx/shared';
import { countdownSeconds, formatSeconds } from '../../../lib/viewer-rewards';
import type { ViewerTtsOutcome } from '../../../lib/viewer-tts-actions';
import type { TtsSendState, TtsVoiceOption } from '../../../lib/viewer-tts';
import { Art } from '../art';
import { pond } from '../pond';
import { useHello } from './hello';
import { VoiceFrog, voiceSmall, voiceTone } from './voices';

/**
 * Where a message is written and sent: the speech bubble is the form (with a
 * live counter, counted the way the server counts), and the frogs on their
 * pads are the voices the streamer allows; the one you pick says hello and
 * hops to the mic.
 * Whether Send is offered was worked out on the server for this viewer; each
 * send carries its own idempotency key, so a double click or a retry after the
 * connection dropped can't pay twice. Signed out, Send is the sign-in link.
 *
 * The moves only follow what already happened: the voice is picked at once,
 * and the bubble becomes a paper boat after the server has said yes.
 */

export type SendTts = (
  guildId: string,
  text: string,
  voice: string,
  idempotencyKey: string,
) => Promise<ViewerTtsOutcome>;

type Timeline = ReturnType<NonNullable<typeof pond.gsap>['timeline']>;

/** A fresh key for one send (crypto.randomUUID needs https, which the site always is). */
function newKey(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

const points = (n: number) => n.toLocaleString('en-US');

/** Round the ring of the counter. */
const RING = 94.25;

/** Long messages are written smaller, so they stay in view. */
const textSize = (chars: number) => (chars > 300 ? 20 : chars > 150 ? 23 : chars > 90 ? 28 : 36);

/** "Brian (UK, male)" is the name, and what kind of voice it is. */
function voiceWords(label: string): { name: string; kind: string } {
  const [, name = label, kind = ''] = /^(.*?) \((.*)\)$/.exec(label) ?? [];
  return { name, kind };
}

/** Seconds left until `until`, counted on this device from the server's clock at render. */
function useCountdown(until: number | null, serverNow: number): number {
  const [left, setLeft] = useState(() => countdownSeconds(until, serverNow, 0, 0));
  useEffect(() => {
    if (!until) return;
    const shownAt = Date.now();
    const tick = () => setLeft(countdownSeconds(until, serverNow, shownAt, Date.now()));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [until, serverNow]);
  return left;
}

export function Booth({
  guildId,
  state,
  voices,
  price,
  basePrice,
  currency,
  earns,
  viewer,
  maxChars,
  announceName,
  asleep,
  modsCheck,
  signInHref,
  serverNow,
  send,
  children,
}: {
  guildId: string;
  state: TtsSendState;
  /** The voices a viewer may pick, the stream's own first. */
  voices: TtsVoiceOption[];
  /** What this viewer pays (the base price signed out). */
  price: number;
  /** What !tts costs before role pricing. */
  basePrice: number;
  currency: string;
  /** Watching the stream earns the currency. */
  earns: boolean;
  /** Null when nobody is signed in. */
  viewer: { name: string; balance: number } | null;
  maxChars: number;
  /** The sender's name is said before the message. */
  announceName: boolean;
  /** It only works while live, and the stream is offline: the frog on the mic naps. */
  asleep: boolean;
  /** A mod approves every message. */
  modsCheck: boolean;
  signInHref: string;
  serverNow: number;
  send: SendTts;
  /** The top of the page, laid out above the bubble. */
  children: ReactNode;
}) {
  const router = useRouter();
  const root = useRef<HTMLDivElement>(null);
  const id = useId();
  const [text, setText] = useState('');
  /** What the bubble still shows while it folds up, when the text itself is gone. */
  const [folding, setFolding] = useState<string | null>(null);
  const [picked, setPicked] = useState(voices[0]?.id ?? '');
  const [key, setKey] = useState(newKey);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  const left = useCountdown(state.kind === 'cooldown' ? state.until : null, serverNow);
  const cooledDown = state.kind === 'cooldown' && left <= 0;
  // The cooldown ran out: ask the server what Send says now.
  useEffect(() => {
    if (cooledDown) router.refresh();
  }, [cooledDown, router]);

  const allowed = (voice: string) => voices.some((option) => option.id === voice);
  const voice = allowed(picked) ? picked : (voices[0]?.id ?? '');
  const { onMic, hopOver, poke, sail } = useMoves(root, voice, allowed);
  const { saying, hello } = useHello();

  const chars = ttsTextLength(text);
  const tooLong = chars > maxChars;
  const empty = chars === 0;
  const canSend = state.kind === 'send';
  const shown = folding ?? text;
  const shownChars = folding === null ? chars : ttsTextLength(folding);
  const off = pending || !canSend || tooLong || empty;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (off) return;
    start(async () => {
      try {
        const res = await send(guildId, text, voice, key);
        setResult({ ok: res.ok, text: res.message });
        // The server answered, so this key is spent (or was never saved): a new one next time.
        setKey(newKey());
        if (res.ok) {
          setFolding(text);
          setText('');
          sail(() => setFolding(null));
          router.refresh();
        }
      } catch {
        // No answer: keep the key, so trying again can't charge twice.
        setResult({
          ok: false,
          text: 'Couldn’t reach the site. Check your connection and try again.',
        });
      }
    });
  };

  const free = basePrice > 0 ? 'Free for you.' : 'It’s free.';
  let status: string;
  switch (state.kind) {
    case 'signin':
      status = `Sign in with Twitch to send one${price > 0 ? ` for ${points(price)} ${currency}` : ''}.`;
      if (asleep) status += ' It only works while the stream is live, and it’s offline right now.';
      break;
    case 'ignored':
      status = 'This account can’t send messages here.';
      break;
    case 'offline':
      status = 'It only works while the stream is live. Come back when it is.';
      break;
    case 'waiting':
      status =
        'Your last message is still waiting to be read. You can send another once it has played.';
      break;
    case 'queue_full':
      status = 'The queue is full right now. Try again in a little while.';
      break;
    case 'cooldown':
      status = `You can send another in ${formatSeconds(left)}.`;
      break;
    case 'short':
      status = `Not enough yet. You need ${points(state.need)} more ${currency}${earns ? ', and you earn them just by watching' : ''}.`;
      break;
    default:
      status =
        price > 0 && viewer
          ? `${price < basePrice ? 'That’s your VIP price. ' : ''}You’ll have ${points(viewer.balance - price)} ${currency} left. If it isn’t read, you get your ${currency} back.`
          : free;
  }

  const says = !announceName ? 'Your message:' : viewer ? `${viewer.name} says:` : 'You say:';
  const ring = tooLong ? 'var(--live)' : chars > maxChars * 0.85 ? '#d9a63f' : 'var(--sage-dark)';

  return (
    <div
      className="d-wrap sp-in"
      ref={root}
      style={{ '--cols': Math.min(4, voices.length) } as CSSProperties}
    >
      {children}

      <form className="sp-bub" onSubmit={submit}>
        <div className="sp-fold" data-in="pop" style={{ '--d': '0.25s' } as CSSProperties}>
          <div className="sp-paper">
            <label className="sp-who" htmlFor={`${id}-text`}>
              {announceName && <span className="sr">Your message. </span>}
              {says}
            </label>
            <textarea
              id={`${id}-text`}
              className="sp-area"
              style={{ '--fs': `${textSize([...shown].length)}px` } as CSSProperties}
              rows={3}
              value={shown}
              onChange={(event) => {
                setFolding(null);
                setText(event.target.value);
              }}
              placeholder="Say hi to the pond…"
              aria-invalid={tooLong || undefined}
              aria-describedby={`${id}-count ${id}-status`}
              autoComplete="off"
              spellCheck
              // Not disabled: that would drop the keyboard's place on the page.
              readOnly={pending}
            />
            <div className="sp-foot">
              <span className="sp-count" id={`${id}-count`} data-over={tooLong || undefined}>
                <svg viewBox="0 0 40 40" aria-hidden="true">
                  <circle cx="20" cy="20" r="15" fill="none" stroke="#ecdfc8" strokeWidth="7" />
                  <circle
                    className="sp-ring"
                    cx="20"
                    cy="20"
                    r="15"
                    fill="none"
                    stroke={ring}
                    strokeWidth="7"
                    strokeLinecap="round"
                    strokeDasharray={RING}
                    strokeDashoffset={RING * (1 - Math.min(1, shownChars / maxChars))}
                    opacity={shownChars === 0 ? 0 : 1}
                  />
                </svg>
                {shownChars}/{maxChars}
                {tooLong && ' · too long'}
              </span>
              {state.kind === 'signin' ? (
                <a className="d-btn" href={signInHref}>
                  Sign in to send
                </a>
              ) : (
                <button
                  type="submit"
                  className="d-btn sp-send"
                  aria-disabled={off || undefined}
                  aria-describedby={`${id}-status`}
                >
                  <Send aria-hidden className="i" size={19} />
                  {pending ? (
                    'Sending…'
                  ) : price > 0 ? (
                    <span>
                      Send for{' '}
                      {price < basePrice && (
                        <s>
                          <span className="sr">usually </span>
                          {points(basePrice)}
                        </s>
                      )}{' '}
                      {points(price)}
                    </span>
                  ) : (
                    'Send'
                  )}
                </button>
              )}
            </div>
            <div className="sp-under">
              {state.kind === 'short' && viewer && (
                <span className="sp-gauge" aria-hidden>
                  <i
                    data-in="grow"
                    style={
                      {
                        '--d': '0.7s',
                        width: `${Math.min(100, (viewer.balance / Math.max(1, price)) * 100)}%`,
                      } as CSSProperties
                    }
                  />
                </span>
              )}
              {/* A countdown read out every second would drown everything else. */}
              <p id={`${id}-status`} role={state.kind === 'cooldown' ? undefined : 'status'}>
                {status}
              </p>
            </div>
            <p className="sp-result" role="status" data-ok={result ? String(result.ok) : undefined}>
              {result?.text}
            </p>
            <svg className="sp-tail" viewBox="0 0 84 76" aria-hidden="true">
              <path d="M72 10 C52 26 28 46 4 60 C32 66 54 62 72 54 Z" fill="#fffefb" />
              <path
                d="M69 12 C50 28 28 46 4 60 C32 66 52 62 69 55"
                fill="none"
                stroke="#4a2c24"
                strokeWidth="5"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            </svg>
          </div>
        </div>
      </form>

      <div className="sp-mic" aria-hidden="true">
        <span className="sp-seat">
          <Art n="pad" />
        </span>
        <span
          className="sp-star"
          data-tone={voiceTone(onMic)}
          data-small={voiceSmall(onMic) || undefined}
          data-in="left"
          onPointerDown={poke}
          onClick={() => hello(voice)}
        >
          <span className="sp-size">
            <VoiceFrog voice={onMic} mood={asleep ? 'sleep' : undefined} />
          </span>
        </span>
        <ReedMic />
      </div>

      <div className="sp-voices" role="radiogroup" aria-label="Voice">
        {voices.map((option, i) => {
          const { name, kind } = voiceWords(option.label);
          const on = option.id === onMic;
          return (
            <label
              key={option.id}
              className="sp-voice"
              data-voice={option.id}
              data-tone={voiceTone(option.id)}
              data-small={voiceSmall(option.id) || undefined}
              style={{ gridArea: `${Math.floor(i / 4) + 1} / ${(i % 4) + 1}` }}
            >
              <input
                type="radio"
                className="sr"
                name={`${id}-voice`}
                value={option.id}
                checked={option.id === voice}
                onChange={() => {
                  setPicked(option.id);
                  hopOver(option.id);
                }}
                // Not in onChange: the voice that's already picked can say it again.
                onClick={() => hello(option.id)}
              />
              <span className="sp-lily" aria-hidden data-in="rise">
                {on ? (
                  <span className="sp-on" data-in="pop">
                    On the mic
                  </span>
                ) : (
                  <span className="sp-mini">
                    <VoiceFrog voice={option.id} />
                  </span>
                )}
                <Art n="pad" tone="dark" />
              </span>
              <span className="sp-name">
                {name}
                {saying === option.id && (
                  <span className="wave sp-wave sp-talk" data-on="true" aria-hidden>
                    <i />
                    <i />
                    <i />
                  </span>
                )}
              </span>
              <span className="sp-kind">
                <span className="sr">, </span>
                {kind}
                {option.main && (
                  <>
                    <span className="sr">, </span>
                    <span className="sp-main">The stream’s voice</span>
                  </>
                )}
              </span>
            </label>
          );
        })}
        <div className="sp-dock" data-in="rise">
          <span className="sp-mod" aria-hidden="true">
            <Art n="frog" className="modfrog" wear={modsCheck ? undefined : 'glasses'} />
          </span>
          <p className="sp-sign">
            {modsCheck ? 'Mods check every message first' : 'The bot checks every message first'}
          </p>
          <span className="sp-post" aria-hidden="true">
            <i />
            <i />
          </span>
        </div>
      </div>

      <span className="sp-boat" aria-hidden="true">
        <svg viewBox="0 0 132 96">
          <g stroke="#4a2c24" strokeWidth="5" strokeLinejoin="round">
            <path d="M66 6 L98 56 H34 Z" fill="#fffefb" />
            <path d="M66 6 L98 56 H66 Z" fill="#f3e6cf" />
            <path d="M5 44 L34 56 H98 L127 44 L104 88 H28 Z" fill="#fffefb" />
            <path d="M66 56 L104 88 H28 Z" fill="#f3e6cf" />
          </g>
          <path d="M22 60 h16 M27 69 h12" stroke="#b79c86" strokeWidth="4" strokeLinecap="round" />
        </svg>
      </span>
    </div>
  );
}

/**
 * The booth's moves. `onMic` is the voice whose frog is seen on the mic: it
 * catches up with the picked one when the hop is over.
 */
function useMoves(
  root: RefObject<HTMLDivElement | null>,
  voice: string,
  allowed: (voice: string) => boolean,
) {
  const [seen, setSeen] = useState(voice);
  const onMic = allowed(seen) ? seen : voice;
  const mic = useRef(onMic);
  const wanted = useRef(voice);
  const swap = useRef<Timeline | null>(null);
  const boat = useRef<Timeline | null>(null);

  useEffect(
    () => () => {
      swap.current?.kill();
      boat.current?.kill();
    },
    [],
  );

  const q = (selector: string) => root.current?.querySelector<HTMLElement>(selector) ?? null;

  /** Landing on the pad: the frog squashes, the pad dips, the water rings. */
  const thud = () => {
    const gsap = pond.gsap;
    const frog = q('.sp-size');
    const seat = q('.sp-seat');
    if (!gsap || !frog || !seat || !root.current) return;
    gsap.fromTo(
      frog,
      { scaleX: 1.12, scaleY: 0.84 },
      {
        scaleX: 1,
        scaleY: 1,
        transformOrigin: '50% 100%',
        duration: 0.8,
        ease: 'elastic.out(1, 0.42)',
      },
    );
    gsap.fromTo(
      seat,
      { y: 0 },
      { y: 9, duration: 0.11, yoyo: true, repeat: 1, ease: 'power2.out' },
    );
    const a = seat.getBoundingClientRect();
    const b = root.current.getBoundingClientRect();
    pond.splash(root.current, a.left - b.left + a.width / 2, a.top - b.top + a.height * 0.72, {
      size: a.width * 1.3,
      n: 2,
    });
  };

  const show = (next: string) => {
    mic.current = next;
    flushSync(() => setSeen(next));
  };

  /** The frog on the mic hops off, the picked one hops on. */
  const hopOver = (next: string) => {
    wanted.current = next;
    if (swap.current?.isActive()) return;
    const gsap = pond.gsap;
    const frog = q('.sp-size');
    if (!gsap || !frog || pond.still()) {
      mic.current = next;
      setSeen(next);
      return;
    }
    const mini = (of: string) => q(`.sp-voice[data-voice="${CSS.escape(of)}"] .sp-mini`);
    const old = mic.current;
    const coming = mini(next);
    const squash = { scaleY: 0.82, scaleX: 1.1, transformOrigin: '50% 100%', duration: 0.1 };
    const tl = gsap.timeline({
      onComplete: () => {
        // Somebody else was picked while these two were in the air.
        if (wanted.current !== mic.current) {
          swap.current = null;
          hopOver(wanted.current);
        }
      },
    });
    swap.current = tl;
    tl.to(frog, squash, 0);
    if (coming) {
      const away = { x: -70, y: -120, scale: 1.2, opacity: 0, duration: 0.28, ease: 'power2.in' };
      tl.to(coming, away, 0);
    }
    tl.to(
      frog,
      {
        x: 170,
        y: -190,
        scaleY: 1.1,
        scaleX: 0.92,
        opacity: 0,
        duration: 0.28,
        ease: 'power2.in',
      },
      0.1,
    )
      .call(() => {
        show(next);
        const back = mini(old);
        if (!back) return;
        gsap
          .timeline()
          .fromTo(
            back,
            { x: -70, y: -120, opacity: 0 },
            { x: 0, y: 0, opacity: 1, duration: 0.34, ease: 'power2.in' },
          )
          .fromTo(
            back,
            { scaleY: 0.78, scaleX: 1.14 },
            {
              scaleY: 1,
              scaleX: 1,
              transformOrigin: '50% 100%',
              duration: 0.6,
              ease: 'elastic.out(1, 0.45)',
              clearProps: 'transform,opacity',
            },
          );
      })
      .fromTo(
        frog,
        { x: 150, opacity: 1 },
        { x: 0, duration: 0.3, ease: 'none', immediateRender: false },
        0.42,
      )
      .fromTo(
        frog,
        { y: -190 },
        { y: 0, duration: 0.3, ease: 'power2.in', immediateRender: false },
        0.42,
      )
      .call(thud);
  };

  /** Poked, the frog on the mic hops. */
  const poke = () => {
    const gsap = pond.gsap;
    const frog = q('.sp-size');
    if (!gsap || !frog || pond.still() || swap.current?.isActive()) return;
    swap.current = gsap
      .timeline({
        onComplete: () => {
          if (wanted.current !== mic.current) {
            swap.current = null;
            hopOver(wanted.current);
          }
        },
      })
      .to(frog, { y: -46, duration: 0.2, ease: 'power2.out' })
      .to(frog, { y: 0, duration: 0.2, ease: 'power2.in' })
      .call(thud);
  };

  /**
   * A sent message: the bubble folds into a paper boat (`folded` runs once its
   * text is out of sight) and comes straight back empty, while the boat sails
   * to whoever checks it.
   */
  const sail = (folded: () => void) => {
    const gsap = pond.gsap;
    const box = root.current;
    const fold = q('.sp-fold');
    const ship = q('.sp-boat');
    const sign = q('.sp-sign');
    const post = q('.sp-post');
    const pads = q('.sp-voices');
    const frog = box?.querySelector('.modfrog') ?? null;
    if (!gsap || pond.still() || !box || !fold || !ship || !sign || !post || !pads) return folded();
    boat.current?.progress(1);

    const at = (el: Element, fx = 0.5, fy = 0.5) => {
      const a = box.getBoundingClientRect();
      const b = el.getBoundingClientRect();
      return { x: b.left - a.left + b.width * fx, y: b.top - a.top + b.height * fy, w: b.width };
    };
    const from = at(fold);
    const w = ship.offsetWidth;
    const h = ship.offsetHeight;
    // Beside the sign, or at its foot on a small screen, where the frog's tongue reaches. Asked
    // for when the boat sets off: the answer in the bubble has moved everything below it by then.
    const end = () => {
      const dock = at(sign);
      return dock.y + 60 < at(pads, 0.5, 0).y
        ? { x: dock.x - w / 2 - 14, y: at(sign, 0.5, 1).y + 2 }
        : { x: dock.x - dock.w / 2 - w - 6, y: at(post, 0.5, 1).y - 4 };
    };
    const begin = () => Math.max(20, Math.min(end().x - 260, from.x - w / 2 - 160));
    const ring = (size: number) => {
      const p = at(ship, 0.5, 0.9);
      pond.splash(box, p.x, p.y, { size, n: 2 });
    };
    const rock = {
      rotation: 6,
      duration: 0.36,
      ease: 'sine.inOut',
      yoyo: true,
      repeat: 3,
      immediateRender: false,
    };

    const tl = gsap
      .timeline()
      .to(fold, { scaleY: 0.52, duration: 0.2, ease: 'power2.in' }, 0)
      .to(fold, { scaleX: 0.5, rotation: -5, duration: 0.18, ease: 'power2.inOut' }, 0.2)
      .to(fold, { scale: 0.14, rotation: 9, opacity: 0, duration: 0.2, ease: 'power2.in' }, 0.4)
      .set(
        ship,
        { x: from.x - w / 2, y: from.y - h / 2, opacity: 1, scale: 0.5, rotation: -14 },
        0.5,
      )
      .to(ship, { scale: 1.12, rotation: 4, duration: 0.24, ease: 'back.out(2.4)' }, 0.5)
      .call(folded, undefined, 0.62)
      .to(ship, { x: begin, duration: 0.42, ease: 'sine.inOut' }, 0.78)
      .to(
        ship,
        { y: () => end().y, scale: 1, rotation: 0, duration: 0.42, ease: 'power2.in' },
        0.78,
      )
      .fromTo(
        fold,
        { scale: 0.7, rotation: 0, opacity: 0 },
        {
          scale: 1,
          opacity: 1,
          duration: 0.6,
          ease: 'back.out(1.9)',
          clearProps: 'transform,opacity',
          immediateRender: false,
        },
        1,
      )
      .call(ring, [220], 1.2)
      .fromTo(ship, { rotation: -7 }, rock, 1.2)
      .to(ship, { x: () => end().x, duration: 1.45, ease: 'power1.inOut' }, 1.22);
    [1.45, 1.75, 2.05, 2.35].forEach((t) => tl.call(ring, [90], t));
    tl.to(ship, { rotation: 0, duration: 0.1 }, 2.68).call(
      () =>
        pond.snap(box, frog, ship.firstElementChild, {
          eat: true,
          done: () => void gsap.set(ship, { opacity: 0 }),
        }),
      undefined,
      2.7,
    );
    boat.current = tl;
  };

  return { onMic, hopOver, poke, sail };
}

/** The mic is a cattail, of course. */
function ReedMic() {
  return (
    <svg className="sp-reedmic" viewBox="0 0 66 190" aria-hidden="true">
      <ellipse cx="33" cy="180" rx="27" ry="8" fill="#6f9e5d" stroke="#4a2c24" strokeWidth="5" />
      <path
        d="M33 178 C33 140 36 110 26 74"
        fill="none"
        stroke="#4a2c24"
        strokeWidth="13"
        strokeLinecap="round"
      />
      <path
        d="M33 178 C33 140 36 110 26 74"
        fill="none"
        stroke="#6f9e5d"
        strokeWidth="5"
        strokeLinecap="round"
      />
      <g transform="rotate(-24 22 44)">
        <rect
          x="6"
          y="8"
          width="33"
          height="66"
          rx="16"
          fill="#9b4a3c"
          stroke="#4a2c24"
          strokeWidth="5"
        />
        <path d="M16 22 V50" stroke="#e9a595" strokeWidth="5" strokeLinecap="round" />
        <path d="M6 58 H39" stroke="#4a2c24" strokeWidth="5" />
      </g>
    </svg>
  );
}
