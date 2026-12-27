import {
  FROG_RARITIES,
  FROG_RARITY_LABELS,
  TWITCH_PERMISSION_LABELS,
  frogCollection,
  frogTag,
  ownsFrog,
  type FrogHolding,
  type FrogOdds,
  type FrogRarity,
  type TwitchChatConfig,
} from '@refx/shared';

/**
 * The frog collection page (/c/<channel>/frogs, the homepage channel's
 * /frogs): every frog there is, the odds and the price for anyone, and which
 * ones are theirs for a signed-in viewer. Pure and client safe; the page
 * (app/c/[channel]/frogs) hands in the signed-in viewer's own frogs and
 * nobody else's.
 */

/**
 * Open while there is a channel and the frog box is on. Not the viewer site's
 * check (viewerSiteOpen): that one also needs a reward on the website.
 */
export function frogPageOpen(config: {
  channel: string | null;
  frogBox: { enabled: boolean };
}): boolean {
  return Boolean(config.channel) && config.frogBox.enabled;
}

/** The page's error view words: nothing here is a purchase, so no "nothing was charged". */
export const FROG_PAGE_ERROR_MESSAGE =
  'The frogs couldn’t be loaded just now. Everyone’s collection is safe. Try again in a moment.';

export interface FrogEntry {
  id: number;
  name: string;
  rarity: FrogRarity;
  /** No longer in boxes. Only ever listed for somebody who has one. */
  retired: boolean;
  /** 'catalogue' = nobody is signed in, so it is neither theirs nor missing. */
  state: 'catalogue' | 'owned' | 'missing';
  copies: number;
  shinies: number;
}

export interface FrogGroup {
  rarity: FrogRarity;
  label: string;
  /** Percent of boxes with a frog of this rarity in them. */
  odds: number;
  frogs: FrogEntry[];
  /** How many of them this viewer has. */
  owned: number;
}

export interface FrogBook {
  signedIn: boolean;
  groups: FrogGroup[];
  owned: number;
  total: number;
  shinies: number;
}

/** Every frog by rarity, laid over what the signed-in viewer has (null = nobody is signed in). */
export function frogBook(odds: FrogOdds, holdings: readonly FrogHolding[] | null): FrogBook {
  const { frogs, owned, total, shinies } = frogCollection(holdings ?? []);
  const entries = frogs.map(({ id, name, rarity, retired, copies, shinies: shiny }): FrogEntry => ({
    id,
    name,
    rarity,
    retired: Boolean(retired),
    state: !holdings ? 'catalogue' : ownsFrog({ copies, shinies: shiny }) ? 'owned' : 'missing',
    copies,
    shinies: shiny,
  }));
  const groups = FROG_RARITIES.map((rarity) => {
    const mine = entries.filter((frog) => frog.rarity === rarity);
    return {
      rarity,
      label: FROG_RARITY_LABELS[rarity],
      odds: odds[rarity],
      frogs: mine,
      owned: mine.filter((frog) => frog.state === 'owned').length,
    };
  }).filter((group) => group.frogs.length > 0);
  return { signedIn: holdings !== null, groups, owned, total, shinies };
}

/** "3 copies", "1 Shiny", "2 copies, 1 Shiny". */
export function frogHeldText({ copies, shinies }: Pick<FrogEntry, 'copies' | 'shinies'>): string {
  return [
    copies > 0 ? `${copies} ${copies === 1 ? 'copy' : 'copies'}` : null,
    shinies > 0 ? `${shinies.toLocaleString('en-US')} Shiny` : null,
  ]
    .filter(Boolean)
    .join(', ');
}

/** Everything a frog's picture says, in words: name, number, rarity, and whether it is theirs. */
export function frogAltText(frog: FrogEntry): string {
  const who = `${frog.name}, ${frogTag(frog.id)}, ${FROG_RARITY_LABELS[frog.rarity]}`;
  const gone = frog.retired ? ' No longer in boxes.' : '';
  if (frog.state === 'catalogue') return `${who}.${gone}`;
  if (frog.state === 'missing') return `${who}. Not found yet.${gone}`;
  return `${who}. You have ${frogHeldText(frog)}.${gone}`;
}

/** "12 of 24, 2 Shiny", the way chat says it. */
export function frogProgressText({
  owned,
  total,
  shinies,
}: Pick<FrogBook, 'owned' | 'total' | 'shinies'>): string {
  const shiny = shinies > 0 ? `, ${shinies.toLocaleString('en-US')} Shiny` : '';
  return `${owned} of ${total}${shiny}`;
}

export interface FrogBoxTerms {
  /** "150 Ribbits", "free", or null while a box can't be paid for (Points are off). */
  price: string | null;
  /** Whatever else decides when a box opens, a sentence each. None while boxes are closed. */
  rules: string[];
}

/** What a box costs and when it opens, from the settings. */
export function frogBoxTerms({
  frogBox,
  points,
}: Pick<TwitchChatConfig, 'frogBox' | 'points'>): FrogBoxTerms {
  const { cost, cooldown, perStream, liveOnly, permission } = frogBox;
  const currency = points.name.trim() || 'points';
  // As the bot decides it: a box that costs points can't open while Points are off.
  if (cost > 0 && !points.enabled) return { price: null, rules: [] };
  return {
    price: cost === 0 ? 'free' : `${cost.toLocaleString('en-US')} ${currency}`,
    rules: [
      permission === 'broadcaster'
        ? 'Only the streamer can open them.'
        : permission !== 'everyone'
          ? `They’re for ${permission === 'vip' ? 'VIPs' : TWITCH_PERMISSION_LABELS[permission].toLowerCase()} and up.`
          : null,
      liveOnly ? 'Boxes open while the stream is live.' : null,
      cooldown > 0 ? `Wait ${waitText(cooldown)} between yours.` : null,
      perStream > 0
        ? `Up to ${perStream} ${perStream === 1 ? 'box' : 'boxes'} each per stream.`
        : null,
    ].filter((rule): rule is string => rule !== null),
  };
}

/** "45 seconds", "1 minute", "1 hour 30 minutes". */
function waitText(seconds: number): string {
  const parts = [
    [Math.floor(seconds / 3_600), 'hour'],
    [Math.floor((seconds % 3_600) / 60), 'minute'],
    [seconds % 60, 'second'],
  ] as const;
  return parts
    .filter(([n]) => n > 0)
    .map(([n, unit]) => `${n} ${unit}${n === 1 ? '' : 's'}`)
    .join(' ');
}
