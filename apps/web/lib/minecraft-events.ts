import { zonedParts } from './stream-schedule';

/**
 * The events and boss fights of the Ribbit Retreat Minecraft server, for the
 * public /minecraft page: what there is, when the bosses come, and what the
 * page says about right now. Pure, and free of zod, so the page's small client
 * part can import it.
 *
 * The words here are ours; the ids are the game's own. What is on the server
 * is decided there (zz_ribbit_events*.js), so an event is added here once it
 * is live. The page never says how likely a prize is.
 */

export type BossTier = 'small' | 'medium' | 'super';
export const BOSS_TIERS: readonly BossTier[] = ['small', 'medium', 'super'];

export interface MinecraftBoss {
  id: string;
  tier: BossTier;
  name: string;
  /** What it is and what makes it special. */
  about: string;
  /** The one thing to know in the fight. */
  tip: string;
}

export const MINECRAFT_BOSSES: readonly MinecraftBoss[] = [
  {
    id: 'frogzilla',
    tier: 'small',
    name: 'Frogzilla',
    about: 'A frog as big as a house. It leaps on you and pulls you in with its tongue.',
    tip: 'Run out of the green circle, that’s where it lands.',
  },
  {
    id: 'boss',
    tier: 'small',
    name: 'The Swamp King',
    about: 'A swamp giant that calls its guards for help and gets angry halfway through.',
    tip: 'Back off when it growls: the big jump comes next.',
  },
  {
    id: 'slimeking',
    tier: 'small',
    name: 'King Slime',
    about: 'A giant slime that splits into smaller ones, again and again.',
    tip: 'When it bounces high, jump over the green wave.',
  },
  {
    id: 'frost',
    tier: 'small',
    name: 'Frost Giant',
    about: 'A giant made of ice and fur, with a breath as cold as it looks.',
    tip: 'Don’t stand in the ice circles, they freeze you.',
  },
  {
    id: 'waves',
    tier: 'small',
    name: 'Monster Waves',
    about: 'Five waves of monsters, each one stronger, with a Minotaur at the end.',
    tip: 'You win prizes for every wave you beat.',
  },
  {
    id: 'bramblehorn',
    tier: 'medium',
    name: 'Bramblehorn',
    about:
      'A giant bull that charges right across the arena. Step out of its lane, let it crash into the wall, and hit it while it sees stars.',
    tip: 'Red on the floor means get out, gold means come and hit.',
  },
  {
    id: 'croakthulhu',
    tier: 'super',
    name: 'Croakthulhu',
    about:
      'The thing that sleeps under the swamp. It wakes up in three phases, with beams to dodge, a shield to break and a nightmare to survive.',
    tip: 'Purple on the floor hurts, green is safe.',
  },
];

export interface MinecraftEventInfo {
  id: string;
  name: string;
  about: string;
}

export interface MinecraftEventGroup {
  id: 'games' | 'bonus' | 'weather' | 'silly';
  title: string;
  events: readonly MinecraftEventInfo[];
}

/** The events that come in between, by kind. */
export const MINECRAFT_EVENT_GROUPS: readonly MinecraftEventGroup[] = [
  {
    id: 'weather',
    title: 'Wild weather',
    events: [
      { id: 'frogs', name: 'Frog Rain', about: 'It rains frogs. Right-click one for a prize.' },
      {
        id: 'loot',
        name: 'Loot Rain',
        about: 'Prizes fall from the sky, and yours are only yours.',
      },
      {
        id: 'storm',
        name: 'Prize Storm',
        about: 'Lightning drops prizes. Run to where it strikes.',
      },
      {
        id: 'meteor',
        name: 'Meteor Shower',
        about: 'Burning stars bring loot for whoever gets there first.',
      },
      {
        id: 'snow',
        name: 'Snowball Fight',
        about: 'Everybody gets snowballs. Every hit is a point.',
      },
      { id: 'disco', name: 'Disco Sky', about: 'Sneak up and down to the music to win prizes.' },
      { id: 'wind', name: 'Crazy Wind', about: 'Gusts throw you high up, where the prizes float.' },
    ],
  },
  {
    id: 'silly',
    title: 'Silly time',
    events: [
      {
        id: 'moon',
        name: 'Moon Gravity',
        about: 'You jump like on the moon, and falling doesn’t hurt.',
      },
      { id: 'speed', name: 'Super Speed', about: 'Everybody runs twice as fast.' },
      { id: 'jump', name: 'Frog Legs', about: 'Everybody jumps like a frog.' },
      { id: 'tiny', name: 'Tiny Mode', about: 'Everybody is half as big.' },
      { id: 'giant', name: 'Giant Mode', about: 'Everybody is twice as big.' },
      { id: 'roulette', name: 'Size Roulette', about: 'You keep getting a new random size.' },
    ],
  },
  {
    id: 'bonus',
    title: 'Bonus time',
    events: [
      { id: 'rush', name: 'Frog Bucks Rush', about: 'Keep playing and earn extra Frog Bucks.' },
      { id: 'xp', name: 'Double XP', about: 'Monsters and ores give twice the experience.' },
      {
        id: 'ores',
        name: 'Lucky Ores',
        about: 'Most ores you mine drop double, but not the rarest.',
      },
      { id: 'shop', name: 'Lucky Shop', about: 'Rare modded finds in /shop while it lasts.' },
      {
        id: 'goblin',
        name: 'Treasure Goblin',
        about: 'Chase a little thief. Every hit shakes loot out of it.',
      },
    ],
  },
  {
    id: 'games',
    title: 'Games',
    events: [
      {
        id: 'frogsays',
        name: 'Frog Says',
        about: 'Do what the frog says, but only when the FROG says it.',
      },
      {
        id: 'goldfrog',
        name: 'Golden Frog Hunt',
        about: 'Warmer, colder: find the hidden frog for a big prize.',
      },
      {
        id: 'quiz',
        name: 'Quiz Time',
        about: 'Click the right answer in chat. Quick ones score more.',
      },
      {
        id: 'teamgoal',
        name: 'Big Team Goal',
        about: 'One task for the whole server. Everybody who helps wins.',
      },
    ],
  },
];

