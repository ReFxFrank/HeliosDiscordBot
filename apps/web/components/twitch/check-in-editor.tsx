'use client';

import { useState, useTransition } from 'react';
import Link from 'next/link';
import { Loader2, Volume2 } from 'lucide-react';
import {
  TWITCH_CHECKIN_MAX_STREAK_CAP,
  TWITCH_POINTS_MAX,
  twitchCheckInReward,
  type TwitchChatConfig,
  type TwitchCheckInConfig,
} from '@refx/shared';
import { checkInTestSound } from '../../lib/twitch-bonk-actions';
import { switchOffTwitchCommands } from '../../lib/twitch-chat-actions';
import { Art } from '../pond/art';
import { Switch } from '../ui/switch';
import { Field, inputClass } from '../ui/form';
import { buttonClass } from '../ui/button';
import { BonkSoundPicker, type BonkSoundContext } from './bonk-sounds-editor';
import { checkInNames, checkInProblem, checkInShownName } from './check-in-form';
import { AliasInput, NumberInput, ToggleRow } from './ui';
import { useDashboardPath } from '../dashboard-links';

type CheckIn = TwitchCheckInConfig;
type Tone = 'good' | 'warn' | 'bad';

const TONE_TEXT: Record<Tone, string> = {
  good: 'text-[var(--color-success)]',
  warn: 'text-[var(--color-warning)]',
  bad: 'text-[var(--color-danger)]',
};

/** A custom command's response, cut short enough to quote in a sentence. */
function shortResponse(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > 70 ? `${flat.slice(0, 69).trimEnd()}…` : flat;
}

/**
 * The Points page's check-in card: its command (!ribbit unless changed). Once per stream a viewer checks in,
 * a ribbit plays through the Bonk overlay and they get points (more for a
 * streak of streams in a row). The Points page holds the value and saves it
 * with the points settings from its one Save button, so edits here can't be
 * lost by pressing the "wrong" Save.
 */
