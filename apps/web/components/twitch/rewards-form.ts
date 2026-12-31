import {
  REWARD_ALERT_DEFAULT_COLOR,
  REWARD_ALERT_SECONDS_MAX,
  REWARD_ALERT_NO_SOUND,
  REWARD_ALERT_SECONDS_MIN,
  REWARD_ALERT_SOUND_VOLUME_DEFAULT,
  TWITCH_REWARDS_MAX,
  TWITCH_REWARD_COOLDOWN_MAX,
  TWITCH_REWARD_DEFAULT_MESSAGE,
  TWITCH_REWARD_LIMIT_MAX,
  TWITCH_REWARD_VIP_DISCOUNT_MAX,
  TWITCH_POINTS_MAX,
  renderRewardMessage,
  rewardPrice,
  twitchChatConfigSchema,
  viewerSiteOpen,
  webRewards,
  type TwitchChatConfig,
  type TwitchReward,
  type TwitchRewardPricing,
  type TwitchRewardsConfig,
} from '@refx/shared';

/**
 * Pure helpers for the Rewards page (the bot's own redeemables, paid with
 * loyalty points): new and copied rewards, reordering, the summary line, the
 * announcement preview, and tidying before saving.
 */

export type Rewards = TwitchRewardsConfig;
export type Reward = TwitchReward;

/** A new reward to fill in. */
export const blankReward = (id: string): Reward => ({
  id,
  enabled: true,
  title: '',
  command: '',
  aliases: [],
  description: '',
  cost: 100,
  discounts: true,
  input: 'none',
  inputHint: '',
  message: TWITCH_REWARD_DEFAULT_MESSAGE,
  cooldown: 0,
  userCooldown: 0,
  perStream: 0,
  perUserPerStream: 0,
  whenLive: true,
  whenOffline: false,
  skipQueue: false,
  allowWeb: false,
  color: REWARD_ALERT_DEFAULT_COLOR,
  icon: '',
  sound: '',
  soundVolume: REWARD_ALERT_SOUND_VOLUME_DEFAULT,
});

/** Every command name and alias the rewards use. */
function usedNames(rewards: readonly Reward[]): Set<string> {
  const names = new Set<string>();
  for (const reward of rewards) {
    for (const name of [reward.command, ...reward.aliases]) if (name) names.add(name);
  }
  return names;
}

/**
 * A copy of a reward with a new id, "(copy)" on the name and a command that
 * isn't taken yet ("hydrate" → "hydrate2"). Aliases aren't copied (they'd clash).
 */
export function duplicateReward(reward: Reward, rewards: readonly Reward[], id: string): Reward {
  const taken = usedNames(rewards);
  const base = (reward.command || 'reward').replace(/\d+$/, '').slice(0, 27) || 'reward';
  let n = 2;
  while (taken.has(`${base}${n}`)) n++;
  const title = `${reward.title} (copy)`;
  return {
    ...reward,
    id,
    title:
      Array.from(title).length > 45
        ? Array.from(reward.title).slice(0, 38).join('') + ' (copy)'
        : title,
    command: `${base}${n}`,
    aliases: [],
  };
}

/** Move the reward at `index` one place up (-1) or down (+1); unchanged at the ends. */
export function moveReward<T>(list: readonly T[], index: number, by: -1 | 1): T[] {
  const to = index + by;
  if (index < 0 || index >= list.length || to < 0 || to >= list.length) return [...list];
  const next = [...list];
  const [item] = next.splice(index, 1);
  next.splice(to, 0, item as T);
  return next;
}

/** "45s", "5m", "1h 30m", "2d". */
export function durationLabel(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return 'none';
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) {
    const rest = seconds % 60;
    return rest ? `${Math.floor(seconds / 60)}m ${rest}s` : `${seconds / 60}m`;
  }
  if (seconds < 86_400) {
    const minutes = Math.floor((seconds % 3600) / 60);
    return `${Math.floor(seconds / 3600)}h${minutes ? ` ${minutes}m` : ''}`;
  }
  const hours = Math.floor((seconds % 86_400) / 3600);
  return `${Math.floor(seconds / 86_400)}d${hours ? ` ${hours}h` : ''}`;
}

/** The units a cooldown can be typed in, as seconds each. */
export const DURATION_UNITS = [
  { unit: 's', label: 'seconds', seconds: 1 },
  { unit: 'm', label: 'minutes', seconds: 60 },
  { unit: 'h', label: 'hours', seconds: 3600 },
] as const;
export type DurationUnit = (typeof DURATION_UNITS)[number]['unit'];

const unitSeconds = (unit: DurationUnit): number =>
  DURATION_UNITS.find((entry) => entry.unit === unit)?.seconds ?? 1;

/** The biggest unit a saved number of seconds is a whole count of (300 → minutes). */
export function durationUnitFor(seconds: number): DurationUnit {
  if (!Number.isFinite(seconds) || seconds <= 0) return 'm';
  if (seconds % 3600 === 0) return 'h';
  if (seconds % 60 === 0) return 'm';
  return 's';
}

