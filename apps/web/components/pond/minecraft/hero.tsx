import type { CSSProperties } from 'react';
import {
  MINECRAFT_MODPACK_URL,
  type MinecraftPlayer,
  type MinecraftView,
} from '../../../lib/minecraft-feed';
import { freshnessLine, playersOnlineText } from '../../../lib/minecraft-format';
import { Art } from '../art';
import { BigName } from '../big-name';
import { CopyAddress } from './copy-address';
import { FactIcon } from './drawings';
import { Island } from './island';
import { breakable } from './names';
import { PlayerHead } from './player-head';

const delay = (seconds: number) => ({ '--d': `${seconds}s` }) as CSSProperties;

/** Shirt, trousers: what somebody wears is picked from their name, so it stays theirs. */
const OUTFITS = [
  ['#e9a595', '#6b4632'],
  ['#8dbb73', '#4a2c24'],
  ['#7d6f68', '#3a2a24'],
  ['#f4b9c4', '#6f5aa8'],
  ['#c98f63', '#5a8a4b'],
  ['#9fd3cf', '#3a4a5c'],
  ['#f3c969', '#5a8a4b'],
  ['#fffaf0', '#4d6f8a'],
  ['#bfa9ea', '#6f5aa8'],
] as const;

function outfit(name: string): (typeof OUTFITS)[number] {
  let n = 0;
  for (const c of name) n = (n * 31 + c.charCodeAt(0)) % 997;
  return OUTFITS[n % OUTFITS.length] ?? OUTFITS[0];
}

interface Fact {
  n: 'pack' | 'version' | 'players' | 'day';
  label: string;
  value: string;
}

/** A blocky person wearing their own head. */
function Person({ player }: { player: MinecraftPlayer }) {
  const [shirt, trousers] = outfit(player.name);
  return (
    <span className="mc-man">
      <svg viewBox="0 0 74 124" aria-hidden="true">
        <g stroke="#4a2c24" strokeWidth="4" strokeLinejoin="round">
          <rect x="22" y="84" width="15" height="38" fill={trousers} />
          <rect x="37" y="84" width="15" height="38" fill={trousers} />
          <rect x="8" y="50" width="14" height="36" fill={shirt} />
          <rect x="52" y="50" width="14" height="36" fill={shirt} />
          <rect x="22" y="48" width="30" height="38" fill={shirt} />
        </g>
      </svg>
      <PlayerHead uuid={player.uuid} size={46} />
    </span>
  );
}

