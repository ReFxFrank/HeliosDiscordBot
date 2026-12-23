/**
 * Watch rewards: a Twitch viewer links their Minecraft player, and the game
 * server gives small things for the time they watched. This is what the card on
 * /rewards/me and the server agree on. Pure and without imports, because the
 * card is a client component.
 *
 * The website only knows who watched how long. What a reward is and who already
 * has it is up to the game, so the list below is only for reading: change it
 * together with the game's own (RW_TIERS in zz_watch_rewards.js).
 */

export const LINK_CODE_SECONDS = 10 * 60;
/** How often an open card looks whether its code was used. */
export const LINK_POLL_MS = 3_000;
export const LINK_STATE_HREF = '/api/viewer/minecraft-link';

export const WATCH_REWARDS = [
  { hours: 5, reward: 'Stream Frog Hat', note: 'Just for looks.' },
  { hours: 15, reward: '8 froglights, 16 golden carrots and 3 diamonds', note: null },
  {
    hours: 40,
    reward: 'A trail of sparkles behind you',
    note: '/watchrewards trail off hides it.',
  },
  {
    hours: 100,
    reward: 'A trophy banner and a place on the Top Viewers wall at spawn',
    note: null,
  },
] as const;

export interface LinkedPlayer {
  uuid: string;
  name: string;
}

export interface LinkCode {
  code: string;
  /** Time left when this was made: the visitor's own clock may be off. */
  leftMs: number;
}

/** What the card starts with. */
export interface LinkCard {
  player: LinkedPlayer | null;
  /** A code from before that still works. */
  code: LinkCode | null;
  /** The link couldn't be read, so nothing can be said about it. */
  unreadable: boolean;
}

export type LinkCodeResult =
  | { ok: true; code: LinkCode }
  /** Linked already, in another tab for example. */
  | { ok: true; player: LinkedPlayer }
  | { ok: false; message: string };
export type UnlinkResult = { ok: true } | { ok: false; message: string };

/** What is typed in the game. */
export const linkCommand = (code: string): string => `/linktwitch ${code}`;

/**
 * What's left of a code when it's shown again. Going Back brings the page as it
 * was first sent, with the time left from then, so the card remembers when each
 * code it showed ends. `ends` and `now` are on the browser's own running clock.
 */
export const codeLeftMs = (code: LinkCode, ends: number | undefined, now: number): number =>
  ends === undefined ? code.leftMs : Math.min(code.leftMs, ends - now);

/** "9:05" */
export function timeLeft(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
