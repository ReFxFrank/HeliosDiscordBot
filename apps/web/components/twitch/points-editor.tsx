'use client';

import { useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import {
  TWITCH_POINTS_DEFAULT_IGNORED,
  TWITCH_POINTS_MAX,
  twitchChatConfigProblems,
  twitchSlotsReturn,
  type TwitchChatConfig,
} from '@refx/shared';
import { GlassCard } from '../ui/glass-card';
import { Field, inputClass } from '../ui/form';
import { Switch } from '../ui/switch';
import { CopyField, NumberInput, ToggleRow, useSection } from './ui';

type Points = TwitchChatConfig['points'];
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
      <h3 className="text-sm font-semibold text-white/90">{title}</h3>
      {hint && <p className="text-xs text-white/50">{hint}</p>}
    </div>
  );
}

function Usage({ items }: { items: string[] }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {items.map((item) => (
        <code
          key={item}
          className="rounded-md border border-white/10 bg-white/[0.04] px-1.5 py-0.5 font-mono text-[11px] text-white/65"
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
  const {
    value: points,
    update,
    bar,
  } = useSection(
    guildId,
    'points',
    config.points,
    (next) =>
      pointsProblem(next) ?? twitchChatConfigProblems({ ...config, points: next })[0] ?? null,
  );
  const [symbolsText, setSymbolsText] = useState(points.slots.symbols.join(' '));
  const [login, setLogin] = useState('');
  const [loginError, setLoginError] = useState<string | null>(null);

  const set = <K extends keyof Points>(key: K, next: Points[K]) =>
    update((prev) => ({ ...prev, [key]: next }));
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
      <div className="flex flex-col gap-3 rounded-lg border border-white/10 bg-white/[0.02] p-4">
        <div className="flex items-center justify-between gap-3">
          <p className={`text-sm font-medium ${game.enabled ? 'text-white/90' : 'text-white/45'}`}>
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

      <GlassCard className="flex flex-col gap-4 p-5">
        <CardTitle
          title="Ignored users"
          hint="These accounts never earn points and stay off the leaderboard. Add other bots here."
        />
        <div className="flex flex-wrap gap-1.5">
          {points.ignored.length === 0 && (
            <span className="text-sm text-white/45">Nobody is ignored.</span>
          )}
          {points.ignored.map((name) => (
            <span
              key={name}
              className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-white/[0.04] py-0.5 pl-2 pr-1 font-mono text-xs text-white/75"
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
                className="rounded p-0.5 text-white/40 hover:text-[var(--color-danger)]"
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
          <button
            type="button"
            onClick={addIgnored}
            className="rounded-lg border border-white/10 px-3 py-2 text-sm text-white/75 hover:text-white"
          >
            Add
          </button>
          {missingBots.length > 0 && (
            <button
              type="button"
              onClick={() => set('ignored', [...points.ignored, ...missingBots].slice(0, 100))}
              className="text-xs text-white/50 hover:text-white"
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
          hint={`A mod starts a raffle for some ${currency}; viewers type !join and one random entrant wins.`}
        />
        <Usage items={['!raffle 1000 [seconds]', '!raffle end', '!raffle cancel', '!join']} />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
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

      <GlassCard className="sticky bottom-4 z-10 p-4">{bar}</GlassCard>
    </div>
  );
}
