'use client';

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useTransition,
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { useRouter } from 'next/navigation';
import { clsx } from 'clsx';
import { ArrowUp, CircleAlert, CircleCheck, Clock } from 'lucide-react';
import type { redeemRewardAction } from '../../../lib/viewer-reward-actions';
import { formatSeconds } from '../../../lib/viewer-rewards';
import { Art } from '../art';
import { BrandIcon } from '../brand-icon';
import { pond, useScene } from '../pond';
import { count, type ShopItem } from './items';
import { Purse, type PurseLinks } from './purse';
import { ringUp } from './ring-up';
import { Awning, TillHills } from './scenery';
import { ThingArt } from './things';
import { useCountdown } from './use-countdown';

/**
 * The shop's stall: every reward stands on the shelves, picking one puts it on
 * the counter, and the counter is where it is paid for (what it costs, what is
 * left afterwards, the text it needs). Each button's state was worked out on
 * the server for this viewer, and the server decides again on Redeem.
 *
 * Every redeem has its own idempotency key, kept until the server answers: a
 * double click, or a retry after the connection dropped, can't pay twice. The
 * balance on the purse only goes down once the server says it did.
 */

/** Up to here the counter is a screen below the shelves, so picking goes there. */
const PHONE = 820;

/** A second press this soon after picking something was meant for the shelf, not for Redeem. */
const PICK_SETTLE_MS = 700;
/** After a sale the button rests this long, so a slow double click can't buy a second one. */
const SOLD_REST_MS = 1_500;
/** Nobody moved or typed at the till for this long: live updates may come in again. */
const TILL_IDLE_MS = 20_000;