/** Seconds as a count of `unit` for the box (300 in minutes → 5); NaN stays NaN. */
export function toDurationUnit(seconds: number, unit: DurationUnit): number {
  if (!Number.isFinite(seconds)) return Number.NaN;
  return Math.round((seconds / unitSeconds(unit)) * 100) / 100;
}

/** What the box says, in seconds to save (5 minutes → 300); NaN stays NaN. */
export function fromDurationUnit(amount: number, unit: DurationUnit): number {
  if (!Number.isFinite(amount)) return Number.NaN;
  return Math.round(amount * unitSeconds(unit));
}

/** The collapsed card's line: "!hydrate · 250 Ribbits · 5m cooldown · 100 per stream". */
export function rewardSummary(reward: Reward, currency = 'points'): string {
  const parts: string[] = [];
  if (reward.command) parts.push(`!${reward.command}`);
  parts.push(reward.cost > 0 ? `${reward.cost.toLocaleString('en-US')} ${currency}` : 'free');
  if (reward.input === 'required') parts.push('needs text');
  if (reward.cooldown > 0) parts.push(`${durationLabel(reward.cooldown)} cooldown`);
  if (reward.perStream > 0) parts.push(`${reward.perStream.toLocaleString('en-US')} per stream`);
  if (reward.perUserPerStream > 0) {
    parts.push(`${reward.perUserPerStream.toLocaleString('en-US')} per viewer`);
  }
  if (!reward.whenLive) parts.push('offline only');
  else if (reward.whenOffline) parts.push('live and offline');
  if (reward.allowWeb) parts.push('on the website');
  return parts.join(' · ');
}

/** The announcement as chat would see it, with a made-up viewer and input. */
export function rewardPreview(reward: Reward, currency = 'points'): string {
  const input =
    reward.input === 'none'
      ? ''
      : reward.inputHint.trim()
        ? `<${reward.inputHint.trim()}>`
        : 'their text';
  return renderRewardMessage(reward.message, {
    user: 'Viewer',
    reward: reward.title.trim() || 'Reward',
    cost: Number.isFinite(reward.cost) ? reward.cost : 0,
    currency,
    input,
  });
}

/**
 * What VIPs and mods pay for a reward, for the line under its cost:
 * "VIPs pay 200 Ribbits · Mods free", "Everyone pays 250 Ribbits" (discounts
 * off), "No role discount · everyone pays 250 Ribbits" (discounts on, but the
 * Pricing card gives VIPs and mods nothing) or "Free for everyone".
 */
export function rewardPricePreview(
  reward: Pick<Reward, 'cost' | 'discounts'>,
  pricing: TwitchRewardPricing,
  currency = 'points',
): string {
  const cost = Number.isFinite(reward.cost) ? Math.max(0, Math.trunc(reward.cost)) : 0;
  const amount = (n: number) => `${n.toLocaleString('en-US')} ${currency}`;
  if (cost === 0) return 'Free for everyone';
  if (!reward.discounts) return `Everyone pays ${amount(cost)}`;
  const vip = rewardPrice(reward, pricing, { broadcaster: false, moderator: false, vip: true });
  const mod = rewardPrice(reward, pricing, { broadcaster: false, moderator: true, vip: false });
  if (vip === cost && mod === cost) return `No role discount · everyone pays ${amount(cost)}`;
  return `VIPs pay ${amount(vip)} · ${mod === 0 ? 'Mods free' : `Mods pay ${amount(mod)}`}`;
}

/** The Points page's sub multiplier as "1x", "1.5x". */
export function multiplierLabel(multiplier: number): string {
  const n = Number.isFinite(multiplier) && multiplier > 0 ? multiplier : 1;
  return `${Number(n.toFixed(2))}x`;
}

/** "drink, water !sip" → ["drink", "water", "sip"]. */
export function parseAliases(text: string): string[] {
  return text
    .split(/[\s,]+/)
    .map((name) => name.trim().toLowerCase().replace(/^!+/, ''))
    .filter(Boolean);
}

/** Tidy before checking and saving: trimmed text, names without "!", no repeated aliases. */
export function prepareRewards(section: Rewards): Rewards {
  return {
    ...section,
    rewards: section.rewards.map((reward) => {
      const command = reward.command.trim().toLowerCase().replace(/^!+/, '');
      const aliases = [
        ...new Set(
          reward.aliases
            .map((name) => name.trim().toLowerCase().replace(/^!+/, ''))
            .filter((name) => name && name !== command),
        ),
      ];
      return {
        ...reward,
        title: reward.title.trim(),
        command,
        aliases,
        description: reward.description.trim(),
        inputHint: reward.inputHint.trim(),
        message: reward.message.trim(),
        color: reward.color.trim().toUpperCase(),
        icon: reward.icon.trim(),
        sound: reward.sound.trim(),
        // Hidden for "No sound", so a cleared box there mustn't block saving.
        soundVolume:
          reward.sound.trim() === REWARD_ALERT_NO_SOUND && !isWhole(reward.soundVolume, 0, 100)
            ? REWARD_ALERT_SOUND_VOLUME_DEFAULT
            : reward.soundVolume,
      };
    }),
  };
}