/** The one fight that isn't in the arena. */
export const MINECRAFT_BLOOD_MOON: MinecraftEventInfo = {
  id: 'blood',
  name: 'Blood Moon',
  about: 'Strong monsters hunt everybody who joins, and drop good loot.',
};

const BOSS_BY_ID = new Map(MINECRAFT_BOSSES.map((boss) => [boss.id, boss]));
const EVENT_BY_ID = new Map(
  [...MINECRAFT_EVENT_GROUPS.flatMap((group) => group.events), MINECRAFT_BLOOD_MOON].map(
    (event) => [event.id, event],
  ),
);
export const minecraftBoss = (id: string): MinecraftBoss | null => BOSS_BY_ID.get(id) ?? null;
/** Our words for an event or a boss, or null when it isn't on the page. */
export const minecraftEvent = (id: string): MinecraftEventInfo | null =>
  BOSS_BY_ID.get(id) ?? EVENT_BY_ID.get(id) ?? null;

// ── When the bosses come ────────────────────────────────────────────────────

const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;

/** The bosses go by US Eastern time, whatever the game server's own clock says. */
export const BOSS_ZONE = 'America/New_York';
/** Full hours, Eastern. A small one comes every other full hour of the day. */
const BIG_HOURS: Record<Exclude<BossTier, 'small'>, readonly number[]> = {
  medium: [7, 19],
  super: [21],
};
const comesAt = (tier: BossTier, hour: number): boolean =>
  tier === 'small'
    ? !Object.values(BIG_HOURS).some((hours) => hours.includes(hour))
    : BIG_HOURS[tier].includes(hour);

/** The next `count` times a boss of this tier is due, all after `now`. Eastern is whole hours from UTC. */
export function nextBossTimes(tier: BossTier, now: number, count = 1): number[] {
  const times: number[] = [];
  let at = Math.floor(now / HOUR_MS) * HOUR_MS;
  // A super boss is at most 25 hours away (the night the clocks go back).
  for (let i = 0; i < count * 26 && times.length < count; i++) {
    at += HOUR_MS;
    if (comesAt(tier, zonedParts(at, BOSS_ZONE).hour)) times.push(at);
  }
  return times;
}

/** The times of day a medium or super boss comes, as instants to show in any time zone, in Eastern order. */
export function bigBossClock(tier: Exclude<BossTier, 'small'>, now: number): number[] {
  const hours = BIG_HOURS[tier];
  return nextBossTimes(tier, now, hours.length).sort(
    (a, b) => zonedParts(a, BOSS_ZONE).hour - zonedParts(b, BOSS_ZONE).hour,
  );
}

/** "in 24 min", "in 5 h 10 min", "in a minute". */
export function inWords(ms: number): string {
  const minutes = Math.max(1, Math.ceil(ms / MINUTE_MS));
  if (minutes === 1) return 'in a minute';
  if (minutes < 60) return `in ${minutes} min`;
  const rest = minutes % 60;
  return `in ${Math.floor(minutes / 60)} h${rest ? ` ${rest} min` : ''}`;
}

/** "about 3 min left", "less than a minute left". */
export function leftWords(ms: number): string {
  return ms < MINUTE_MS
    ? 'less than a minute left'
    : `about ${Math.round(ms / MINUTE_MS)} min left`;
}

// ── Right now ───────────────────────────────────────────────────────────────

/** One event that runs or was announced: all the public page gets to know about it. */
export interface PublicRunningEvent {
  id: string;
  name: string;
  about: string;
  /** You take part with /event join. */
  fight: boolean;
  /** It had begun when the report was made; else it was only announced. */
  on: boolean;
  /** Epoch ms. Of one that is on: when it was last seen, not when it began. */
  startsAt: number;
  endsAt: number;
}

/** What the game server's helper last said about events, cut down to what anybody may see. */
export interface PublicEvents {
  /** Whether bosses and events come by themselves. */
  auto: boolean;
  running: PublicRunningEvent[];
}

/** The events that are on, or announced, at `now`: fights first, then the one that ends last. */
export function currentEvents(events: PublicEvents | null, now: number): PublicRunningEvent[] {
  return (events?.running ?? [])
    .filter((event) => event.endsAt > now)
    .map((event) => ({ ...event, on: event.on || event.startsAt <= now }))
    .sort((a, b) => Number(b.fight) - Number(a.fight) || b.endsAt - a.endsAt);
}
