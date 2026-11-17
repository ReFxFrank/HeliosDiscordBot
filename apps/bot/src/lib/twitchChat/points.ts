import { TWITCH_POINTS_MAX, type TwitchChatConfig } from '@refx/shared';

/**
 * Pure helpers for loyalty points: bet parsing, the mini-game maths and the
 * per-interval award. The service and chat commands do the I/O.
 */

export type PointsConfig = TwitchChatConfig['points'];

/** "1,234" */
export function formatPoints(value: number): string {
  return Math.trunc(value).toLocaleString('en-US');
}

/** "12h 05m", "45m", "0m". */
export function formatWatchTime(seconds: number): string {
  const minutes = Math.floor(Math.max(0, seconds) / 60);
  const hours = Math.floor(minutes / 60);
  if (hours === 0) return `${minutes}m`;
  return `${hours.toLocaleString('en-US')}h ${String(minutes % 60).padStart(2, '0')}m`;
}

/**
 * What someone typed as a bet: "100", "1,000", "2.5k", "1m", "all", "50%".
 * Null when it isn't an amount. Percentages and "all" use `balance`.
 */
export function parseAmount(raw: string | undefined, balance: number): number | null {
  const text = (raw ?? '').trim().toLowerCase().replace(/,/g, '');
  if (!text) return null;
  if (text === 'all' || text === 'allin' || text === 'max') return Math.max(0, Math.floor(balance));
  const percent = text.match(/^(\d{1,3}(?:\.\d+)?)%$/);
  if (percent?.[1]) {
    const share = Number(percent[1]);
    if (share <= 0 || share > 100) return null;
    return Math.floor((Math.max(0, balance) * share) / 100);
  }
  const plain = text.match(/^(\d+(?:\.\d+)?)([km]?)$/);
  if (!plain?.[1]) return null;
  const scale = plain[2] === 'k' ? 1_000 : plain[2] === 'm' ? 1_000_000 : 1;
  const value = Math.floor(Number(plain[1]) * scale);
  if (!Number.isFinite(value) || value > TWITCH_POINTS_MAX) return null;
  return value;
}

/**
 * Why a bet can't be placed, or null when it can. `maxPayout` is the most
 * the bet can pay back; a bet that could push the balance past the cap is
 * refused rather than paid short.
 */
export function betProblem(
  bet: number,
  balance: number,
  limits: { min: number; max: number },
  name: string,
  maxPayout = 0,
): string | null {
  if (bet <= 0) return `You need some ${name} to bet.`;
  if (bet < limits.min) return `The smallest bet is ${formatPoints(limits.min)} ${name}.`;
  if (limits.max > 0 && bet > limits.max) {
    return `The biggest bet is ${formatPoints(limits.max)} ${name}.`;
  }
  if (bet > balance) return `You only have ${formatPoints(balance)} ${name}.`;
  if (balance - bet + maxPayout > TWITCH_POINTS_MAX) {
    return `That could win you more than the ${formatPoints(TWITCH_POINTS_MAX)} ${name} limit.`;
  }
  return null;
}

/** True with `percent`% probability. */
export function chance(percent: number, random: () => number = Math.random): boolean {
  return random() * 100 < percent;
}

export interface SlotsSpin {
  reels: [string, string, string];
  /** How many reels match (1 = none, 2, or 3). */
  match: 1 | 2 | 3;
  /** Total paid back (0 when nothing matched). */
  payout: number;
}

export function spinSlots(
  bet: number,
  config: Pick<PointsConfig['slots'], 'symbols' | 'threeMultiplier' | 'twoMultiplier'>,
  random: () => number = Math.random,
): SlotsSpin {
  const pick = () => config.symbols[Math.floor(random() * config.symbols.length)] ?? '❓';
  const reels: [string, string, string] = [pick(), pick(), pick()];
  const [a, b, c] = reels;
  const match = a === b && b === c ? 3 : a === b || b === c || a === c ? 2 : 1;
  const multiplier = match === 3 ? config.threeMultiplier : match === 2 ? config.twoMultiplier : 0;
  return { reels, match, payout: Math.min(Math.floor(bet * multiplier), TWITCH_POINTS_MAX) };
}

/** Uniformly pick one item. */
export function pickOne<T>(items: readonly T[], random: () => number = Math.random): T | null {
  if (items.length === 0) return null;
  return items[Math.floor(random() * items.length)] ?? null;
}

export interface HeistCrew {
  id: string;
  name: string;
  bet: number;
}

/** Who got away with what. Each member rolls on their own. */
export function runHeist<T extends HeistCrew>(
  crew: readonly T[],
  config: Pick<PointsConfig['heist'], 'successChance' | 'payout'>,
  random: () => number = Math.random,
): { winners: (T & { payout: number })[]; caught: T[] } {
  const winners: (T & { payout: number })[] = [];
  const caught: T[] = [];
  for (const member of crew) {
    if (chance(config.successChance, random)) {
      winners.push({
        ...member,
        payout: Math.min(Math.floor(member.bet * config.payout), TWITCH_POINTS_MAX),
      });
    } else {
      caught.push(member);
    }
  }
  return { winners, caught };
}

/**
 * Points one viewer earns for an interval. Subscribers' base points are
 * multiplied; the active-chatter bonus only applies while live.
 */
export function intervalPoints(
  config: Pick<
    PointsConfig,
    'perInterval' | 'offlinePerInterval' | 'activeBonus' | 'subMultiplier'
  >,
  viewer: { live: boolean; active: boolean; subscriber: boolean },
): number {
  const base = viewer.live ? config.perInterval : config.offlinePerInterval;
  const multiplied = viewer.subscriber ? Math.floor(base * config.subMultiplier) : base;
  const bonus = viewer.live && viewer.active ? config.activeBonus : 0;
  return Math.min(multiplied + bonus, TWITCH_POINTS_MAX);
}

/** Join names for one chat line, keeping under `limit` characters. */
export function joinNames(names: readonly string[], limit = 300): string {
  let out = '';
  let shown = 0;
  for (const name of names) {
    const next = out ? `${out}, ${name}` : name;
    if (next.length > limit) break;
    out = next;
    shown++;
  }
  const rest = names.length - shown;
  return rest > 0 ? `${out} and ${rest} more` : out;
}
