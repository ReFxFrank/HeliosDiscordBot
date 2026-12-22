import { xpProgress } from '@refx/shared';
import type {
  Sort,
  ViewerRow,
  ViewerView,
} from '../../../app/leaderboard/[guildId]/twitch/leaderboard-view';
import { memberAvatarUrl, type LeaderboardRow } from '../../leaderboard-list';

/**
 * What the pond leaderboard draws, whichever board it is. Everything is worded
 * here, on the server; the browser only gets the raw score back to place the
 * frogs and to say how far apart two people are.
 */

export type BoardKind = 'points' | 'watch' | 'xp';

export interface Racer {
  id: string;
  rank: number;
  name: string;
  /** The Twitch login, when it reads differently from the name. */
  login: string | null;
  /** The Twitch profile; Discord members have none. */
  href: string | null;
  avatar: string | null;
  /** What the board is ranked by: points, seconds watched or XP. */
  score: number;
  /** The score in words, and its unit ("17,218" + "Ribbits"). */
  value: string;
  unit: string;
  /** Under the score on the top three's cards, and under the name on a phone. */
  notes: string[];
  /** Twitch: the number the board is not ranked by. */
  other?: string;
  /** Discord: the level, how far into it, and what earned it. */
  level?: { name: string; done: number; label: string; msgs: string; minutes: string };
}

export interface Board {
  kind: BoardKind;
  /** What Twitch points are called here (unused on the Discord board). */
  currency: string;
  racers: Racer[];
}

export function twitchBoard(
  viewers: ViewerView[],
  rows: ViewerRow[],
  sort: Sort,
  currency: string,
): Board {
  return {
    kind: sort,
    currency,
    racers: viewers.map((viewer, i) => ({
      id: viewer.key,
      rank: viewer.rank,
      name: viewer.name,
      login: viewer.showLogin ? viewer.login : null,
      href: viewer.href,
      avatar: viewer.avatar,
      score: (sort === 'watch' ? rows[i]?.watchSeconds : rows[i]?.points) ?? 0,
      value: viewer.primaryValue,
      unit: viewer.primaryUnit,
      notes: [viewer.caption],
      other: sort === 'watch' ? viewer.pointsCell : viewer.watchCell,
    })),
  };
}

export function discordBoard(rows: LeaderboardRow[]): Board {
  const n = (value: number) => value.toLocaleString('en-US');
  return {
    kind: 'xp',
    currency: 'XP',
    racers: rows.map((row, i) => {
      const { level, current, needed } = xpProgress(row.xp);
      const msgs = n(row.messages);
      return {
        id: row.userId,
        rank: i + 1,
        name: row.username?.trim() || `User ${row.userId.slice(-4)}`,
        login: null,
        href: null,
        avatar: memberAvatarUrl(row.userId, row.avatar),
        score: row.xp,
        value: n(row.xp),
        unit: 'XP',
        notes: [`Level ${level}, ${msgs} msgs`, `${n(row.voiceMinutes)} voice min`],
        level: {
          name: `Level ${level}`,
          done: needed > 0 ? Math.min(1, current / needed) : 0,
          label: `${n(current)} of ${n(needed)} XP to level ${level + 1}`,
          msgs,
          minutes: `${n(row.voiceMinutes)} min`,
        },
      };
    }),
  };
}