/** A fresh key for one redeem (crypto.randomUUID needs https, which the site always is). */
function newKey(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** A tag on its string, set swinging. */
function swing(tag: Element | null | undefined, by = 13) {
  const { gsap } = pond;
  if (!gsap || !tag || pond.still()) return;
  gsap.killTweensOf(tag);
  gsap
    .timeline()
    .to(tag, { rotation: by, duration: 0.16, ease: 'power2.out' })
    .to(tag, { rotation: 0, duration: 2, ease: 'elastic.out(1.1, 0.24)' });
}

/** A breeze along the awning's hem. */
function breeze(stage: Element | null) {
  const { gsap } = pond;
  if (!gsap || !stage || pond.still()) return;
  gsap.to(stage.querySelectorAll('.hem path'), {
    keyframes: [
      { scaleY: 1.2, duration: 0.24, ease: 'sine.out' },
      { scaleY: 0.92, duration: 0.24, ease: 'sine.inOut' },
      { scaleY: 1, duration: 0.5, ease: 'sine.out' },
    ],
    transformOrigin: '50% 0%',
    stagger: 0.045,
  });
}

const share = (have: number, want: number): CSSProperties => ({
  width: `${want > 0 ? Math.min(100, Math.max(0, (have / want) * 100)) : 100}%`,
});

interface Result {
  ok: boolean;
  text: string;
}

export function Shopfront({
  guildId,
  items,
  currency,
  live,
  viewer,
  links,
  notice,
  note,
  serverNow,
  redeem,
  children,
}: {
  guildId: string;
  items: ShopItem[];
  currency: string;
  live: boolean;
  /** Null when nobody is signed in. */
  viewer: { name: string; balance: number } | null;
  links: PurseLinks;
  notice: string | null;
  note: string | null;
  /** The server's clock at render, which cooldowns are counted from. */
  serverNow: number;
  redeem: typeof redeemRewardAction;
  /** The shop's name and what it says beside the purse. */
  children: ReactNode;
}) {
  const router = useRouter();
  const [pick, setPick] = useState<string | null>(
    () => (items.find((item) => item.button.kind === 'redeem') ?? items[0])?.id ?? null,
  );
  const [text, setText] = useState('');
  const [result, setResult] = useState<Result | null>(null);
  /** What Hopps says about the last press, until something else is picked or typed. */
  const [remark, setRemark] = useState<string | null>(null);
  /** The sale being made, as it was when Redeem was pressed: a refresh can't change it halfway. */
  const [sale, setSale] = useState<ShopItem | null>(null);
  /** The purse while it differs from the last render: coins leaving, or paid and not refreshed yet. */
  const [shown, setShown] = useState<number | null>(null);
  /** Somebody is at the till, so live updates wait (see the trw-sheet class below). */
  const [atTill, setAtTill] = useState(false);
  const [pending, start] = useTransition();
  /** Paid, and the page is being brought up to date: until then the shelf still shows the old offer. */
  const [refreshing, startRefresh] = useTransition();

  /** Just sold one: the button rests for a moment. */
  const [resting, setResting] = useState(false);

  const keys = useRef(new Map<string, string>());
  const selling = useRef(false);
  const pickedAt = useRef(0);
  const leaving = useRef<ReturnType<typeof setTimeout>>(undefined);
  const playing = useRef<{ kill: () => void } | null>(null);
  const moved = useRef<{ was: string | null; from: DOMRect | null; focus: boolean } | null>(null);
  const buy = useRef<HTMLElement | null>(null);
  const field = useRef<HTMLInputElement>(null);

  const root = useScene<HTMLDivElement>((s) => {
    const awning = s.q('.awning');
    if (awning) s.every(awning, [4, 8], () => breeze(s.root));
  }, []);
  /** The whole band around the stall: the tongue and the confetti may leave the stall itself. */
  const stage = useCallback(
    () => root.current?.closest<HTMLElement>('.shop') ?? root.current,
    [root],
  );
  const slot = useCallback(
    (id: string) =>
      root.current?.querySelector<HTMLElement>(`[data-slot="${CSS.escape(id)}"]`) ?? null,
    [root],
  );

  // On a phone the counter is out of sight, so nothing lies on it until it is asked for.
  useEffect(() => {
    if (window.innerWidth <= PHONE) setPick(null);
  }, []);
  // A new render has the real balance.
  useEffect(() => {
    if (!selling.current) setShown(null);
  }, [serverNow]);
  useEffect(
    () => () => {
      playing.current?.kill();
      clearTimeout(leaving.current);
    },
    [],
  );
  useEffect(() => {
    if (!resting) return;
    const timer = setTimeout(() => setResting(false), SOLD_REST_MS);
    return () => clearTimeout(timer);
  }, [resting]);
  const stay = () => {
    setAtTill(true);
    clearTimeout(leaving.current);
    leaving.current = setTimeout(() => setAtTill(false), TILL_IDLE_MS);
  };

  const picked = items.find((item) => item.id === pick) ?? null;
  const item = sale ?? picked;
  const balance = viewer ? (shown ?? viewer.balance) : null;
  const busy = pending || sale !== null;

  const choose = (id: string | null, byKey = false) => {
    if (busy || id === pick) return;
    moved.current = {
      was: pick,
      from: (id && slot(id)?.querySelector('.thing')?.getBoundingClientRect()) || null,
      focus: byKey,
    };
    pickedAt.current = performance.now();
    setPick(id);
    setText('');
    setResult(null);
    setRemark(null);
    setAtTill(false);
  };

  // The thing hops from its shelf to the counter, and the one before it goes home.
  useLayoutEffect(() => {
    const move = moved.current;
    const el = root.current;
    moved.current = null;
    if (!move || !el) return;
    if (pick && move.focus) (field.current ?? buy.current)?.focus({ preventScroll: true });
    if (!pick && move.was) slot(move.was)?.focus({ preventScroll: true });
    if (window.innerWidth <= PHONE) {
      const pay = buy.current?.getBoundingClientRect();
      const seen = pay && pay.top > 0 && pay.bottom < window.innerHeight;
      if (!pick || !seen) {
        const to = el.querySelector(pick ? '.till' : '.shelf');
        requestAnimationFrame(() =>
          to?.scrollIntoView({ block: 'start', behavior: pond.still() ? 'auto' : 'smooth' }),
        );
      }
    }
    const { gsap } = pond;
    if (!gsap || pond.still()) return;
    const home = move.was && slot(move.was)?.querySelector('.thing');
    if (home) {
      gsap.fromTo(
        home,
        { y: -34, opacity: 0 },
        { y: 0, opacity: 1, duration: 0.45, ease: 'bounce.out', clearProps: 'transform,opacity' },
      );
    }
    const it = el.querySelector('.picked');
    if (!pick || !move.from || !it) return;
    swing(slot(pick)?.querySelector('.hang'));
    const to = it.getBoundingClientRect();
    const dx = move.from.left + move.from.width / 2 - (to.left + to.width / 2);
    const dy = move.from.bottom - to.bottom;
    // Everything above the counter is behind the awning, so the hop stays low.
    gsap.set(it, { x: dx, y: dy });
    pond.hop(it, { x: -dx, y: -dy, h: 34, dur: 0.5 });
    gsap.fromTo(
      el.querySelector('.says'),
      { scale: 0.86 },
      { scale: 1, transformOrigin: '80% 100%', duration: 0.5, ease: 'back.out(2.4)', delay: 0.2 },
    );
  }, [pick, root, slot]);

  const shake = () => {
    if (pond.still()) return;
    pond.gsap?.fromTo(
      buy.current,
      { x: -7 },
      { x: 0, duration: 0.5, ease: 'elastic.out(1.4, 0.25)', clearProps: 'transform' },
    );
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (busy || selling.current || refreshing || resting || !picked) return;
    if (performance.now() - pickedAt.current < PICK_SETTLE_MS) return;
    if (picked.button.kind !== 'redeem') {
      setRemark('Not right now, sorry.');
      shake();
      return;
    }
    const chars = Array.from(text.trim()).length;
    if (picked.input === 'required' && chars === 0) {
      setResult({ ok: false, text: 'This one needs some text. Type it in the box first.' });
      field.current?.focus();
      return;
    }
    if (picked.input !== 'none' && chars > picked.inputMax) {
      field.current?.focus();
      return;
    }
    const thing = picked;
    const had = balance ?? 0;
    const key = keys.current.get(thing.id) ?? newKey();
    keys.current.set(thing.id, key);
    selling.current = true;
    setSale(thing);
    setShown(had);
    setResult(null);
    setRemark(null);
    const over = () => {
      selling.current = false;
      setSale(null);
    };
    start(async () => {
      let answer: Awaited<ReturnType<typeof redeem>>;
      try {
        answer = await redeem(guildId, thing.id, text, key);
      } catch {
        // No answer: the key stays, so trying again can't charge twice.
        over();
        setShown(null);
        setResult({
          ok: false,
          text: 'Couldn’t reach the site. Check your connection and try again.',
        });
        return;
      }
      // The server answered, so this key is spent (or was never saved): a new one next time.
      keys.current.delete(thing.id);
      setResult({ ok: answer.ok, text: answer.message });
      if (!answer.ok) {
        over();
        setShown(null);
        setRemark('Not this time, sorry.');
        shake();
        return;
      }
      if (document.activeElement === field.current) buy.current?.focus({ preventScroll: true });
      setText('');
      setAtTill(false);
      const left = typeof answer.balance === 'number' ? answer.balance : null;
      const sold = () => {
        over();
        setShown(left);
        setRemark('Sold. Pleasure doing business.');
        setResting(true);
        startRefresh(() => router.refresh());
      };
      // Nothing new was charged (this click had already gone through): nothing to celebrate.
      if (left === null) return sold();
      playing.current = ringUp(stage(), {
        price: Math.max(0, had - left),
        from: had,
        to: left,
        tick: setShown,
        done: () => {
          sold();
          const on = root.current?.querySelector('.picked') ?? null;
          pond.hop(on, { h: 40, dur: 0.42 });
          pond.celebrate(stage(), on, { n: 34, spread: 380, up: 420 });
          breeze(root.current);
          swing(slot(thing.id)?.querySelector('.hang'), 16);
        },
      });
    });
  };

  const onKey = (event: KeyboardEvent) => {
    stay();
    // Holding Enter down is one press, not one sale after another.
    if (event.key === 'Enter' && event.repeat) return event.preventDefault();
    if (event.key !== 'Escape' || !item) return;
    event.preventDefault();
    choose(null);
  };

  const kind = item?.button.kind;
  const waiting = busy || (kind === 'redeem' && (atTill || text !== '')) ? 'trw-sheet' : undefined;

  return (
    <div className="d-wrap" ref={root}>
      <div className="shop-top">
        {children}
        <Purse
          name={viewer?.name ?? null}
          balance={<span className="bal">{count(balance ?? 0)}</span>}
          currency={currency}
          links={links}
          notice={notice}
          note={note}
          pitch={`Anyone can look. Sign in with Twitch to see your ${currency} and redeem.`}
        />
      </div>
      <div className="stall">
        <Awning />
        <div className="stall-in">
          <ul
            className="shelf"
            aria-label="Rewards"
            style={
              {
                '--row': Math.min(4, items.length),
                '--half': Math.min(2, items.length),
              } as CSSProperties
            }
          >
            {items.map((entry, i) => (
              <li key={entry.id}>
                <Slot
                  item={entry}
                  place={i}
                  on={entry.id === item?.id}
                  balance={balance}
                  currency={currency}
                  serverNow={serverNow}
                  onPick={choose}
                />
              </li>
            ))}
          </ul>
          <div className="till">
            <TillHills />
            <p className="says">
              <Says item={item} busy={busy} remark={remark} currency={currency} />
            </p>
            <span className="hopps" aria-hidden>
              <Art n="frog" wear="glasses" className="hopps-frog" />
            </span>
          </div>
          {item && (
            <span key={item.id} className="picked" aria-hidden>
              <ThingArt thing={item.thing} className="thing" />
            </span>
          )}
          <span className="pile" aria-hidden>
            {[
              [0, 0],
              [28, 0],
              [14, 7],
              [3, 13],
              [25, 15],
              [14, 22],
            ].map(([left, bottom]) => (
              <span key={`${left}-${bottom}`} style={{ left, bottom }}>
                <Art n="ribbit" w={32} />
              </span>
            ))}
          </span>
        </div>
        <div className="counter">
          <div className="counter-top" aria-hidden />
          <div className="counter-front">
            {item ? (
              <form
                className="slip"
                aria-label={`Redeem ${item.title}`}
                noValidate
                onSubmit={submit}
                onKeyDown={onKey}
                // Focus that comes back with the window isn't somebody stepping up to the till.
                onFocus={(event) => event.relatedTarget && stay()}
                onBlur={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget)) setAtTill(false);
                }}
                onPointerEnter={stay}
                onPointerMove={stay}
                onPointerLeave={(event) => {
                  if (!event.currentTarget.contains(document.activeElement)) setAtTill(false);
                }}
              >
                <div className="what">
                  <h2 className="slip-t">{item.title}</h2>
                  {item.description && <p>{item.description}</p>}
                  <p>
                    In chat:{' '}
                    <code className="code">
                      !{item.command}
                      {item.input !== 'none' && ` <${item.inputHint || 'text'}>`}
                    </code>
                  </p>
                  <Badges item={item} />
                </div>
                {/* live-refresh.tsx looks for trw-sheet, and doesn't change the page under somebody
                    who is about to press Redeem. Only a name: the wrapper draws nothing. */}
                <div className={waiting} style={{ display: 'contents' }}>
                  <Pay
                    item={item}
                    balance={balance}
                    currency={currency}
                    live={live}
                    serverNow={serverNow}
                    signInHref={links.signIn}
                    busy={busy}
                    settling={refreshing || resting}
                    text={text}
                    onText={(value) => {
                      setText(value);
                      setRemark(null);
                      if (result && !result.ok) setResult(null);
                    }}
                    result={result}
                    buy={buy}
                    field={field}
                    onBack={() => choose(null)}
                  />
                </div>
              </form>
            ) : (
              <div className="slip">
                <div className="none">
                  <ArrowUp aria-hidden className="i" size={28} />
                  <h2 className="slip-t">The counter is clear</h2>
                  <p>Pick something from the shelves and Hopps will ring it up.</p>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** What a tag adds under the price: the one thing worth knowing before picking it. */
function tagLine(item: ShopItem): string {
  const { button } = item;
  switch (button.kind) {
    case 'live_only':
      return 'Only while live';
    case 'offline_only':
      return 'Only while offline';
    case 'sold_out':
      return button.mine ? 'You used yours' : 'Sold out';
    case 'short':
      return `${count(button.need)} more to go`;
    case 'cooldown':
      return 'On cooldown';
    default:
      if (item.stock) return `${count(item.stock.left)} of ${count(item.stock.of)} left`;
      return item.skipsQueue ? 'Skips the queue' : '';
  }
}

/** One reward on the shelf: the thing itself, and its tag or, on cooldown, the clock. */
function Slot({
  item,
  place,
  on,
  balance,
  currency,
  serverNow,
  onPick,
}: {
  item: ShopItem;
  place: number;
  on: boolean;
  balance: number | null;
  currency: string;
  serverNow: number;
  onPick: (id: string, byKey: boolean) => void;
}) {
  const router = useRouter();
  const { button } = item;
  const cooling = button.kind === 'cooldown';
  const left = useCountdown(cooling ? button.until : null, serverNow);
  // The cooldown ran out: ask the server what the button says now.
  const over = cooling && left <= 0;
  useEffect(() => {
    if (over) router.refresh();
  }, [over, router]);

  const full = cooling ? (button.mine ? item.waits.mine : item.waits.all) : 0;
  const line = tagLine(item);
  const clock = formatSeconds(left);
  const price = item.price > 0 ? `${count(item.price)} ${currency}` : 'free';
  const lean = (event: PointerEvent<HTMLElement>) => {
    const tag = event.currentTarget.querySelector('.hang');
    const box = tag?.getBoundingClientRect();
    if (box) swing(tag, event.clientX < box.left + box.width / 2 ? -11 : 11);
  };

  return (
    <button
      type="button"
      className="slot"
      data-slot={item.id}
      aria-pressed={on}
      aria-label={[item.title, price, line].filter(Boolean).join(', ')}
      onClick={(event) => onPick(item.id, event.detail === 0)}
      onPointerEnter={lean}
      style={{ '--i': Math.min(place, 6) } as CSSProperties}
    >
      <span className="slot-pic" data-in="drop">
        {on && <i className="dust" />}
        <ThingArt thing={item.thing} className={clsx('thing', on && 'out')} />
      </span>
      <span className="plank" />
      <span className="hang" data-side={place % 2 ? 'right' : undefined}>
        {cooling ? (
          <span className="cool" data-in="pop">
            <svg viewBox="0 0 100 100" aria-hidden>
              <circle cx="50" cy="50" r="44" fill="none" stroke="#e4d3b8" strokeWidth="8" />
              <circle
                cx="50"
                cy="50"
                r="44"
                fill="none"
                stroke="#6f9e5d"
                strokeWidth="8"
                strokeLinecap="round"
                pathLength="100"
                strokeDasharray={`${full > 0 ? Math.min(100, (left / full) * 100) : 0} 200`}
              />
            </svg>
            <span>
              <b className="num" data-long={clock.length > 5 || undefined}>
                {clock}
              </b>
              <small>{item.title}</small>
            </span>
          </span>
        ) : (
          <span className="tag">
            <span className="tag-n">{item.title}</span>
            <span className="tag-p num">
              {item.price !== item.cost && <s>{count(item.cost)}</s>}
              <span className="tag-now">
                {item.price > 0 && <Art n="ribbit" w={23} />}
                {item.price > 0 ? count(item.price) : 'Free'}
              </span>
            </span>
            {button.kind === 'short' && balance !== null && (
              <span className="mini">
                <i style={share(balance, item.price)} />
              </span>
            )}
            {line && <span className="tag-s">{line}</span>}
          </span>
        )}
      </span>
    </button>
  );
}

function Badges({ item }: { item: ShopItem }) {
  const { stock } = item;
  if (item.badges.length === 0) return null;
  // The badge that counts what is left this stream gets a lily pad for each (while they fit).
  const counting =
    stock && stock.of <= 8 ? (stock.left > 0 ? `${stock.left} left` : 'Sold out') : null;
  return (
    <ul className="badges" aria-label="Details">
      {item.badges.map((badge) => (
        <li key={badge.label} className={clsx('d-chip', badge.tone === 'accent' && 'd-chip-sage')}>
          {stock && counting && badge.label.startsWith(counting) && (
            <span className="pads" aria-hidden>
              {Array.from({ length: stock.of }, (_, i) => (
                <span key={i} data-gone={i >= stock.left || undefined}>
                  <BrandIcon n="lily" size={14} />
                </span>
              ))}
            </span>
          )}
          {badge.label}
        </li>
      ))}
    </ul>
  );
}

/** What Hopps has to say. Never the only place something is said, so it isn't read out by itself. */
function Says({
  item,
  busy,
  remark,
  currency,
}: {
  item: ShopItem | null;
  busy: boolean;
  remark: string | null;
  currency: string;
}) {
  if (!item) return 'Take your time. Pick anything you like.';
  if (busy) return item.price > 0 ? `That’s ${count(item.price)} ${currency}.` : 'On the house.';
  if (remark) return remark;
  switch (item.button.kind) {
    case 'signin':
      return 'Good eye. Sign in and we’ll talk.';
    case 'ignored':
      return 'I can’t sell to this account, sorry.';
    case 'short':
      return item.price <= item.button.need * 4
        ? 'Worth saving up for.'
        : `So close. ${count(item.button.need)} more.`;
    case 'cooldown':
      return 'Fresh out. Give it a moment.';
    case 'live_only':
      return 'That one waits for the stream.';
    case 'offline_only':
      return 'That one is for quiet days.';
    case 'sold_out':
      return item.button.mine ? 'You’ve had yours.' : 'All gone for now.';
    default:
      return item.input === 'required' ? 'Good pick. Fill in the slip.' : 'Good pick.';
  }
}

/** The till's half of the slip: the text it needs, the button, and what came of it. */
function Pay({
  item,
  balance,
  currency,
  live,
  serverNow,
  signInHref,
  busy,
  settling,
  text,
  onText,
  result,
  buy,
  field,
  onBack,
}: {
  item: ShopItem;
  balance: number | null;
  currency: string;
  live: boolean;
  serverNow: number;
  signInHref: string;
  busy: boolean;
  /** A redeem went through, and the page hasn’t caught up yet. */
  settling: boolean;
  text: string;
  onText: (value: string) => void;
  result: Result | null;
  buy: { current: HTMLElement | null };
  field: { current: HTMLInputElement | null };
  onBack: () => void;
}) {
  const fieldId = useId();
  const counterId = useId();
  const noteId = useId();
  const said = useRef<HTMLDivElement>(null);
  // On a phone the answer can be under the edge of the screen.
  useEffect(() => {
    if (!result) return;
    said.current?.scrollIntoView({ block: 'nearest', behavior: pond.still() ? 'auto' : 'smooth' });
  }, [result]);
  const { button } = item;
  const left = useCountdown(button.kind === 'cooldown' ? button.until : null, serverNow);
  const chars = Array.from(text.trim()).length;
  const tooLong = chars > item.inputMax;
  const setBuy = (element: HTMLElement | null) => {
    buy.current = element;
  };

  let label: string;
  let note: string;
  switch (button.kind) {
    case 'redeem':
      label = item.price > 0 ? `Redeem for ${count(item.price)} ${currency}` : 'Redeem for free';
      note =
        item.price === 0
          ? item.cost > 0
            ? 'This one is on the house for you.'
            : 'This one is on the house.'
          : busy
            ? 'Counting it out.'
            : `You’ll have ${count(Math.max(0, (balance ?? 0) - item.price))} ${currency} left.`;
      break;
    case 'signin':
      label = 'Sign in to redeem';
      note = 'You need a Twitch account, nothing else.';
      break;
    case 'ignored':
      label = 'Can’t redeem on this account';
      note = 'This account is set to be ignored here, so it can’t redeem rewards.';
      break;
    case 'short':
      label = `Need ${count(button.need)} more ${currency}`;
      note = `Keep hanging out. ${currency} land while the stream is on.`;
      break;
    case 'cooldown':
      label = `${button.mine ? 'You can redeem again in' : 'On cooldown'} ${formatSeconds(left)}`;
      note = button.mine
        ? 'It opens up for you again when the ring runs out.'
        : 'It opens up for everyone when the ring runs out.';
      break;
    case 'live_only':
      label = 'Stream offline';
      note = 'This one waits on the shelf until she goes live.';
      break;
    case 'offline_only':
      label = 'Only while offline';
      note = 'This one comes out when the stream is over.';
      break;
    case 'sold_out':
      label = button.mine ? 'You’ve used yours for now' : 'Sold out for now';
      note = live
        ? 'The shelf is restocked when the next stream starts.'
        : 'The shelf is restocked when the stream starts.';
      break;
  }
  const hint = item.inputHint || 'your text';

  return (
    <div className="pay">
      {item.input !== 'none' && button.kind === 'redeem' && (
        <div>
          <label className="d-label pay-l" htmlFor={fieldId}>
            <b>
              {hint.charAt(0).toUpperCase() + hint.slice(1)}{' '}
              <small>({item.input === 'required' ? 'required' : 'optional'})</small>
            </b>
            <span id={counterId} data-over={tooLong || undefined}>
              {chars}/{item.inputMax}
              {tooLong && ', too long'}
            </span>
          </label>
          <input
            ref={field}
            className="d-input"
            id={fieldId}
            type="text"
            value={text}
            onChange={(event) => onText(event.target.value)}
            readOnly={busy}
            required={item.input === 'required'}
            aria-invalid={tooLong || undefined}
            aria-describedby={counterId}
            autoComplete="off"
            spellCheck
          />
        </div>
      )}
      {button.kind === 'short' && balance !== null && (
        <div className="saving">
          <div className="track-l num">
            <span>{count(balance)} saved</span>
            <span>{count(item.price)} needed</span>
          </div>
          <div className="track">
            <i style={share(balance, item.price)} />
          </div>
        </div>
      )}
      <div className="pay-row">
        {button.kind === 'signin' ? (
          <a ref={setBuy} className="d-btn x-grow buy" href={signInHref} aria-describedby={noteId}>
            {label}
          </a>
        ) : (
          <button
            ref={setBuy}
            type="submit"
            className="d-btn x-grow buy num"
            aria-disabled={busy || settling || tooLong || button.kind !== 'redeem' || undefined}
            aria-describedby={noteId}
          >
            {button.kind === 'cooldown' && <Clock aria-hidden className="i" size={20} />}
            {busy ? 'Redeeming…' : settling && result?.ok ? 'Redeemed' : label}
          </button>
        )}
        <button
          type="button"
          className="d-btn d-btn-paper"
          onClick={onBack}
          aria-disabled={busy || undefined}
        >
          Put it back
        </button>
      </div>
      <p className="pay-note" id={noteId}>
        {note}
      </p>
      <div role="status" ref={said}>
        {result && (
          <p className="done" data-ok={result.ok} data-in="rise">
            {result.ok ? (
              <CircleCheck aria-hidden className="i" size={21} />
            ) : (
              <CircleAlert aria-hidden className="i" size={21} />
            )}
            <span>{result.text}</span>
          </p>
        )}
      </div>
    </div>
  );
}
