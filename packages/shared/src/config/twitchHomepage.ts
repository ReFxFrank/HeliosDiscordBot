import { z } from 'zod';

/**
 * The streamer's public homepage (the site's "/" when HOMEPAGE_CHANNEL names
 * this server's Twitch channel): tagline, about text, weekly schedule,
 * socials, Discord card, pond rules and credits. Stored as the `homepage`
 * section of the Twitch Chat settings and edited on the dashboard's Homepage
 * page.
 *
 * The defaults are thesleepyfroggo's own Twitch panels, so the page looks
 * complete before anyone opens the editor, and settings saved before this
 * section existed still parse. Social links are blank by default (only the
 * streamer knows them) and a blank link is simply not shown.
 */

export const HOMEPAGE_DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
export type HomepageDay = (typeof HOMEPAGE_DAYS)[number];

export const HOMEPAGE_DAY_LABELS: Record<HomepageDay, string> = {
  sun: 'Sunday',
  mon: 'Monday',
  tue: 'Tuesday',
  wed: 'Wednesday',
  thu: 'Thursday',
  fri: 'Friday',
  sat: 'Saturday',
};

export const HOMEPAGE_TAGLINE_MAX = 160;
export const HOMEPAGE_ABOUT_MAX = 1200;
export const HOMEPAGE_SCHEDULE_MAX = 14;
export const HOMEPAGE_LIST_ITEM_MAX = 160;
export const HOMEPAGE_URL_MAX = 300;

/** Time zones offered in the editor (any valid IANA zone is accepted). */
export const HOMEPAGE_TIME_ZONES = [
  { id: 'America/Toronto', label: 'Eastern (Toronto, New York)' },
  { id: 'America/Winnipeg', label: 'Central (Winnipeg, Chicago)' },
  { id: 'America/Edmonton', label: 'Mountain (Edmonton, Denver)' },
  { id: 'America/Vancouver', label: 'Pacific (Vancouver, Los Angeles)' },
  { id: 'America/Halifax', label: 'Atlantic (Halifax)' },
  { id: 'America/St_Johns', label: 'Newfoundland (St. John’s)' },
  { id: 'Europe/London', label: 'UK (London)' },
  { id: 'Europe/Berlin', label: 'Central Europe (Berlin, Paris)' },
  { id: 'Australia/Sydney', label: 'Australia East (Sydney)' },
  { id: 'UTC', label: 'UTC' },
] as const;