const isWhole = (value: number, min: number, max: number) =>
  Number.isInteger(value) && value >= min && value <= max;

/** A readable problem before the schema's own checks (empty number boxes and such). */
export function rewardsProblem(section: Rewards): string | null {
  if (section.rewards.length > TWITCH_REWARDS_MAX) return `${TWITCH_REWARDS_MAX} rewards at most.`;
  if (!isWhole(section.pricing.vipDiscount, 0, TWITCH_REWARD_VIP_DISCOUNT_MAX)) {
    return `VIP discount: use a whole number from 0 to ${TWITCH_REWARD_VIP_DISCOUNT_MAX} percent.`;
  }
  if (!isWhole(section.overlay.seconds, REWARD_ALERT_SECONDS_MIN, REWARD_ALERT_SECONDS_MAX)) {
    return `On-screen alerts: use ${REWARD_ALERT_SECONDS_MIN} to ${REWARD_ALERT_SECONDS_MAX} seconds.`;
  }
  if (!isWhole(section.overlay.volume, 0, 100)) {
    return 'On-screen alerts: use a sound volume from 0 to 100 percent.';
  }
  for (const reward of section.rewards) {
    if (!reward.title.trim()) return 'Give every reward a name.';
    const name = reward.title.trim();
    if (!reward.command.trim()) return `${name}: give it a chat command.`;
    if (!isWhole(reward.cost, 0, TWITCH_POINTS_MAX)) {
      return `${name}: the cost has to be a whole number.`;
    }
    if (!isWhole(reward.soundVolume, 0, 100)) {
      return `${name}: use a sound volume from 0 to 100 percent.`;
    }
    for (const [label, value] of [
      ['cooldown', reward.cooldown],
      ['per-viewer cooldown', reward.userCooldown],
    ] as const) {
      if (!isWhole(value, 0, TWITCH_REWARD_COOLDOWN_MAX)) {
        return `${name}: ${label}: use 0 to ${TWITCH_REWARD_COOLDOWN_MAX.toLocaleString('en-US')} seconds.`;
      }
    }
    for (const [label, value] of [
      ['per stream', reward.perStream],
      ['per viewer per stream', reward.perUserPerStream],
    ] as const) {
      if (!isWhole(value, 0, TWITCH_REWARD_LIMIT_MAX)) {
        return `${name}: ${label}: use 0 to ${TWITCH_REWARD_LIMIT_MAX.toLocaleString('en-US')}.`;
      }
    }
  }
  return null;
}

/**
 * The settings' problems for each reward (by its place in the list), checked
 * against the rest of the saved settings: name clashes, Points being off…
 */
export function rewardIssues(config: TwitchChatConfig, section: Rewards): Map<number, string[]> {
  const out = new Map<number, string[]>();
  const parsed = twitchChatConfigSchema.safeParse({ ...config, rewards: section });
  if (parsed.success) return out;
  for (const issue of parsed.error.issues) {
    const [top, list, index] = issue.path;
    if (top !== 'rewards' || list !== 'rewards' || typeof index !== 'number') continue;
    const messages = out.get(index) ?? [];
    if (!messages.includes(issue.message)) messages.push(issue.message);
    out.set(index, messages);
  }
  return out;
}

/**
 * The viewer site card's status for the settings as edited: whether the site
 * would be open, and if not, the first thing keeping it closed (the same
 * gates as viewerSiteOpen, which the site itself checks).
 */
export function viewerSiteStatus(
  config: Pick<TwitchChatConfig, 'channel' | 'points'>,
  section: Rewards,
): { open: boolean; problem: string | null } {
  if (!section.viewerSite) return { open: false, problem: null };
  if (!config.channel) {
    return { open: false, problem: 'Set the Twitch channel on the Overview page first.' };
  }
  if (!config.points.enabled) {
    return {
      open: false,
      problem: 'Loyalty points are off. The site needs them: turn them on on the Points page.',
    };
  }
  if (!section.enabled) return { open: false, problem: 'Rewards are switched off above.' };
  if (webRewards(section).length === 0) {
    return {
      open: false,
      problem:
        'No rewards are on the website yet. Open a reward and switch on “Allow on the website”.',
    };
  }
  return { open: viewerSiteOpen({ ...config, rewards: section }), problem: null };
}

/** How many switched-on rewards the site lists, for the card ("3 of 5 rewards"). */
export function webRewardCount(section: Rewards): { shown: number; total: number } {
  return {
    shown: webRewards({ ...section, viewerSite: true }).length,
    total: section.rewards.filter((reward) => reward.enabled).length,
  };
}