/** Who's on now, standing on the grass. */
function Folk({ view }: { view: MinecraftView }) {
  const online = view.status === 'online';
  const names = online ? view.online : [];
  const more = online ? Math.max(0, view.onlineCount - names.length) : 0;
  const nobody = !online
    ? 'The server is offline right now, so nobody’s on.'
    : view.onlineCount === 0
      ? 'Nobody’s on right now. Hop in and be the first!'
      : names.length === 0
        ? 'The server doesn’t list who’s on right now.'
        : null;
  const pingNote = view.source === 'ping' && !view.detailsAvailable;

  return (
    <div className="d-wrap mc-grass">
      <div className="mc-grass-t">
        <h2 className="d-h2" id="mc-online">
          Who’s on now
        </h2>
        {pingNote && (
          <p>Ranks, playtime and the leaderboard come back once the server’s stats do.</p>
        )}
      </div>
      {nobody ? (
        <div className="mc-nobody">
          <p>{nobody}</p>
          {/* Asleep only when there is nobody to wake. */}
          <Art n="frog" mood={online && view.onlineCount > 0 ? undefined : 'sleep'} w={120} />
        </div>
      ) : (
        <ul className="mc-folk" aria-label="Players online now">
          {names.map((player, i) => (
            <li key={player.name} className="mc-one" data-in="rise" style={delay(0.4 + i * 0.05)}>
              <span className="mc-tag">
                {breakable(player.name)}
                {player.rankName && (
                  <small>
                    <span className="sr">Rank: </span>
                    {player.rankName}
                  </small>
                )}
              </span>
              <Person player={player} />
            </li>
          ))}
          {more > 0 && (
            <li className="mc-more">
              <span className="mc-tag">+{more.toLocaleString('en-US')} more</span>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

/** The sky: the name, whether the server is up, its address, and the island. */
export function Hero({ view }: { view: MinecraftView }) {
  const { server } = view;
  const online = view.status === 'online';
  const fresh = freshnessLine(view);
  const facts: Fact[] = [
    { n: 'pack', label: 'Modpack', value: `${server.modpack} ${server.modpackVersion}` },
    { n: 'version', label: 'Minecraft', value: server.minecraft },
  ];
  if (view.uniquePlayers !== null) {
    facts.push({
      n: 'players',
      label: 'Players so far',
      value: view.uniquePlayers.toLocaleString('en-US'),
    });
  }
  if (server.worldDay !== null) {
    facts.push({ n: 'day', label: 'World day', value: server.worldDay.toLocaleString('en-US') });
  }

  return (
    <section className="mc-sky gingham" id="status" aria-label="Minecraft Mondays">
      <svg
        className="mc-hills"
        viewBox="0 0 1440 330"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <path
          d="M0 120 H120 V80 H290 V40 H460 V84 H640 V130 H820 V90 H980 V46 H1180 V92 H1330 V60 H1440 V330 H0 Z"
          fill="#dbe7c9"
        />
        <path
          d="M0 214 H180 V174 H380 V214 H560 V252 H760 V206 H960 V166 H1140 V210 H1300 V176 H1440 V330 H0 Z"
          fill="#c4d9ae"
        />
      </svg>
      <span className="mc-cloud" style={{ left: '52%', top: 44, width: 120 }} aria-hidden="true">
        <span data-float="7">
          <Art n="cloud" />
        </span>
      </span>
      <span className="mc-cloud" style={{ right: '2%', top: 150, width: 150 }} aria-hidden="true">
        <span data-float="9">
          <Art n="cloud" />
        </span>
      </span>
      <div className="d-wrap mc-hero">
        <div className="mc-say">
          <BigName t="Minecraft Mondays" />
          <p className="d-lead" data-in="rise" style={delay(0.15)}>
            Our {server.modpack} server for the whole pond. Come build, explore and hang out!
          </p>
          <div className="mc-status" data-in="rise" style={delay(0.2)}>
            <span className={online ? 'd-chip d-chip-sage' : 'd-chip mc-off'}>
              <span className="d-dot" aria-hidden />
              <span className="sr">Server status: </span>
              {online ? 'Online' : 'Offline'}
            </span>
            <span>
              {online
                ? playersOnlineText(view.onlineCount, view.maxPlayers)
                : 'The server is offline right now.'}
            </span>
            {fresh && <small>{fresh}</small>}
          </div>
          <div data-in="rise" style={delay(0.25)} className="mc-say-addr">
            <CopyAddress address={view.address} />
          </div>
          <div className="mc-cta" data-in="rise" style={delay(0.3)}>
            <a className="d-btn" href="#map">
              Live map
            </a>
            <a
              className="d-btn d-btn-paper"
              href={MINECRAFT_MODPACK_URL}
              target="_blank"
              rel="noopener noreferrer"
            >
              Get the modpack<span className="sr"> (opens in a new tab)</span>
            </a>
          </div>
          <dl className="mc-bar" data-in="rise" style={delay(0.35)}>
            {facts.map((fact) => (
              <div key={fact.n}>
                <FactIcon n={fact.n} />
                <dt>{fact.label}</dt>
                <dd>{fact.value}</dd>
              </div>
            ))}
          </dl>
          <nav className="mc-jump" aria-label="On this page">
            <a href="#join">Join</a>
            <a href="#events">Events</a>
            <a href="#leaderboard">Leaderboard</a>
            {view.goal && <a href="#goal">Goal</a>}
            <a href="#map">Map</a>
            <a href="#rules">Rules</a>
          </nav>
        </div>
        <Island />
      </div>
      <Folk view={view} />
    </section>
  );
}
