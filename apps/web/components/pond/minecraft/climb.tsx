'use client';

import { useState, type CSSProperties, type ReactNode } from 'react';
import { clsx } from 'clsx';
import { breakable } from './names';
import { PlayerHead } from './player-head';

/** One tower of the climb, worked out on the server (leaderboard.tsx). */
export interface Climber {
  name: string;
  uuid: string | null;
  rankName: string | null;
  /** "63.4 h" */
  time: string;
  /** What a screen reader hears for the whole tower. */
  spoken: string;
  /** What pressing it says: how far to the next rank. */
  says: string;
  /** Tower height in pixels, and the same as a share of the top (for the phone's bars). */
  height: number;
  share: number;
  cap: string;
}

/** The playtime leaderboard as a climb: the more hours, the higher you stand. */
export function Climb({
  intro,
  ladder,
  players,
  stacked,
}: {
  intro: ReactNode;
  /** The rank ledges behind the towers. */
  ladder: ReactNode;
  players: Climber[];
  /** Towers tall enough to reach the words: the words go above the climb. */
  stacked: boolean;
}) {
  const [on, setOn] = useState<string | null>(null);
  const chosen = players.find((p) => p.name === on);
  return (
    <div className={clsx('mc-climb', stacked && 'is-stacked')}>
      <div className="mc-climb-t">
        {intro}
        <p className="mc-sign" role="status">
          {chosen ? chosen.says : 'Press a climber to see how far their next rank is.'}
        </p>
      </div>
      <div className="mc-climb-stage">
        {ladder}
        <ol className="mc-cols" aria-label="Top players by playtime">
          {players.map((p, i) => {
            const d = `${((players.length - 1 - i) * 0.06).toFixed(2)}s`;
            return (
              <li key={p.name}>
                <button
                  type="button"
                  className="mc-col"
                  style={
                    {
                      '--h': `${p.height}px`,
                      '--w': `${p.share}%`,
                      '--cap': p.cap,
                      '--d': d,
                    } as CSSProperties
                  }
                  aria-pressed={on === p.name}
                  onClick={() => setOn(on === p.name ? null : p.name)}
                >
                  <span className="sr">{p.spoken}</span>
                  <span className="mc-top" aria-hidden data-in="rise">
                    <b>
                      {breakable(p.name)}
                      {p.rankName && <span className="mc-rk">{p.rankName}</span>}
                    </b>
                    <small>{p.time}</small>
                    <span className="mc-head">
                      <PlayerHead uuid={p.uuid} size={40} />
                    </span>
                  </span>
                  <span className="mc-tower" aria-hidden data-in="growup" />
                  <span className="mc-pos" aria-hidden>
                    {i + 1}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
