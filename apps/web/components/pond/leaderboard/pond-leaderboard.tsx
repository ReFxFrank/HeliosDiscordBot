import type { ReactNode } from 'react';
import { BigName } from '../big-name';
import { PublicShell, type PondSite } from '../public-shell';
import { BoardTabs, type BoardTab } from './board-tabs';
import type { Board, BoardKind } from './model';
import { Race } from './race';
import './leaderboard.css';

/**
 * The leaderboards on the froggo theme: the Twitch one (by points or watch
 * time) and the Discord XP one, told apart by their tabs. Both pages load
 * their own rows and hand them here.
 */

/**
 * The tabs to the boards that are public: the Twitch one in both orders, and
 * the Discord one. Nothing when there is only one board and one order.
 */
export function boardTabs(
  current: BoardKind,
  currency: string,
  twitch: { points: string; watch: string } | null,
  discord: string | null,
): BoardTab[] {
  const tabs: BoardTab[] = [
    ...(twitch
      ? [
          { key: 'points', label: currency, href: twitch.points },
          { key: 'watch', label: 'Watch time', href: twitch.watch },
        ]
      : []),
    ...(discord ? [{ key: 'xp', label: 'Discord levels', href: discord }] : []),
  ].map((tab) => ({ ...tab, current: tab.key === current }));
  return tabs.length > 1 ? tabs : [];
}

export function PondLeaderboard({
  site,
  board,
  tabs,
  lead,
  shop,
}: {
  site: PondSite;
  board: Board;
  tabs: BoardTab[];
  /** The line under the heading: what ranks, and whose viewers or members. */
  lead: ReactNode;
  shop: { href: string; label: string } | null;
}) {
  return (
    <PublicShell site={site} className="pg-leaderboard">
      <Race
        board={board}
        shop={shop}
        head={
          <div className="top-say" key="head">
            <div className="top-title">
              <BigName t="Leaderboard" className="lb-name" />
              <p className="d-lead">{lead}</p>
            </div>
            {tabs.length > 0 && <BoardTabs tabs={tabs} />}
          </div>
        }
      />
    </PublicShell>
  );
}
