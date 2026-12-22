'use client';

import { useState, useTransition, type ReactNode } from 'react';
import { X } from 'lucide-react';
import {
  TWITCH_POINTS_DEFAULT_IGNORED,
  TWITCH_POINTS_MAX,
  TWITCH_RAFFLE_MAX_TICKETS,
  twitchChatConfigProblems,
  twitchSlotsReturn,
  type TwitchChatConfig,
} from '@refx/shared';
import { saveTwitchSections, type TwitchSectionValues } from '../../lib/twitch-chat-actions';
import { GlassCard } from '../ui/glass-card';
import { Field, SaveBar, inputClass, type SaveStatus, SaveDock } from '../ui/form';
import { Switch } from '../ui/switch';
import { CheckInEditor, checkInProblem } from './check-in-editor';
import { CopyField, NumberInput, ToggleRow } from './ui';
import { buttonClass } from '../ui/button';

type Points = TwitchChatConfig['points'];
type CheckIn = TwitchChatConfig['checkIn'];
type GameKey = 'gamble' | 'slots' | 'duel' | 'heist';

const LOGIN = /^[a-z0-9_]{1,25}$/;
const GAME_LABELS: Record<GameKey, string> = {
  gamble: 'Gamble',
  slots: 'Slots',
  duel: 'Duel',
  heist: 'Heist',
};

/** Number box that allows decimals (NumberInput is for whole numbers). */
function DecimalInput({
  value,
  onChange,
  min,
  max,
  step = 0.1,
}: {
  value: number;
  onChange: (next: number) => void;
  min: number;
  max: number;
  step?: number;
}) {
  return (
    <input
      type="number"
      className={inputClass}
      value={Number.isFinite(value) ? value : ''}
      min={min}
      max={max}
      step={step}
      onChange={(e) => onChange(e.target.value === '' ? Number.NaN : Number(e.target.value))}
    />
  );
}

function CardTitle({ title, hint }: { title: string; hint?: ReactNode }) {
  return (
    <div>
      <h3 className="text-sm font-semibold text-[var(--color-fg)]">{title}</h3>
      {hint && <p className="text-xs text-[var(--color-fg-muted)]">{hint}</p>}
    </div>
  );
}

function Usage({ items }: { items: string[] }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {items.map((item) => (
        <code
          key={item}
          className="rounded-md border border-[var(--color-line)] bg-[var(--color-surface-raised)] px-1.5 py-0.5 font-mono text-2xs text-[var(--color-fg-secondary)]"
        >
          {item}
        </code>
      ))}
    </div>
  );
}

