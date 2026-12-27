'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Eraser, Send } from 'lucide-react';
import {
  FROG_POSITIONS,
  FROG_SIZE_MAX,
  FROG_SIZE_MIN,
  frogOverlaySettings,
  type FrogPosition,
} from '@refx/shared';
import { frogBoxClear, frogBoxTest } from '../../lib/twitch-frogs-actions';
import type { FrogOverlayStatus } from '../../lib/twitch-frogs';
import { buttonClass } from '../ui/button';
import { Field, inputClass } from '../ui/form';
import { FrogOptions } from './frogs-give';
import type { FrogBox } from './frogs-form';
import { OverlayLinkField } from './overlay-link-field';
import { NumberInput } from './ui';

const POSITION_LABELS: Record<FrogPosition, string> = {
  left: 'Left',
  center: 'Middle',
  right: 'Right',
};

/** Whether OBS has the overlay open right now. */
export function OverlayBadge({ status }: { status: FrogOverlayStatus | null }) {
  const [tone, text] =
    status === null
      ? ['', 'Can’t check OBS right now']
      : status.open
        ? ['is-good', 'Open in OBS']
        : ['is-warn', 'Not open in OBS'];
  return (
    <span className={`n-badge ${tone}`}>
      <span className={status?.open ? 'n-dot n-dot-live' : 'n-dot'} aria-hidden />
      {text}
    </span>
  );
}

/** "Send test box" and "Clear screen". */
function StreamButtons({ guildId, value }: { guildId: string; value: FrogBox }) {
  const router = useRouter();
  const [frogId, setFrogId] = useState<number | null>(null);
  const [busy, setBusy] = useState<'test' | 'clear' | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, startTransition] = useTransition();

  const run = (what: 'test' | 'clear', call: () => Promise<{ ok: boolean; text: string }>) => {
    setBusy(what);
    startTransition(async () => {
      try {
        setMessage(await call());
      } catch {
        setMessage({ ok: false, text: 'The dashboard didn’t answer. Try again.' });
      }
      setBusy(null);
      router.refresh();
    });
  };
  const test = () =>
    run('test', async () => {
      const result = await frogBoxTest(guildId, {
        frogId,
        settings: frogOverlaySettings(value),
      });
      if (!result.ok) return { ok: false, text: result.error ?? 'Couldn’t send the test.' };
      if (result.note) return { ok: false, text: result.note };
      return { ok: true, text: `Sent: ${result.frog ?? 'a frog'}. It should hop in now.` };
    });
  const clear = () =>
    run('clear', async () => {
      const result = await frogBoxClear(guildId);
      if (!result.ok) return { ok: false, text: result.error ?? 'Couldn’t clear the screen.' };
      return {
        ok: true,
        text: result.cleared
          ? 'Cleared. Everyone keeps their frogs.'
          : 'There was nothing to clear.',
      };
    });

  return (
    <section className="n-card" aria-label="Try it on stream">
      <div className="n-card-h">
        <h2 className="n-h2">Try it</h2>
      </div>
      <div className="fr-body">
        <Field
          label="Test with"
          hint="A made-up viewer opens it, with the place, size and volume on this page, saved or not. It’s never in chat or in anyone’s collection, and it works while the frog box is off."
        >
          <span className="flex flex-wrap gap-2">
            <select
              className={`${inputClass} flex-1`}
              style={{ minWidth: 170 }}
              value={frogId ?? ''}
              onChange={(event) =>
                setFrogId(event.target.value ? Number(event.target.value) : null)
              }
            >
              <option value="">Any frog</option>
              <FrogOptions />
            </select>
            <button
              type="button"
              disabled={pending}
              onClick={test}
              className={buttonClass('primary')}
            >
              <Send className="h-4 w-4" aria-hidden />
              {busy === 'test' ? 'Sending…' : 'Send test box'}
            </button>
          </span>
        </Field>
        <div className="flex flex-col items-start gap-2 border-t border-[var(--color-line-soft)] pt-4">
          <button
            type="button"
            disabled={pending}
            onClick={clear}
            className={buttonClass('secondary')}
          >
            <Eraser className="h-4 w-4" aria-hidden />
            {busy === 'clear' ? 'Clearing…' : 'Clear screen'}
          </button>
          <p className="n-hint">
            Takes away what’s playing and every box still in line. Nobody loses a frog: chat names
            the ones that were skipped.
          </p>
        </div>
        <p
          role="status"
          className={`text-sm empty:hidden ${message?.ok ? 'text-[var(--color-success)]' : 'text-[var(--color-warning)]'}`}
        >
          {message?.text}
        </p>
      </div>
    </section>
  );
}

