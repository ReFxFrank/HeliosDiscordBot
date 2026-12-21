import type { ReactNode } from 'react';
import type { MinecraftCardView, MinecraftPlayer } from '../../lib/minecraft-feed';
import { rankTone } from '../../lib/minecraft-format';
import { PlayerHead } from './player-head';

/**
 * Small pieces shared by the home page's Minecraft Mondays card and the
 * /minecraft page. Server components; the head is the only client island.
 */

export const NEW_TAB = <span className="sr-only"> (opens in a new tab)</span>;

export function External({
  href,
  className,
  children,
}: {
  href: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <a href={href} className={className} target="_blank" rel="noopener noreferrer">
      {children}
      {NEW_TAB}
    </a>
  );
}

const STATUS_WORDS = { online: 'Online', offline: 'Offline', unknown: 'Unknown' } as const;

/** The status in words, with a dot that only repeats what the word says. */
export function StatusPill({ status }: { status: MinecraftCardView['status'] }) {
  return (
    <span className={`hp-pill hp-mc-pill ${status === 'online' ? 'is-online' : 'is-offline'}`}>
      <span className="hp-dot" aria-hidden />
      <span className="sr-only">Server status: </span>
      {STATUS_WORDS[status]}
    </span>
  );
}

/** A frog-rank badge; the rank's name is always written, colour only decorates it. */
export function RankBadge({ player }: { player: Pick<MinecraftPlayer, 'rank' | 'rankName'> }) {
  if (!player.rankName) return null;
  return (
    <span className={`hp-mc-rank is-${rankTone(player.rank)}`}>
      <span className="sr-only">Rank: </span>
      {player.rankName}
    </span>
  );
}

/** Players online as head + name chips; "+N more" when the list is longer than shown. */
export function PlayerChips({
  players,
  more = 0,
  label,
  ranks = false,
}: {
  players: MinecraftPlayer[];
  more?: number;
  /** Names the list for screen readers. */
  label: string;
  /** Show each player's frog rank too. */
  ranks?: boolean;
}) {
  if (players.length === 0 && more <= 0) return null;
  return (
    <ul className="hp-mc-chips" aria-label={label}>
      {players.map((p) => (
        <li key={p.name} className="hp-mc-chip">
          <PlayerHead uuid={p.uuid} size={28} />
          <span className="hp-mc-chip-name">{p.name}</span>
          {ranks && <RankBadge player={p} />}
        </li>
      ))}
      {more > 0 && (
        <li className="hp-mc-chip hp-mc-chip-more">+{more.toLocaleString('en-US')} more</li>
      )}
    </ul>
  );
}
