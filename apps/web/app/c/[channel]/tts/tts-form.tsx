'use client';

import { useEffect, useId, useState, useTransition, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Clock, Send } from 'lucide-react';
import { ttsTextLength } from '@refx/shared';
import { countdownSeconds, formatSeconds } from '../../../../lib/viewer-rewards';
import { sendTtsAction } from '../../../../lib/viewer-tts-actions';
import type { TtsSendState, TtsVoiceOption } from '../../../../lib/viewer-tts';

/**
 * The TTS form on the viewer site: a text box with a live counter (counted
 * the way the server counts it, against the channel's longest message), the
 * voice picker (only the voices the streamer allows) and Send. Whether Send
 * is offered was worked out on the server for this viewer; each send carries
 * its own idempotency key, so a double click or a retry after the connection
 * dropped can't pay twice. Signed out, the form shows but Send is the sign-in
 * link.
 */

/** A fresh key for one send (crypto.randomUUID needs https, which the site always is). */
function newKey(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

const points = (n: number) => n.toLocaleString('en-US');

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

export function TtsForm({
  guildId,
  state,
  voices,
  price,
  basePrice,
  currency,
  balance,
  maxChars,
  announceName = true,
  signInHref,
  serverNow,
  shortVoiceNote = false,
}: {
  guildId: string;
  state: TtsSendState;
  voices: TtsVoiceOption[];
  /** What this viewer pays (the base price signed out). */
  price: number;
  /** What !tts costs before role pricing. */
  basePrice: number;
  currency: string;
  /** Null when nobody is signed in. */
  balance: number | null;
  maxChars: number;
  /** The bot says the sender's name before the message. */
  announceName?: boolean;
  signInHref: string;
  serverNow: number;
  /**
   * Mark the stream’s voice with the shorter “ · stream’s voice”, so the
   * closed picker shows it whole on a phone in the froggo frame.
   */
  shortVoiceNote?: boolean;
}) {
  const router = useRouter();
  const fieldId = useId();
  const counterId = useId();
  const voiceId = useId();
  const [text, setText] = useState('');
  const [voice, setVoice] = useState(voices[0]?.id ?? '');
  const [key, setKey] = useState(newKey);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  const left = useCountdown(state.kind === 'cooldown' ? state.until : null, serverNow);
  const cooledDown = state.kind === 'cooldown' && left <= 0;
  // The cooldown ran out: ask the server what Send says now.
  useEffect(() => {
    if (cooledDown) router.refresh();
  }, [cooledDown, router]);

  const chars = ttsTextLength(text);
  const tooLong = chars > maxChars;
  const empty = chars === 0;
  const canSend = state.kind === 'send';
  const after = balance !== null ? balance - price : null;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (pending || !canSend || tooLong || empty) return;
    start(async () => {
      try {
        const res = await sendTtsAction(guildId, text, voice, key);
        setResult({ ok: res.ok, text: res.message });
        // The server answered, so this key is spent (or was never saved): a new one next time.
        setKey(newKey());
        if (res.ok) {
          setText('');
          router.refresh();
        }
      } catch {
        // No answer: keep the key, so trying again can't charge twice.
        setResult({ ok: false, text: 'Couldn’t reach the site. Check your connection and try again.' });
      }
    });
  };

  let blocked: string | null = null;
  switch (state.kind) {
    case 'ignored':
      blocked = 'This account can’t send TTS here.';
      break;
    case 'offline':
      blocked = 'TTS only works while the stream is live. Come back when it is.';
      break;
    case 'waiting':
      blocked = 'Your last message is still waiting to be read. You can send another once it has played.';
      break;
    case 'queue_full':
      blocked = 'The TTS queue is full right now. Try again in a little while.';
      break;
    case 'cooldown':
      blocked = `You can send another TTS in ${formatSeconds(left)}.`;
      break;
    case 'short':
      blocked = `You need ${points(state.need)} more ${currency} for a TTS.`;
      break;
  }

  return (
    <section className="tlb-panel trw-tts" aria-labelledby={`${fieldId}-title`}>
      <div className="trw-tts-head">
        <h2 id={`${fieldId}-title`} className="trw-tts-title">
          Send a TTS
        </h2>
        <p className="trw-price">
          {price !== basePrice && (
            <s className="trw-price-base">
              <span className="sr-only">Usually </span>
              {points(basePrice)}
            </s>
          )}
          <strong>{price === 0 ? 'Free' : points(price)}</strong>
          {price > 0 && <span className="trw-price-unit"> {currency}</span>}
        </p>
      </div>
      <p className="trw-tts-lead">
        Your message is read aloud on stream{announceName ? ', with your name first' : ''}. The bot checks
        it like a chat message before it joins the queue.
      </p>

      <form className="trw-tts-form" onSubmit={submit}>
        <div className="trw-field">
          <label htmlFor={fieldId}>Your message</label>
          <textarea
            id={fieldId}
            rows={3}
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder="Say hi to the pond…"
            aria-invalid={tooLong || undefined}
            aria-describedby={counterId}
            autoComplete="off"
            spellCheck
            disabled={pending}
          />
          <span id={counterId} className="trw-counter" data-over={tooLong || undefined}>
            {chars}/{maxChars}
            {tooLong && ' · too long'}
          </span>
        </div>

        <div className="trw-field">
          {voices.length > 1 ? (
            <>
              <label htmlFor={voiceId}>Voice</label>
              <select
                id={voiceId}
                value={voice}
                onChange={(event) => setVoice(event.target.value)}
                disabled={pending}
              >
                {voices.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                    {option.main ? (shortVoiceNote ? ' · stream’s voice' : ' (the stream’s voice)') : ''}
                  </option>
                ))}
              </select>
            </>
          ) : (
            <p className="trw-voice-fixed">
              <span className="trw-field-hint">Voice: </span>
              {voices[0]?.label ?? 'the stream’s voice'}
            </p>
          )}
        </div>

        {blocked && (
          <p className="trw-tts-state" role="status">
            {state.kind === 'cooldown' && <Clock aria-hidden className="trw-icon" />}
            <span>{blocked}</span>
          </p>
        )}

        <div className="trw-tts-foot">
          <p className="trw-confirm">
            {state.kind === 'signin'
              ? `Sign in with Twitch to send one${price > 0 ? ` for ${points(price)} ${currency}` : ''}.`
              : price > 0
                ? after !== null && after >= 0
                  ? `Costs ${points(price)} ${currency}. Balance after: ${points(after)}.`
                  : `Costs ${points(price)} ${currency}.`
                : 'Free for you.'}
          </p>
          {state.kind === 'signin' ? (
            <a className="trw-btn trw-btn-primary" href={signInHref}>
              Sign in to send
            </a>
          ) : (
            <button
              type="submit"
              className="trw-btn trw-btn-primary"
              disabled={pending || !canSend || tooLong || empty}
            >
              <Send aria-hidden className="trw-icon" />
              {pending ? 'Sending…' : price > 0 ? `Send for ${points(price)}` : 'Send'}
            </button>
          )}
        </div>
      </form>

      <p className="trw-result" role="status" data-ok={result ? String(result.ok) : undefined}>
        {result?.text}
      </p>
    </section>
  );
}
