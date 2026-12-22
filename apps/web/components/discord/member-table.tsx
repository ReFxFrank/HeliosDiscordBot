import { xpProgress } from '@refx/shared';
import { memberAvatarUrl, type LeaderboardRow } from '../leaderboard-list';
import { Card } from '../ui/glass-card';
import { EmptyState } from '../ui/empty-state';
import './modules.css';

const PLACES = ['is-gold', 'is-info', 'is-warn'];

/** Ranked leaderboard table with avatars, levels and progress to the next one. */
export function MemberTable({ rows }: { rows: LeaderboardRow[] }) {
  if (rows.length === 0) {
    return (
      <Card>
        <EmptyState
          title="No XP earned yet"
          description="The leaderboard fills up as members chat and join voice."
        />
      </Card>
    );
  }

  return (
    <Card>
      <div className="n-scroll">
        <table className="n-table dx-ranks">
          <thead>
            <tr>
              <th scope="col">Rank</th>
              <th scope="col">Member</th>
              <th scope="col">Level</th>
              <th scope="col">XP</th>
              <th scope="col" className="dx-wide">
                Messages
              </th>
              <th scope="col" className="dx-wide">
                Voice
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => {
              const { level, current, needed } = xpProgress(row.xp);
              const ratio = needed > 0 ? Math.min(1, current / needed) : 0;
              const name = row.username?.trim() || `User ${row.userId.slice(-4)}`;
              return (
                <tr key={row.userId}>
                  <td>
                    <span className={`n-badge dx-num ${PLACES[index] ?? ''}`}>{index + 1}</span>
                  </td>
                  <td>
                    <span className="dx-member">
                      <img src={memberAvatarUrl(row.userId, row.avatar)} alt="" />
                      <span>
                        {name}
                        {/* Phones have no room for the last two columns. */}
                        <small className="dx-narrow dx-hint">
                          {row.messages.toLocaleString()} messages,{' '}
                          {row.voiceMinutes.toLocaleString()} voice min
                        </small>
                      </span>
                    </span>
                  </td>
                  <td>
                    <b className="dx-num">{level}</b>
                    <span
                      className="dx-bar"
                      title={`${Math.round(ratio * 100)}% of the way to level ${level + 1}`}
                    >
                      <i style={{ width: `${Math.round(ratio * 100)}%` }} />
                    </span>
                  </td>
                  <td className="dx-num">{row.xp.toLocaleString()}</td>
                  <td className="dx-num dx-wide">{row.messages.toLocaleString()}</td>
                  <td className="dx-num dx-wide">{row.voiceMinutes.toLocaleString()} min</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