/** The Frogs page's "On stream" tab: the OBS link, how boxes look and sound, and the test. */
export function FrogsStream({
  guildId,
  overlayUrl,
  status,
  value,
  onChange,
}: {
  guildId: string;
  /** The secret overlay address, or null where there's none (previews). */
  overlayUrl: string | null;
  status: FrogOverlayStatus | null;
  value: FrogBox;
  onChange: (change: Partial<FrogBox>) => void;
}) {
  return (
    <div className="n-split">
      <div>
        <section className="n-card" aria-label="The overlay">
          <div className="n-card-h">
            <h2 className="n-h2">The overlay</h2>
          </div>
          <div className="fr-body">
            {status && status.copies > 1 && (
              <p className="fr-warn">
                It’s open in {status.copies} places, and every one of them plays the boxes, sound
                and all. Close the ones you don’t need: a browser tab, or the same source added
                twice in OBS.
              </p>
            )}
            {overlayUrl && (
              <OverlayLinkField
                guildId={guildId}
                purpose="frogs"
                label="OBS browser source"
                value={overlayUrl}
                hint="Add a Browser Source with this address, 1920 × 1080, over your whole canvas. It’s see-through until a box plays. Keep the link secret."
              />
            )}
            <p className="n-hint">
              In OBS, tick “Control audio via OBS” for the sounds, and untick “Shutdown source when
              not visible” so boxes keep their place while you’re on another scene.
            </p>
          </div>
        </section>

        <section className="n-card" aria-label="Look and sound">
          <div className="n-card-h">
            <h2 className="n-h2">Look and sound</h2>
          </div>
          <div className="fr-body">
            <div className="n-field">
              <span className="n-label">Where boxes play</span>
              <div className="n-seg" role="group" aria-label="Where boxes play">
                {FROG_POSITIONS.map((position) => (
                  <button
                    key={position}
                    type="button"
                    aria-pressed={value.position === position}
                    onClick={() => onChange({ position })}
                  >
                    {POSITION_LABELS[position]}
                  </button>
                ))}
              </div>
              <span className="n-hint">
                For boxes and !{value.show.command || 'showfrog'}. A whole collection always plays
                large in the middle, or 24 frogs can’t be read.
              </span>
            </div>
            <div className="fr-fields">
              <Field label="Size (%)" hint={`${FROG_SIZE_MIN} to ${FROG_SIZE_MAX}.`}>
                <NumberInput
                  value={value.size}
                  min={FROG_SIZE_MIN}
                  max={FROG_SIZE_MAX}
                  onChange={(size) => onChange({ size })}
                />
              </Field>
              <Field label="Volume (%)" hint="0 = no sound.">
                <NumberInput
                  value={value.volume}
                  min={0}
                  max={100}
                  onChange={(volume) => onChange({ volume })}
                />
              </Field>
              <Field
                label="Chat’s wait (seconds)"
                hint="After the frog is out, before chat names it. Match your stream’s delay so chat doesn’t spoil it."
              >
                <NumberInput
                  value={value.chatDelay}
                  min={0}
                  max={30}
                  onChange={(chatDelay) => onChange({ chatDelay })}
                />
              </Field>
            </div>
          </div>
        </section>
      </div>
      <div>
        <StreamButtons guildId={guildId} value={value} />
      </div>
    </div>
  );
}