/** A readable problem before the schema's generic ones. */
function pointsProblem(p: Points): string | null {
  if (!p.name.trim()) return 'Give the points a name.';
  const max = TWITCH_POINTS_MAX;
  const checks: [label: string, value: number, min: number, max: number, decimal?: boolean][] = [
    ['Points per interval', p.perInterval, 0, max],
    ['Interval', p.intervalMinutes, 1, 60],
    ['Active chatter bonus', p.activeBonus, 0, max],
    ['Offline points', p.offlinePerInterval, 0, max],
    ['Subscriber multiplier', p.subMultiplier, 1, 10, true],
    ['Follow bonus', p.followBonus, 0, max],
    ['Sub bonus', p.subBonus, 0, max],
    ['Gifted sub bonus', p.giftBonus, 0, max],
    ['Bits bonus', p.bitsBonus, 0, max],
    ['Raid bonus', p.raidBonus, 0, max],
    ['Gamble win chance', p.gamble.winChance, 1, 50],
    ['Slots 3-of-a-kind multiplier', p.slots.threeMultiplier, 0, 1000, true],
    ['Slots 2-of-a-kind multiplier', p.slots.twoMultiplier, 0, 100, true],
    ['Duel accept time', p.duel.timeout, 10, 600],
    ['Heist join window', p.heist.joinSeconds, 10, 600],
    ['Heist success chance', p.heist.successChance, 1, 99],
    ['Heist payout', p.heist.payout, 1, 100, true],
    ['Raffle length', p.raffle.seconds, 10, 1800],
    ['Most raffle tickets per viewer', p.raffle.maxTickets, 1, TWITCH_RAFFLE_MAX_TICKETS],
  ];
  for (const key of ['gamble', 'slots', 'duel', 'heist'] as const) {
    const game = p[key];
    const label = GAME_LABELS[key];
    checks.push(
      [`${label} min bet`, game.min, 0, max],
      [`${label} max bet`, game.max, 0, max],
      [`${label} cooldown`, game.cooldown, 0, key === 'heist' ? 7200 : 3600],
    );
  }
  for (const [label, value, min, top, decimal] of checks) {
    if (!Number.isFinite(value) || (!decimal && !Number.isInteger(value))) {
      return `${label}: enter a ${decimal ? 'number' : 'whole number'}.`;
    }
    if (value < min || value > top) {
      return `${label}: use ${min.toLocaleString('en-US')} to ${top.toLocaleString('en-US')}.`;
    }
  }
  for (const key of ['gamble', 'slots', 'duel', 'heist'] as const) {
    const game = p[key];
    if (game.max > 0 && game.max < game.min) {
      return `${GAME_LABELS[key]}: the max bet can’t be below the min bet.`;
    }
  }
  if (p.slots.symbols.length < 2) return 'Slots: add at least 2 symbols.';
  if (p.slots.symbols.length > 12) return 'Slots: use at most 12 symbols.';
  return null;
}

const parseSymbols = (text: string) =>
  text
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean);