export function CheckInEditor({
  guildId,
  config,
  checkIn,
  update,
  commands,
  onCommandsChange,
  pointsEnabled,
  currency,
  takenProblem,
}: {
  guildId: string;
  config: TwitchChatConfig;
  checkIn: CheckIn;
  update: (change: (prev: CheckIn) => CheckIn) => void;
  /** Custom commands as saved (updated after switching one off here). */
  commands: TwitchChatConfig['commands'];
  onCommandsChange: (commands: TwitchChatConfig['commands']) => void;
  /** Whether loyalty points are on (as edited, saved or not). */
  pointsEnabled: boolean;
  currency: string;
  /** Why the command's name can't be used (something else here has it), or null. */
  takenProblem: string | null;
}) {
  const dash = useDashboardPath();
  const [picked, setPicked] = useState(3);
  const [testing, startTest] = useTransition();
  const [test, setTest] = useState<{ tone: Tone; message: string } | null>(null);
  const [switching, startSwitch] = useTransition();
  const [switchResult, setSwitchResult] = useState<{ tone: Tone; message: string } | null>(null);

  const set = <K extends keyof CheckIn>(key: K, next: CheckIn[K]) =>
    update((prev) => ({ ...prev, [key]: next }));

  const name = checkInShownName(checkIn);
  const names = checkInNames(checkIn);
  // A switched-on custom command with one of the names would fight the check-in
  // for it, so saving is refused until it's off. Only matters while the default is on.
  const clashing =
    checkIn.enabled && config.defaults.checkin.enabled
      ? commands.filter((c) => c.enabled && [c.name, ...c.aliases].some((n) => names.includes(n)))
      : [];
  const clashNames = names.filter((n) =>
    clashing.some((c) => c.name === n || c.aliases.includes(n)),
  );
  const clashText = clashNames.map((n) => `!${n}`).join(', ');
  const [onlyClash] = clashing;
  const switchLabel =
    clashing.length === 1 && onlyClash
      ? `Switch off my custom !${onlyClash.name}`
      : 'Switch off these custom commands';

  const switchOff = () =>
    startSwitch(async () => {
      setSwitchResult(null);
      try {
        const result = await switchOffTwitchCommands(guildId, names);
        if (result.ok && result.commands) {
          onCommandsChange(result.commands);
          setSwitchResult({
            tone: 'good',
            message: 'Switched off. Now save your changes.',
          });
        } else {
          setSwitchResult({
            tone: 'bad',
            message: result.error ?? 'That command couldn’t be switched off.',
          });
        }
      } catch {
        setSwitchResult({
          tone: 'bad',
          message: 'Couldn’t reach the dashboard. Try again in a moment.',
        });
      }
    });

  // Uploads are managed on the Bonk page; previews play them like the overlay.
  const context: BonkSoundContext = {
    sounds: config.bonk.sounds,
    defaultSound: config.bonk.defaultSound,
    volume: Number.isFinite(checkIn.volume) ? checkIn.volume : 0,
    varyPitch: false,
  };
  // "default" (Bonk's default hit sound) is accepted but not offered: show what it plays.
  const shownSound = checkIn.sound === 'default' ? config.bonk.defaultSound : checkIn.sound;

  const numbersOk = checkInProblem(checkIn) === null;
  const example = numbersOk ? twitchCheckInReward(checkIn, 3) : null;
  const most = numbersOk ? twitchCheckInReward(checkIn, checkIn.streakCap + 1) : null;
  const fmt = (n: number) => n.toLocaleString('en-US');

  const runTest = () =>
    startTest(async () => {
      setTest(null);
      try {
        const result = await checkInTestSound(guildId, shownSound, checkIn.volume);
        setTest(
          result.ok
            ? {
                tone: result.note ? 'warn' : 'good',
                message: result.note ?? 'Sent. It should play on the overlay within a second.',
              }
            : { tone: 'bad', message: result.error ?? 'The test couldn’t be sent.' },
        );
      } catch {
        setTest({ tone: 'bad', message: 'Couldn’t reach the dashboard. Try again in a moment.' });
      }
    });

  // One lily pad per stream in a row, up to where the bonus stops growing.
  const pads = numbersOk ? Math.min(12, checkIn.streakCap + 1) : 0;
  const frogOn = Math.min(picked, pads);

  return (
    <section className="n-card" aria-label="Check-in">
      <div className="n-card-h">
        <h2 className="n-h2">Check-in with !{name}</h2>
        <button
          type="button"
          onClick={runTest}
          disabled={testing || shownSound === 'none' || checkIn.volume === 0}
          title={
            shownSound === 'none'
              ? 'The sound is set to “No sound”.'
              : checkIn.volume === 0
                ? 'Volume is 0%, so this is silent.'
                : 'Plays the sound on the Bonk overlay in OBS.'
          }
          className={buttonClass('secondary', 'sm')}
        >
          {testing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Volume2 className="h-4 w-4" />}
          Play on stream
        </button>
        <Switch
          checked={checkIn.enabled}
          onChange={(enabled) => set('enabled', enabled)}
          label={`Check-in (!${name})`}
        />
      </div>
      <div className="pts-body">
        {test && (
          <p role="status" className={`text-xs ${TONE_TEXT[test.tone]}`}>
            {test.message}
          </p>
        )}
        <p className="n-hint">
          Once per stream, each viewer can check in: a sound plays on stream and they get {currency}
          , with a bonus for coming back stream after stream.
        </p>
        <div className="pts-fields">
          <Field label="Command" hint="What viewers type, without the !">
            <input
              className={`${inputClass} font-mono`}
              value={checkIn.command}
              maxLength={31}
              placeholder="ribbit"
              onChange={(e) => set('command', e.target.value.replace(/\s+/g, ''))}
            />
          </Field>
          <Field
            label="Other names"
            hint="Up to 5, separated by spaces. Keep an old name here and it still works."
          >
            <AliasInput
              value={checkIn.aliases}
              placeholder="daily checkin"
              onChange={(aliases) => set('aliases', aliases)}
            />
          </Field>
        </div>
        {takenProblem && (
          <p role="alert" className={`text-xs ${TONE_TEXT.bad}`}>
            {takenProblem}
          </p>
        )}
        {clashing.length > 0 && (
          <div
            role="alert"
            className="flex flex-col gap-2 rounded-lg border border-[var(--color-warning)]/40 bg-[var(--color-warning)]/10 p-3"
          >
            <p className="text-sm text-[var(--color-fg)]">
              {clashing.length === 1 && onlyClash ? (
                <>
                  You already have a custom <code className="font-mono">!{onlyClash.name}</code>{' '}
                  {!names.includes(onlyClash.name) && (
                    <>
                      (also answers <code className="font-mono">{clashText}</code>){' '}
                    </>
                  )}
                  command that says “{shortResponse(onlyClash.response)}”.
                </>
              ) : (
                <>
                  These custom commands also answer <code className="font-mono">{clashText}</code>:{' '}
                  {clashing.map((c) => `!${c.name}`).join(', ')}.
                </>
              )}{' '}
              Chat can only use {clashText} for one thing, so pick another name here or switch{' '}
              {clashing.length === 1 ? 'that command' : 'those commands'} off: check-ins can’t be
              saved while {clashing.length === 1 ? 'it’s' : 'they’re'} on.
            </p>
            <p className="text-xs text-[var(--color-fg-muted)]">
              Switching {clashing.length === 1 ? 'it' : 'them'} off doesn’t delete anything. You can
              switch {clashing.length === 1 ? 'it' : 'them'} back on under{' '}
              <Link
                href={dash(guildId, '/twitch/commands')}
                className="text-[var(--color-fg-secondary)] underline-offset-2 hover:underline"
              >
                Commands
              </Link>{' '}
              later, but {clashing.length === 1 ? 'it' : 'each'} would need a new name first.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={switchOff}
                disabled={switching}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--color-warning)]/50 px-3 py-1.5 text-sm text-[var(--color-fg)] hover:bg-[var(--color-surface-raised)] disabled:opacity-50"
              >
                {switching && <Loader2 className="h-4 w-4 animate-spin" />}
                {switchLabel}
              </button>
              {switchResult?.tone === 'bad' && (
                <p role="status" className={`text-xs ${TONE_TEXT.bad}`}>
                  {switchResult.message}
                </p>
              )}
            </div>
          </div>
        )}
        {clashing.length === 0 && switchResult?.tone === 'good' && (
          <p role="status" className={`text-xs ${TONE_TEXT.good}`}>
            {switchResult.message}
          </p>
        )}
        {pads > 0 && (
          <div className="pts-walk" role="group" aria-label="What a streak pays">
            {Array.from({ length: pads }, (_, i) => i + 1).map((streak) => (
              <button
                key={streak}
                type="button"
                className="pts-step"
                aria-pressed={streak === frogOn}
                aria-label={`${streak} ${streak === 1 ? 'stream' : 'streams'} in a row pays ${fmt(twitchCheckInReward(checkIn, streak))}`}
                onClick={() => setPicked(streak)}
              >
                <span className="pts-seat" aria-hidden>
                  {streak === frogOn && (
                    <span key={frogOn} className="pts-frog">
                      <Art n="frog" mood="happy" w={42} />
                    </span>
                  )}
                  <Art n="pad" tone="dark" w={72} />
                </span>
                {fmt(twitchCheckInReward(checkIn, streak))}
                <small>{streak === 1 ? 'first' : streak}</small>
              </button>
            ))}
          </div>
        )}
        {example !== null && most !== null && (checkIn.reward > 0 || checkIn.streakBonus > 0) && (
          <p className="text-sm text-[var(--color-fg-secondary)]">
            A first check-in gives {fmt(checkIn.reward)} {currency}; 3 streams in a row gives{' '}
            {fmt(example)}; the most is {fmt(most)}. Missing a stream starts the streak again.
          </p>
        )}
        <div className="pts-fields">
          <Field label={`${currency} per check-in`} hint="0 = none.">
            <NumberInput
              value={checkIn.reward}
              min={0}
              max={TWITCH_POINTS_MAX}
              onChange={(reward) => set('reward', reward)}
            />
          </Field>
          <Field label="Streak bonus" hint="Extra per stream in a row after the first; 0 = none.">
            <NumberInput
              value={checkIn.streakBonus}
              min={0}
              max={TWITCH_POINTS_MAX}
              onChange={(streakBonus) => set('streakBonus', streakBonus)}
            />
          </Field>
          <Field
            label="Most streams that add the bonus"
            hint={`1 to ${TWITCH_CHECKIN_MAX_STREAK_CAP}. After that the bonus stops growing.`}
          >
            <NumberInput
              value={checkIn.streakCap}
              min={1}
              max={TWITCH_CHECKIN_MAX_STREAK_CAP}
              onChange={(streakCap) => set('streakCap', streakCap)}
            />
          </Field>
        </div>
        <div className="pts-fields">
          <Field label="Sound" hint="Upload your own sounds on the Bonk page.">
            <BonkSoundPicker
              label="Check-in sound"
              value={shownSound}
              forItem={false}
              context={context}
              onChange={(next) =>
                set('sound', next === 'default' ? config.bonk.defaultSound : next)
              }
            />
          </Field>
          <Field label="Volume" hint="Used instead of the Bonk volume.">
            <div className="flex items-center gap-3">
              <input
                type="range"
                aria-label="Check-in volume"
                className="min-w-0 flex-1 accent-[var(--color-accent)]"
                min={0}
                max={100}
                step={1}
                value={Number.isFinite(checkIn.volume) ? checkIn.volume : 80}
                onChange={(e) => set('volume', Number(e.target.value))}
              />
              <span className="w-11 shrink-0 text-right text-sm tabular-nums text-[var(--color-fg-secondary)]">
                {Number.isFinite(checkIn.volume) ? `${checkIn.volume}%` : '–'}
              </span>
            </div>
          </Field>
        </div>
        <ToggleRow
          title="Reply in chat"
          description={`Answers each check-in with the viewer’s streak${pointsEnabled ? ` and their new ${currency} balance` : ''}.`}
          checked={checkIn.reply}
          onChange={(reply) => set('reply', reply)}
        />

        <p className="text-xs text-[var(--color-fg-muted)]">
          Viewers type !{name} once per stream. The sound plays through the Bonk overlay in OBS
          (Twitch → Bonk → Setup), even while Bonk itself is off. Turn the command off or change who
          can use it on{' '}
          <Link
            href={dash(guildId, '/twitch/defaults')}
            className="text-[var(--color-fg-secondary)] underline-offset-2 hover:underline"
          >
            Default Commands
          </Link>
          .
        </p>
        {!pointsEnabled && (
          <p className="text-xs text-[var(--color-warning)]">
            Loyalty points are off, so check-ins give no {currency} for now. The sound and the chat
            reply still work.
          </p>
        )}

        <p className="n-hint">
          Check-in settings save with the Save button at the bottom of the page.
        </p>
      </div>
    </section>
  );
}
