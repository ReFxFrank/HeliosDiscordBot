import {
  formatPlaytime,
  rankForHours,
  type MinecraftRank,
  type MinecraftView,
} from '../../../lib/minecraft-feed';
import { playtimeSpoken, rankLadderText } from '../../../lib/minecraft-format';
import { Climb, type Climber } from './climb';
import { Ore, RankArt } from './drawings';

/** Pixels from the ground to where the highest rank's ledge ends. */
const RISE = 416;
/** Past this many ranks the ledges would sit on top of each other: they are listed instead. */
const MAX_LEDGES = 4;
/** A tower this tall in the left-hand columns would run into the heading. */
const TALL = 224;
const CAPS = ['#d9c7b8', '#cfe3bd', '#8dbb73', '#5a8a4b'];

/** Every player as a tower: one ledge per rank, and part of the way to the next. */
function climbers(view: MinecraftView): Climber[] {
  const { ranks, leaderboard } = view;
  const last = ranks[ranks.length - 1] as MinecraftRank;
  const top = Math.max(
    last.minHours * 2,
    last.minHours + 1,
    ...leaderboard.map((p) => p.playtimeHours ?? 0),
  );
  return leaderboard.map((p, i) => {
    const hours = p.playtimeHours ?? 0;
    const rank = rankForHours(hours, ranks);
    const at = ranks.findIndex((r) => r.id === rank.id);
    const next = ranks[at + 1];
    const to = next?.minHours ?? top;
    const part = Math.max(0, Math.min(1, (hours - rank.minHours) / (to - rank.minHours || 1)));
    const up = at + part;
    const time = formatPlaytime(p.playtimeHours);
    const says =
      p.playtimeHours === null
        ? `${p.name}: playtime unknown.`
        : next
          ? `${p.name}: ${time} played, ${formatPlaytime(Math.max(next.minHours - hours, 1 / 60))} to go until ${next.name}.`
          : `${p.name}: ${time} played. ${rank.name} is as high as it goes.`;
    return {
      name: p.name,
      uuid: p.uuid,
      rankName: p.rankName,
      time,
      spoken: `Number ${i + 1}: ${p.name}${p.rankName ? `, rank ${p.rankName}` : ''}, ${playtimeSpoken(p.playtimeHours)} played.`,
      says,
      height: Math.round((up * RISE) / ranks.length + 4),
      share: Math.max(6, Math.round((up / ranks.length) * 100)),
      cap: CAPS[Math.round((at / Math.max(1, ranks.length - 1)) * (CAPS.length - 1))] ?? '#8dbb73',
    };
  });
}

/** The frog ranks, highest first: ledges at the height their hours start, or a plain list. */
function Ledges({ ranks, ledged }: { ranks: MinecraftRank[]; ledged: boolean }) {
  const words = rankLadderText(ranks);
  return (
    <ul className={ledged ? 'mc-ledges' : 'mc-ledge-list'} aria-label="Frog ranks by playtime">
      {words
        .map((word, i) => {
          const rank = ranks[i] as MinecraftRank;
          const highest = i === ranks.length - 1;
          return (
            <li
              key={rank.id}
              className="mc-band"
              data-edge={highest || i === 0 ? 'none' : undefined}
              style={
                ledged
                  ? {
                      bottom: 30 + (i * RISE) / ranks.length,
                      width: i === 0 ? '100%' : i === 1 && !highest ? '83%' : '53%',
                    }
                  : undefined
              }
            >
              <div>
                <RankArt rank={rank.id} />
                <span>
                  <b>{word.name}</b>
                  <small>{word.range}</small>
                </span>
              </div>
            </li>
          );
        })
        .reverse()}
    </ul>
  );
}

export function Leaderboard({ view }: { view: MinecraftView }) {
  const players = view.detailsAvailable ? climbers(view) : [];
  const joined = view.uniquePlayers;
  const heading = (
    <h2 className="d-h2" id="mc-board">
      Playtime leaderboard
    </h2>
  );
  const lead = (
    <p className="d-lead">
      The pond’s most dedicated builders. Your frog rank grows with your playtime
      {view.detailsAvailable && joined !== null
        ? `, and ${joined.toLocaleString('en-US')} ${joined === 1 ? 'player has' : 'players have'} joined so far.`
        : '.'}
    </p>
  );

  return (
    <section className="mc-layer mc-stone on-dark" id="leaderboard" aria-labelledby="mc-board">
      <div className="mc-edge mc-e2" aria-hidden="true" />
      <div className="d-wrap">
        {/* Lower down only when the climb is there to stand beside. */}
        <Ore n="iron" top={players.length > 0 ? 210 : undefined} />
        {players.length > 0 ? (
          <Climb
            intro={
              <>
                {heading}
                {lead}
              </>
            }
            ladder={<Ledges ranks={view.ranks} ledged={view.ranks.length <= MAX_LEDGES} />}
            players={players}
            // From the fifth column on, the towers stand under the words.
            stacked={
              view.ranks.length > MAX_LEDGES || players.some((p, i) => i >= 4 && p.height > TALL)
            }
          />
        ) : (
          <div className="mc-empty">
            {heading}
            <p className="d-lead">
              {view.detailsAvailable
                ? 'No playtime recorded yet. Be the first on the board!'
                : 'The leaderboard isn’t available right now. It’ll be back once the server’s stats come in.'}
            </p>
            {view.detailsAvailable && <Ledges ranks={view.ranks} ledged={false} />}
          </div>
        )}
      </div>
    </section>
  );
}
