'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Send } from 'lucide-react';
import { TWITCH_TTS_PET_MAX_CHARS, ttsPetLine, type TwitchChatConfig } from '@refx/shared';
import { sendTtsPetTest } from '../../lib/twitch-tts-actions';
import { cleanPetCommand } from '../../lib/twitch-tts';
import { buttonClass } from '../ui/button';
import { Field, inputClass } from '../ui/form';
import { GlassCard } from '../ui/glass-card';
import { NumberInput, ToggleRow } from './ui';

type Pet = TwitchChatConfig['tts']['pet'];

const SAMPLE =
  'Hello froggo, I love the stream and I hope you are having the best day in the whole pond!';

/**
 * The TTS page's "Stream pet" card: while a message is read out, the bot
 * sends the pet widget's own chat command ("!say …") so the pet shows it.
 * Saved with the rest of the TTS settings; the test uses what's saved.
 */
export function TtsPetCard({
  guildId,
  pet,
  saved,
  onChange,
}: {
  guildId: string;
  /** As edited (not saved yet). */
  pet: Pet;
  saved: Pet;
  onChange: (change: Partial<Pet>) => void;
}) {
  const router = useRouter();
  const [busy, startTest] = useTransition();
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);

  const command = cleanPetCommand(pet.command);
  const fieldsOk =
    /^[a-z0-9_]{1,30}$/.test(command) &&
    Number.isInteger(pet.maxChars) &&
    pet.maxChars >= 10 &&
    pet.maxChars <= TWITCH_TTS_PET_MAX_CHARS;
  const line = fieldsOk ? ttsPetLine(SAMPLE, { command, maxChars: pet.maxChars }) : null;
  const unsaved =
    pet.enabled !== saved.enabled || command !== saved.command || pet.maxChars !== saved.maxChars;

  const test = () =>
    startTest(async () => {
      try {
        setResult(await sendTtsPetTest(guildId));
      } catch {
        setResult({ ok: false, message: 'Couldn’t reach the dashboard. Try again in a moment.' });
      }
      router.refresh();
    });

  return (
    <GlassCard className="flex flex-col gap-4 p-5">
      <h3 className="text-sm font-semibold text-[var(--color-fg)]">Stream pet</h3>
      <ToggleRow
        title="Show messages on the stream pet"
        description="When the overlay starts reading a message, the bot sends your pet’s command to Twitch chat, so the pet shows the words. The whole message is still read aloud."
        checked={pet.enabled}
        onChange={(enabled) =>
          // Switched off, the two fields are hidden: a value that can't be saved would block
          // Save with nothing to fix on screen, so they go back to what's saved.
          onChange(
            enabled || fieldsOk
              ? { enabled }
              : { enabled, command: saved.command, maxChars: saved.maxChars },
          )
        }
      />
      {pet.enabled && (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Pet command" hint="The chat command your pet widget listens for.">
              <input
                className={inputClass}
                value={pet.command}
                maxLength={31}
                placeholder="say"
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => onChange({ command: e.target.value })}
              />
            </Field>
            <Field label="Longest pet text" hint="Characters. Longer messages end in “…” in chat.">
              <NumberInput
                value={pet.maxChars}
                min={10}
                max={TWITCH_TTS_PET_MAX_CHARS}
                onChange={(maxChars) => onChange({ maxChars })}
              />
            </Field>
          </div>
          {line && (
            <p className="text-xs text-[var(--color-fg-muted)] [overflow-wrap:anywhere]">
              In chat a long message looks like:{' '}
              <span className="text-[var(--color-fg-secondary)]">{line}</span>
            </p>
          )}
          <p className="note">
            In the pet widget, let only moderators use {command ? `!${command}` : 'the command'} and
            keep the bot a moderator. Otherwise viewers can type it themselves and skip the word
            filter and the price.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={busy || unsaved}
              onClick={test}
              className={buttonClass('secondary', 'md')}
            >
              <Send className="h-4 w-4" aria-hidden /> {busy ? 'Sending…' : 'Test pet'}
            </button>
            <span className="text-xs text-[var(--color-fg-muted)]">
              {unsaved
                ? 'Save first, then test.'
                : 'Reads a short line in OBS and posts it in Twitch chat, even while offline.'}
            </span>
          </div>
          <p
            role="status"
            className={`text-sm empty:hidden ${result?.ok ? 'text-[var(--color-success)]' : 'text-[var(--color-danger)]'}`}
          >
            {result?.message}
          </p>
        </>
      )}
    </GlassCard>
  );
}