export function PointsEditor({
  guildId,
  config,
  leaderboardUrl,
}: {
  guildId: string;
  config: TwitchChatConfig;
  leaderboardUrl: string;
}) {
  // Points and the check-in card are two settings sections, but the page has
  // one Save button for both: with two, people pressed the sticky one and lost
  // their check-in edits.
  const [points, setPoints] = useState<Points>(config.points);
  const [checkIn, setCheckIn] = useState<CheckIn>(config.checkIn);
  const [saved, setSaved] = useState({ points: config.points, checkIn: config.checkIn });
  // Kept here so switching off a custom !ribbit (on the check-in card) is
  // reflected when this page checks the settings before saving.
  const [commands, setCommands] = useState(config.commands);
  const [status, setStatus] = useState<SaveStatus>('idle');
  const [error, setError] = useState<string | null>(null);
  const [pending, startSave] = useTransition();
  const [symbolsText, setSymbolsText] = useState(points.slots.symbols.join(' '));
  const [login, setLogin] = useState('');
  const [loginError, setLoginError] = useState<string | null>(null);

  const edited = () => {
    setStatus('idle');
    setError(null);
  };
  const update = (change: (prev: Points) => Points) => {
    setPoints(change);
    edited();
  };
  const updateCheckIn = (change: (prev: CheckIn) => CheckIn) => {
    setCheckIn(change);
    edited();
  };
  const set = <K extends keyof Points>(key: K, next: Points[K]) =>
    update((prev) => ({ ...prev, [key]: next }));

  const pointsDirty = JSON.stringify(points) !== JSON.stringify(saved.points);
  const checkInDirty = JSON.stringify(checkIn) !== JSON.stringify(saved.checkIn);
  const unsaved =
    pointsDirty && checkInDirty
      ? 'Unsaved changes to points and check-ins.'
      : pointsDirty
        ? 'Unsaved changes to points.'
        : checkInDirty
          ? 'Unsaved check-in changes.'
          : null;

  const save = () => {
    const problem =
      pointsProblem(points) ??
      checkInProblem(checkIn) ??
      twitchChatConfigProblems({ ...config, commands, points, checkIn })[0] ??
      null;
    if (problem) {
      setError(problem);
      setStatus('error');
      return;
    }
    // Only what changed, so a section edited elsewhere since isn't put back.
    // Nothing changed: save the points as the old bar did.
    const values: TwitchSectionValues = {};
    if (pointsDirty || !checkInDirty) values.points = points;
    if (checkInDirty) values.checkIn = checkIn;
    startSave(async () => {
      try {
        const result = await saveTwitchSections(guildId, values);
        if (result.ok) setSaved({ points, checkIn });
        setError(result.ok ? null : (result.error ?? 'Could not save.'));
        setStatus(result.ok ? 'saved' : 'error');
      } catch {
        setError('Couldn’t reach the dashboard. Try again in a moment.');
        setStatus('error');
      }
    });
  };
  const patchGame = <K extends GameKey | 'raffle'>(key: K, change: Partial<Points[K]>) =>
    update((prev) => ({ ...prev, [key]: { ...prev[key], ...change } }));

  const currency = points.name.trim() || 'points';

  const addIgnored = () => {
    const names = login
      .toLowerCase()
      .split(/[\s,]+/)
      .map((n) => n.replace(/^@/, ''))
      .filter(Boolean);
    if (names.length === 0) return;
    const bad = names.find((n) => !LOGIN.test(n));
    if (bad) {
      setLoginError(`“${bad}” isn’t a Twitch username.`);
      return;
    }
    const merged = [...new Set([...points.ignored, ...names])];
    if (merged.length > 100) {
      setLoginError('Up to 100 ignored users.');
      return;
    }
    set('ignored', merged);
    setLogin('');
    setLoginError(null);
  };
  const missingBots = TWITCH_POINTS_DEFAULT_IGNORED.filter((n) => !points.ignored.includes(n));

  const gameCard = (
    key: GameKey,
    usage: string[],
    cooldownLabel: string,
    cooldownHint: string,
    extra: ReactNode,
  ) => {
    const game = points[key];
    return (
      <div className="flex flex-col gap-3 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface-sunken)] p-4">
        <div className="flex items-center justify-between gap-3">
          <p
            className={`text-sm font-medium ${game.enabled ? 'text-[var(--color-fg)]' : 'text-[var(--color-fg-muted)]'}`}
          >
            {GAME_LABELS[key]}
          </p>
          <Switch
            checked={game.enabled}
            onChange={(enabled) => patchGame(key, { enabled })}
            label={`Enable ${GAME_LABELS[key]}`}
          />
        </div>
        <Usage items={usage} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Min bet">
            <NumberInput
              value={game.min}
              min={0}
              max={TWITCH_POINTS_MAX}
              onChange={(min) => patchGame(key, { min })}
            />
          </Field>
          <Field label="Max bet" hint="0 = no limit">
            <NumberInput
              value={game.max}
              min={0}
              max={TWITCH_POINTS_MAX}
              onChange={(max) => patchGame(key, { max })}
            />
          </Field>
          <Field label={cooldownLabel} hint={cooldownHint}>
            <NumberInput
              value={game.cooldown}
              min={0}
              max={key === 'heist' ? 7200 : 3600}
              onChange={(cooldown) => patchGame(key, { cooldown })}
            />
          </Field>
          {extra}
        </div>
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-4">
      <GlassCard className="flex flex-col gap-4 p-5">
        <ToggleRow
          title="Loyalty points"
          description="Viewers earn points for watching and chatting, then spend them on mini-games and raffles."
          checked={points.enabled}
          onChange={(enabled) => set('enabled', enabled)}
        />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Currency name" hint="What chat calls them, e.g. “frogcoins”.">
            <input
              className={inputClass}
              value={points.name}
              maxLength={20}
              placeholder="points"
              onChange={(e) => set('name', e.target.value)}
            />
          </Field>
        </div>
      </GlassCard>

      <GlassCard className="flex flex-col gap-4 p-5">
        <CardTitle
          title="Earning"
          hint="While the stream is live, everyone in chat earns points each interval, lurkers included. People who chatted during that interval also get the active bonus."
        />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field label={`${currency} per interval`}>
            <NumberInput
              value={points.perInterval}
              min={0}
              max={TWITCH_POINTS_MAX}
              onChange={(perInterval) => set('perInterval', perInterval)}
            />
          </Field>
          <Field label="Interval (minutes)">
            <NumberInput
              value={points.intervalMinutes}
              min={1}
              max={60}
              onChange={(intervalMinutes) => set('intervalMinutes', intervalMinutes)}
            />
          </Field>
          <Field label="Active chatter bonus" hint="Extra each interval for people who chatted.">
            <NumberInput
              value={points.activeBonus}
              min={0}
              max={TWITCH_POINTS_MAX}
              onChange={(activeBonus) => set('activeBonus', activeBonus)}
            />
          </Field>
          <Field label="Offline points per interval" hint="Earned while offline; 0 = none.">
            <NumberInput
              value={points.offlinePerInterval}
              min={0}
              max={TWITCH_POINTS_MAX}
              onChange={(offlinePerInterval) => set('offlinePerInterval', offlinePerInterval)}
            />
          </Field>
          <Field
            label="Subscriber multiplier"
            hint="Subs’ interval points are multiplied by this (1 = same as everyone)."
          >
            <DecimalInput
              value={points.subMultiplier}
              min={1}
              max={10}
              onChange={(subMultiplier) => set('subMultiplier', subMultiplier)}
            />
          </Field>
        </div>
      </GlassCard>

      <GlassCard className="flex flex-col gap-4 p-5">
        <CardTitle title="Bonuses" hint="One-off rewards on top of watch-time points. 0 = off." />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Follow" hint="Once per viewer, the first time they follow.">
            <NumberInput
              value={points.followBonus}
              min={0}
              max={TWITCH_POINTS_MAX}
              onChange={(followBonus) => set('followBonus', followBonus)}
            />
          </Field>
          <Field label="Sub / resub">
            <NumberInput
              value={points.subBonus}
              min={0}
              max={TWITCH_POINTS_MAX}
              onChange={(subBonus) => set('subBonus', subBonus)}
            />
          </Field>
          <Field label="Per gifted sub" hint="Goes to the gifter.">
            <NumberInput
              value={points.giftBonus}
              min={0}
              max={TWITCH_POINTS_MAX}
              onChange={(giftBonus) => set('giftBonus', giftBonus)}
            />
          </Field>
          <Field label="Per 100 bits">
            <NumberInput
              value={points.bitsBonus}
              min={0}
              max={TWITCH_POINTS_MAX}
              onChange={(bitsBonus) => set('bitsBonus', bitsBonus)}
            />
          </Field>
          <Field label="Raid" hint="Goes to the streamer who raids in.">
            <NumberInput
              value={points.raidBonus}
              min={0}
              max={TWITCH_POINTS_MAX}
              onChange={(raidBonus) => set('raidBonus', raidBonus)}
            />
          </Field>
        </div>
      </GlassCard>

      <CheckInEditor
        guildId={guildId}
        config={config}
        checkIn={checkIn}
        update={updateCheckIn}
        commands={commands}
        onCommandsChange={setCommands}
        pointsEnabled={points.enabled}
        currency={currency}
      />

      <GlassCard className="flex flex-col gap-4 p-5">
        <CardTitle
          title="Ignored users"
          hint="These accounts never earn points and stay off the leaderboard. Add other bots here."
        />
        <div className="flex flex-wrap gap-1.5">
          {points.ignored.length === 0 && (
            <span className="text-sm text-[var(--color-fg-muted)]">Nobody is ignored.</span>
          )}
          {points.ignored.map((name) => (
            <span
              key={name}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--color-line)] bg-[var(--color-surface-raised)] py-0.5 pl-2 pr-1 font-mono text-xs text-[var(--color-fg-secondary)]"
            >
              {name}
              <button
                type="button"
                aria-label={`Stop ignoring ${name}`}
                onClick={() =>
                  set(
                    'ignored',
                    points.ignored.filter((n) => n !== name),
                  )
                }
                className="rounded p-0.5 text-[var(--color-fg-muted)] hover:text-[var(--color-danger)]"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            className={`${inputClass} max-w-xs font-mono`}
            value={login}
            placeholder="username"
            onChange={(e) => {
              setLogin(e.target.value);
              setLoginError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                addIgnored();
              }
            }}
          />
          <button type="button" onClick={addIgnored} className={buttonClass('secondary', 'md')}>
            Add
          </button>
          {missingBots.length > 0 && (
            <button
              type="button"
              onClick={() => set('ignored', [...points.ignored, ...missingBots].slice(0, 100))}
              className="text-xs text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]"
            >
              Add common bots ({missingBots.length})
            </button>
          )}
        </div>
        {loginError && <p className="text-sm text-[var(--color-danger)]">{loginError}</p>}
      </GlassCard>

      <GlassCard className="flex flex-col gap-4 p-5">
        <CardTitle
          title="Mini-games"
          hint={`Each game is also listed on Default Commands. Gamble and heist bets accept a number, “all” or a percentage of the player’s ${currency}.`}
        />
        <div className="grid gap-3 lg:grid-cols-2">
          {gameCard(
            'gamble',
            ['!gamble 100', '!gamble all', '!gamble 50%'],
            'Cooldown (seconds)',
            'Per person.',
            <Field
              label="Win chance (%)"
              hint="A win doubles the bet. Up to 50, so gambling can’t print points."
            >
              <NumberInput
                value={points.gamble.winChance}
                min={1}
                max={50}
                onChange={(winChance) => patchGame('gamble', { winChance })}
              />
            </Field>,
          )}
          {gameCard(
            'slots',
            ['!slots 50'],
            'Cooldown (seconds)',
            'Per person.',
            <>
              <Field label="3 of a kind pays" hint="Bet × this.">
                <DecimalInput
                  value={points.slots.threeMultiplier}
                  min={0}
                  max={1000}
                  onChange={(threeMultiplier) => patchGame('slots', { threeMultiplier })}
                />
              </Field>
              <Field label="2 of a kind pays" hint="Bet × this; 0 = loses.">
                <DecimalInput
                  value={points.slots.twoMultiplier}
                  min={0}
                  max={100}
                  onChange={(twoMultiplier) => patchGame('slots', { twoMultiplier })}
                />
              </Field>
              <div className="sm:col-span-2">
                <Field
                  label="Reel symbols"
                  hint={`2 to 12 different emoji, separated by spaces or commas. Fewer symbols = more matches. Pays back ${Math.round(twitchSlotsReturn(points.slots) * 100)}% of bets on average (must stay at or under 100%).`}
                >
                  <input
                    className={inputClass}
                    value={symbolsText}
                    onChange={(e) => {
                      setSymbolsText(e.target.value);
                      patchGame('slots', { symbols: parseSymbols(e.target.value) });
                    }}
                  />
                </Field>
              </div>
            </>,
          )}
          {gameCard(
            'duel',
            ['!duel @user 100', '!accept', '!deny'],
            'Cooldown (seconds)',
            'Per person.',
            <Field label="Time to accept (seconds)">
              <NumberInput
                value={points.duel.timeout}
                min={10}
                max={600}
                onChange={(timeout) => patchGame('duel', { timeout })}
              />
            </Field>,
          )}
          {gameCard(
            'heist',
            ['!heist 100', '!heist all'],
            'Cooldown (seconds)',
            'Between heists, for the whole channel.',
            <>
              <Field label="Join window (seconds)" hint="How long chat has to join in.">
                <NumberInput
                  value={points.heist.joinSeconds}
                  min={10}
                  max={600}
                  onChange={(joinSeconds) => patchGame('heist', { joinSeconds })}
                />
              </Field>
              <Field label="Success chance (%)" hint="Rolled for each crew member.">
                <NumberInput
                  value={points.heist.successChance}
                  min={1}
                  max={99}
                  onChange={(successChance) => patchGame('heist', { successChance })}
                />
              </Field>
              <Field
                label="Payout"
                hint={`Bet × this for those who get away. Chance × payout must stay at or under 1 (now ${((points.heist.successChance / 100) * points.heist.payout).toFixed(2)}).`}
              >
                <DecimalInput
                  value={points.heist.payout}
                  min={1}
                  max={100}
                  onChange={(payout) => patchGame('heist', { payout })}
                />
              </Field>
            </>,
          )}
        </div>
      </GlassCard>

      <GlassCard className="flex flex-col gap-4 p-5">
        <CardTitle
          title="Raffles"
          hint={
            points.raffle.mode === 'tickets'
              ? `A mod starts a raffle with a ticket price; viewers buy tickets with their ${currency} and the winner takes the whole pot. More tickets, better odds. Cancelling (or a bot restart) refunds every ticket.`
              : `A mod starts a raffle for a prize of ${currency}; viewers type !join for free and one random entrant wins.`
          }
        />
        <Usage
          items={
            points.raffle.mode === 'tickets'
              ? [
                  '!raffle 50 [5m]',
                  '!join · !join 5 · !join max',
                  '!raffle end',
                  '!raffle cancel',
                  '!raffle free 1000',
                ]
              : [
                  '!raffle 1000 [5m]',
                  '!join',
                  '!raffle end',
                  '!raffle cancel',
                  '!raffle tickets 50',
                ]
          }
        />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field
            label="!raffle <amount> starts"
            hint="The other kind is always !raffle free … or !raffle tickets …."
          >
            <select
              className={inputClass}
              value={points.raffle.mode}
              onChange={(e) =>
                patchGame('raffle', { mode: e.target.value === 'free' ? 'free' : 'tickets' })
              }
            >
              <option value="tickets">A ticket pot (viewers pay in)</option>
              <option value="free">A free raffle for a prize</option>
            </select>
          </Field>
          <Field label="Most tickets per viewer" hint="In a ticket pot.">
            <NumberInput
              value={points.raffle.maxTickets}
              min={1}
              max={TWITCH_RAFFLE_MAX_TICKETS}
              onChange={(maxTickets) => patchGame('raffle', { maxTickets })}
            />
          </Field>
          <Field
            label="Open for (seconds)"
            hint="When no time is given. !raffle end draws early; !raffle cancel stops it with no winner."
          >
            <NumberInput
              value={points.raffle.seconds}
              min={10}
              max={1800}
              onChange={(seconds) => patchGame('raffle', { seconds })}
            />
          </Field>
        </div>
      </GlassCard>

      <GlassCard className="flex flex-col gap-4 p-5">
        <ToggleRow
          title="Public leaderboard"
          description="A page anyone can open, showing the top 100 by points or watch time. !top links to it."
          checked={points.publicLeaderboard}
          onChange={(publicLeaderboard) => set('publicLeaderboard', publicLeaderboard)}
        />
        {points.publicLeaderboard && (
          <CopyField
            label="Leaderboard link"
            value={leaderboardUrl}
            hint={
              !config.channel
                ? 'Shows as private until the Twitch channel is set on the Overview page.'
                : points.enabled
                  ? 'Safe to share. It updates live.'
                  : 'Shows as private until loyalty points are turned on and saved.'
            }
          />
        )}
      </GlassCard>

      <SaveDock>
        <div className="flex flex-col gap-2 pt-1">
          {error && <p className="text-sm text-[var(--color-danger)]">{error}</p>}
          {unsaved && status !== 'error' && !pending && (
            <p className="text-xs text-[var(--color-warning)]">{unsaved}</p>
          )}
          <SaveBar pending={pending} status={status} onSave={save} />
        </div>
      </SaveDock>
    </div>
  );
}
