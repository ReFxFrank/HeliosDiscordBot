'use client';

import {
  useEffect,
  useId,
  useRef,
  useState,
  useTransition,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { useRouter } from 'next/navigation';
import { Clock, Sparkles } from 'lucide-react';
import { redeemRewardAction } from '../../../lib/viewer-reward-actions';
import { countdownSeconds, formatSeconds, type RewardCard } from '../../../lib/viewer-rewards';

/**
 * One reward on the viewer site. The button's state was worked out on the
 * server for this viewer; Redeem opens a confirm sheet (with the text box
 * when the reward takes text) that sends one redeem per click, each with its
 * own idempotency key: a double click, or a retry after the connection
 * dropped, reuses the key, so it can't pay twice. Escape or Cancel closes the
 * sheet and puts focus back on the card's button; a reward that can't be
 * redeemed right now keeps a focusable button (aria-disabled) that says why.
 */

/** A fresh key for one redeem (crypto.randomUUID needs https, which the site always is). */
function newKey(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

const points = (n: number) => n.toLocaleString('en-US');

/**
 * Seconds left until `until`, counted on this device from the server's clock
 * at render. Each render's `serverNow` is counted from when that render was
 * shown (a refresh brings a newer one), never from the first mount.
 */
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

export function RewardCardView({
  guildId,
  card,
  currency,
  balance,
  signInHref,
  serverNow,
}: {
  guildId: string;
  card: RewardCard;
  currency: string;
  /** Null when nobody is signed in. */
  balance: number | null;
  signInHref: string;
  serverNow: number;
}) {
  const router = useRouter();
  const titleId = useId();
  const fieldId = useId();
  const counterId = useId();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [key, setKey] = useState('');
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const field = useRef<HTMLTextAreaElement>(null);
  // The card's own button (Redeem, or why it can't be), for focus after the sheet closes.
  const actionRef = useRef<HTMLElement | null>(null);
  const setAction = (element: HTMLElement | null) => {
    actionRef.current = element;
  };
  const returnFocus = useRef(false);

  const { button } = card;
  const left = useCountdown(button.kind === 'cooldown' ? button.until : null, serverNow);
  const cooledDown = button.kind === 'cooldown' && left <= 0;
  // The cooldown ran out: ask the server what the button says now.
  useEffect(() => {
    if (cooledDown) router.refresh();
  }, [cooledDown, router]);
  useEffect(() => {
    if (open) {
      field.current?.focus();
    } else if (returnFocus.current) {
      returnFocus.current = false;
      actionRef.current?.focus();
    }
  }, [open]);

  const takesText = card.input !== 'none';
  const chars = Array.from(text.trim()).length;
  const tooLong = chars > card.inputMax;
  const missing = card.input === 'required' && chars === 0;
  const after = balance !== null ? balance - card.price : null;
  const discounted = card.price !== card.cost;

  const openSheet = () => {
    setKey(newKey());
    setResult(null);
    setOpen(true);
  };
  const closeSheet = () => {
    if (pending) return;
    returnFocus.current = true;
    setOpen(false);
  };
  const onSheetKey = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    closeSheet();
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (pending || tooLong || missing) return;
    start(async () => {
      try {
        const res = await redeemRewardAction(guildId, card.id, text, key);
        setResult({ ok: res.ok, text: res.message });
        // The server answered, so this key is spent (or was never saved): a new one next time.
        setKey(newKey());
        if (res.ok) {
          returnFocus.current = true;
          setOpen(false);
          setText('');
          router.refresh();
        }
      } catch {
        // No answer: keep the key, so trying again can't charge twice.
        setResult({ ok: false, text: 'Couldn’t reach the site. Check your connection and try again.' });
      }
    });
  };

  let action: ReactNode;
  switch (button.kind) {
    case 'redeem':
      action = (
        <button ref={setAction} type="button" className="trw-btn trw-btn-primary" onClick={openSheet}>
          Redeem
        </button>
      );
      break;
    case 'signin':
      action = (
        <a ref={setAction} className="trw-btn trw-btn-primary" href={signInHref}>
          Sign in to redeem
        </a>
      );
      break;
    case 'ignored':
      action = (
        <button ref={setAction} type="button" className="trw-btn" aria-disabled="true">
          Can’t redeem on this account
        </button>
      );
      break;
    case 'short':
      action = (
        <button ref={setAction} type="button" className="trw-btn" aria-disabled="true">
          Need {points(button.need)} more {currency}
        </button>
      );
      break;
    case 'cooldown':
      action = (
        <button ref={setAction} type="button" className="trw-btn" aria-disabled="true">
          <Clock aria-hidden className="trw-icon" />
          {button.mine ? 'You can redeem again in' : 'On cooldown'} {formatSeconds(left)}
        </button>
      );
      break;
    case 'live_only':
      action = (
        <button ref={setAction} type="button" className="trw-btn" aria-disabled="true">
          Stream offline
        </button>
      );
      break;
    case 'offline_only':
      action = (
        <button ref={setAction} type="button" className="trw-btn" aria-disabled="true">
          Only while offline
        </button>
      );
      break;
    case 'sold_out':
      action = (
        <button ref={setAction} type="button" className="trw-btn" aria-disabled="true">
          {button.mine ? 'You’ve used yours for now' : 'Sold out for now'}
        </button>
      );
      break;
  }

  return (
    <article className="tlb-panel trw-card" aria-labelledby={titleId}>
      <div className="trw-card-head">
        <h2 id={titleId} className="trw-card-title">
          {card.title}
        </h2>
        <p className="trw-price">
          {discounted && (
            <s className="trw-price-base">
              <span className="sr-only">Usually </span>
              {points(card.cost)}
            </s>
          )}
          <strong>{card.price === 0 ? 'Free' : points(card.price)}</strong>
          {card.price > 0 && <span className="trw-price-unit"> {currency}</span>}
        </p>
      </div>
      {card.description && <p className="trw-desc">{card.description}</p>}
      <p className="trw-chat">
        In chat: <code>!{card.command}</code>
        {takesText && <span className="trw-chat-arg"> {`<${card.inputHint || 'text'}>`}</span>}
      </p>
      {card.badges.length > 0 && (
        <ul className="trw-badges" aria-label="Details">
          {card.badges.map((badge) => (
            <li key={badge.label} className="trw-badge" data-tone={badge.tone}>
              {badge.tone === 'accent' && <Sparkles aria-hidden className="trw-badge-icon" />}
              {badge.label}
            </li>
          ))}
        </ul>
      )}

      {open ? (
        <form
          className="trw-sheet"
          onSubmit={submit}
          onKeyDown={onSheetKey}
          aria-label={`Redeem ${card.title}`}
        >
          {takesText && (
            <div className="trw-field">
              <label htmlFor={fieldId}>
                Your text{' '}
                <span className="trw-field-hint">({card.input === 'required' ? 'required' : 'optional'})</span>
              </label>
              <textarea
                id={fieldId}
                ref={field}
                rows={2}
                value={text}
                onChange={(event) => setText(event.target.value)}
                placeholder={card.inputHint || undefined}
                required={card.input === 'required'}
                aria-invalid={tooLong || undefined}
                aria-describedby={counterId}
                autoComplete="off"
                spellCheck
              />
              <span id={counterId} className="trw-counter" data-over={tooLong || undefined}>
                {chars}/{card.inputMax}
                {tooLong && ' · too long'}
              </span>
            </div>
          )}
          <p className="trw-confirm">
            {card.price > 0 ? (
              <>
                Spend <strong>{points(card.price)}</strong> {currency} on {card.title}?
                {after !== null && <> Balance after: {points(Math.max(0, after))}.</>}
              </>
            ) : (
              <>Redeem {card.title} for free?</>
            )}
          </p>
          <div className="trw-actions">
            <button
              type="button"
              className="trw-btn trw-btn-ghost"
              onClick={closeSheet}
              disabled={pending}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="trw-btn trw-btn-primary"
              disabled={pending || tooLong || missing}
            >
              {pending ? 'Redeeming…' : 'Redeem'}
            </button>
          </div>
        </form>
      ) : (
        <div className="trw-card-foot">{action}</div>
      )}

      <p className="trw-result" role="status" data-ok={result ? String(result.ok) : undefined}>
        {result?.text}
      </p>
    </article>
  );
}