/** Whether the runtime knows `zone` as an IANA time zone. */
export function isValidTimeZone(zone: string): boolean {
  if (!zone || zone.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** Social links the homepage can show, with the only hosts each may point at. */
export const HOMEPAGE_SOCIALS = [
  {
    key: 'youtube',
    label: 'YouTube',
    hosts: ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be'],
    example: 'https://www.youtube.com/@yourname',
  },
  {
    key: 'tiktok',
    label: 'TikTok',
    hosts: ['tiktok.com', 'www.tiktok.com'],
    example: 'https://www.tiktok.com/@yourname',
  },
  {
    key: 'twitter',
    label: 'X (Twitter)',
    hosts: ['x.com', 'www.x.com', 'twitter.com', 'www.twitter.com'],
    example: 'https://x.com/yourname',
  },
  {
    key: 'instagram',
    label: 'Instagram',
    hosts: ['instagram.com', 'www.instagram.com'],
    example: 'https://www.instagram.com/yourname',
  },
  {
    key: 'bluesky',
    label: 'Bluesky',
    hosts: ['bsky.app'],
    example: 'https://bsky.app/profile/yourname.bsky.social',
  },
  {
    key: 'kofi',
    label: 'Ko-fi (tips)',
    hosts: ['ko-fi.com', 'www.ko-fi.com'],
    example: 'https://ko-fi.com/yourname',
  },
] as const;
export type HomepageSocialKey = (typeof HOMEPAGE_SOCIALS)[number]['key'];

const DISCORD_HOSTS = ['discord.gg', 'discord.com', 'www.discord.com'] as const;

/**
 * Why `raw` can't be used as a link to one of `hosts` (null: it can, or it's
 * blank). Only https, no user:password@, a real path (a bare
 * "https://x.com/" links nowhere useful).
 */
export function homepageUrlProblem(raw: string, hosts: readonly string[]): string | null {
  const value = raw.trim();
  if (value === '') return null;
  if (value.length > HOMEPAGE_URL_MAX) return 'That link is too long.';
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return 'That isn’t a full link (it should start with https://).';
  }
  if (url.protocol !== 'https:') return 'Links must start with https://.';
  if (url.username || url.password) return 'That link has a password in it.';
  if (!hosts.includes(url.hostname.toLowerCase())) {
    return `That link should be on ${hosts[0]}.`;
  }
  if (url.pathname.replace(/\/+$/, '') === '') return 'That link is missing your page or name.';
  return null;
}

/** Why `raw` isn't a Discord invite link (null: it is, or it's blank). */
export function discordInviteProblem(raw: string): string | null {
  const base = homepageUrlProblem(raw, DISCORD_HOSTS);
  if (base) return base.replace('discord.gg.', 'discord.gg (an invite link).');
  const value = raw.trim();
  if (value === '') return null;
  const url = new URL(value);
  const path = url.pathname.replace(/\/+$/, '');
  const ok =
    url.hostname === 'discord.gg'
      ? /^\/[\w-]{2,32}$/.test(path)
      : /^\/invite\/[\w-]{2,32}$/.test(path);
  return ok ? null : 'Use an invite link, like https://discord.gg/abc123.';
}

const urlField = (problem: (value: string) => string | null) =>
  z
    .string()
    .trim()
    .max(HOMEPAGE_URL_MAX, 'That link is too long.')
    .superRefine((value, ctx) => {
      const message = problem(value);
      if (message) ctx.addIssue({ code: z.ZodIssueCode.custom, message });
    });

const socialField = (hosts: readonly string[]) =>
  urlField((value) => homepageUrlProblem(value, hosts)).default('');

const text = (max: number, label: string, fallback: string) =>
  z.string().trim().max(max, `Keep the ${label} to ${max} characters.`).default(fallback);

const list = (max: number, itemMax: number, label: string, fallback: string[]) =>
  z
    .array(
      z
        .string()
        .trim()
        .min(1, `A ${label} line is empty.`)
        .max(itemMax, `Keep each ${label} line to ${itemMax} characters.`),
    )
    .max(max, `${max} ${label} lines at most.`)
    .default(fallback);

export const homepageScheduleRowSchema = z.object({
  day: z.enum(HOMEPAGE_DAYS),
  /** Local time in the schedule's zone, 24-hour "HH:MM". */
  time: z
    .string()
    .trim()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a 24-hour time like 20:00.')
    .default('20:00'),
  /** A rest day: listed, but never counted as a stream. */
  off: z.boolean().default(false),
  /** Optional label ("Dead by Daylight", "Cozy games"). */
  note: z.string().trim().max(40, 'Keep schedule notes to 40 characters.').default(''),
});
export type HomepageScheduleRow = z.infer<typeof homepageScheduleRowSchema>;

const row = (day: HomepageDay, time: string, off = false) => ({ day, time, off, note: '' });

export const HOMEPAGE_DEFAULT_SCHEDULE: HomepageScheduleRow[] = [
  row('sun', '20:00'),
  row('mon', '20:00'),
  row('tue', '20:00'),
  row('wed', '20:00', true),
  row('thu', '18:00'),
  row('fri', '18:00'),
  row('sat', '18:00'),
];

export const HOMEPAGE_DEFAULTS = {
  eyebrow: 'Cozy Canadian frog VTuber',
  tagline:
    'Cozy & spooky streams with lots of Dead by Daylight, chill chats & questionable survival skills.',
  about:
    'Hey tadpoles! 🐸 I’m Alex, a 27yr old Canadian frog who streams cozy & spooky games. Expect lots of Dead by Daylight, chill chats & questionable survival skills. Grab your snacks & a blanket and come hang out in the pond!',
  facts: [
    'Dead by Daylight (survivor main)',
    'Cozy, relaxing games',
    'Game design student',
    'Fluffy dog named Nala',
    'Favourite food: sushi',
  ],
  communityName: 'Tadpoles',
  discord: {
    name: 'Ribbit Retreat',
    blurb:
      'Come hop into the Ribbit Retreat! Our cozy little pond for game nights, stream alerts, frog emojis & chill chats.',
    perks: [
      'Game nights',
      'Stream alerts',
      'Frog emojis',
      'Subs get the Golden Froggo role & a secret VIP lounge',
    ],
  },
  rules: [
    'This is an 18+ community',
    'Be kind & welcoming to everyone',
    'No bullying, hate, or discrimination of any kind',
    'No spam, excessive caps, or emote walls',
    'No backseating unless I ask for help!',
    'No stream sniping (please let me lose fair & square)',
    'No self-promo without permission',
    'Listen to the mods, they’re keeping the pond safe!',
    'Keep it friendly, not flirty. No pet names or creepy comments, please. Frog pals only.',
  ],
  rulesNote: 'Break the rules = time-out in the swamp.',
  credits: [
    'Frog VTuber by MarinkiArt',
    'Overlays & panels by TOOFINDESIGNS',
    'Emotes by AnimationsByK & SupuDigital',
    'Stinger by ArumoRanasu',
  ],
} as const;

export const twitchHomepageSchema = z
  .object({
    /** Small line above the name ("Cozy Canadian frog VTuber"). */
    eyebrow: text(60, 'line above your name', HOMEPAGE_DEFAULTS.eyebrow),
    /** One sentence under the name. */
    tagline: text(HOMEPAGE_TAGLINE_MAX, 'tagline', HOMEPAGE_DEFAULTS.tagline),
    /** The About card (blank hides the paragraph). */
    about: text(HOMEPAGE_ABOUT_MAX, 'about text', HOMEPAGE_DEFAULTS.about),
    /** Short "about me" chips beside the paragraph. */
    facts: list(8, 48, 'about me', [...HOMEPAGE_DEFAULTS.facts]),
    /** What the community calls itself ("Tadpoles"). */
    communityName: text(40, 'community name', HOMEPAGE_DEFAULTS.communityName),
    /** IANA zone the schedule times are in. */
    timezone: z
      .string()
      .trim()
      .refine(isValidTimeZone, 'Pick a time zone from the list.')
      .default('America/Toronto'),
    /** Usual stream length in hours (0 = don't say). */
    durationHours: z.number().min(0).max(24).default(4),
    schedule: z
      .array(homepageScheduleRowSchema)
      .max(HOMEPAGE_SCHEDULE_MAX, `${HOMEPAGE_SCHEDULE_MAX} schedule rows at most.`)
      .default(HOMEPAGE_DEFAULT_SCHEDULE.map((r) => ({ ...r }))),
    discord: z
      .object({
        invite: urlField(discordInviteProblem).default('https://discord.gg/G8zkPMutye'),
        name: text(60, 'server name', HOMEPAGE_DEFAULTS.discord.name),
        blurb: text(300, 'Discord description', HOMEPAGE_DEFAULTS.discord.blurb),
        perks: list(6, 80, 'Discord perk', [...HOMEPAGE_DEFAULTS.discord.perks]),
      })
      .default({}),
    socials: z
      .object(
        Object.fromEntries(HOMEPAGE_SOCIALS.map((s) => [s.key, socialField(s.hosts)])) as Record<
          HomepageSocialKey,
          ReturnType<typeof socialField>
        >,
      )
      .default({}),
    rules: list(12, HOMEPAGE_LIST_ITEM_MAX, 'rule', [...HOMEPAGE_DEFAULTS.rules]),
    rulesNote: text(120, 'rules footnote', HOMEPAGE_DEFAULTS.rulesNote),
    /** Art credits in the footer (text only). */
    credits: list(8, 100, 'credit', [...HOMEPAGE_DEFAULTS.credits]),
    /** Show the channel's top Twitch clips (hidden anyway with fewer than 3). */
    showClips: z.boolean().default(true),
  })
  .default({});
export type TwitchHomepageConfig = z.infer<typeof twitchHomepageSchema>;
