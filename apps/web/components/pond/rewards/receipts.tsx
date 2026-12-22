import { rewardRefundLabel } from '@refx/shared';
import type { ViewerRedemptionRow, ViewerStanding } from '@refx/database';
import { formatAgo, formatWatchTime } from '../../../lib/twitch-points';
import { HISTORY_EMPTY_TEXT, historyStatus, standingNote } from '../../../lib/viewer-rewards';
import { TwitchAvatar } from '../../twitch/leaderboard/twitch-avatar';
import { count } from './items';
import { Zigzag } from './scenery';

const TONES = {
  'Being checked': undefined,
  Pending: 'wait',
  Done: 'ok',
  Refunded: 'back',
} as const;

/** The till roll: a viewer's own numbers, and what became of each thing they redeemed. */
export function Receipts({
  standing,
  history,
  currency,
  now,
  who,
}: {
  standing: ViewerStanding;
  history: readonly ViewerRedemptionRow[];
  currency: string;
  now: number;
  /** Their name and picture, on their own page. */
  who?: { name: string; avatar: string | null };
}) {
  const note = standingNote(standing.points, currency);
  return (
    <div className="till-roll">
      <div className="slit" aria-hidden />
      <div className="roll">
        <div className="stats-row">
          {who && (
            <>
              <TwitchAvatar src={who.avatar} name={who.name} size={56} eager />
              <b className="stats-who">{who.name}</b>
            </>
          )}
          <dl className="stats">
            <div>
              <dt>{currency}</dt>
              <dd className="num">{count(standing.points)}</dd>
            </div>
            <div>
              <dt>Rank</dt>
              <dd className="num">{standing.rank ? `#${count(standing.rank)}` : 'None yet'}</dd>
            </div>
            <div>
              <dt>Watch time</dt>
              <dd className="num">{formatWatchTime(standing.watchSeconds)}</dd>
            </div>
          </dl>
        </div>
        {note && <p className="roll-note">{note}</p>}
        {history.length === 0 ? (
          <p className="roll-empty">{HISTORY_EMPTY_TEXT}</p>
        ) : (
          <ol className="slips">
            {history.map((row) => {
              const status = historyStatus(row, rewardRefundLabel);
              return (
                <li key={row.id} data-in="rise">
                  <div className="row-h">
                    <span>{row.rewardTitle}</span>
                    <span className="pill" data-tone={TONES[status.label]}>
                      {status.label}
                    </span>
                  </div>
                  {row.input && <p className="row-text">“{row.input}”</p>}
                  <p className="row-m">
                    <span>{row.cost > 0 ? `${count(row.cost)} ${currency}` : 'Free'}</span>
                    <span>{row.source === 'WEB' ? 'Web' : 'Chat'}</span>
                    <time dateTime={row.createdAt.toISOString()}>
                      {formatAgo(row.createdAt.getTime(), now)}
                    </time>
                    {status.note && <span>{status.note}</span>}
                  </p>
                </li>
              );
            })}
          </ol>
        )}
      </div>
      <Zigzag />
    </div>
  );
}
