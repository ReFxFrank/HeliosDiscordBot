import {
  MINECRAFT_MAP_EMBED_URL,
  MINECRAFT_MAP_URL,
  type MinecraftView,
} from '../../../lib/minecraft-feed';
import type { PublicEvents } from '../../../lib/minecraft-events';
import { Art } from '../art';
import { Ore } from './drawings';
import { Events } from './events';
import { Goal } from './goal';
import { Hero } from './hero';
import { Join } from './join';
import { Leaderboard } from './leaderboard';
import { LiveMap } from './live-map';
import { Rules } from './rules';
import { World } from './world';
import './minecraft.css';

/** Views of the map, in BlueMap's address format: map:x:y:z:distance:rotation:angle:tilt:ortho:mode. */
const MAP_VIEWS = [
  { label: 'Back to spawn', url: MINECRAFT_MAP_EMBED_URL },
  { label: 'Look from above', url: `${MINECRAFT_MAP_URL}/#world:-24:70:-50:600:0:0:0:1:flat` },
];

/**
 * The /minecraft page, inside PublicShell (which gives <main> the pg-minecraft
 * class): you start on an island in the sky and dig down through the ground.
 * Server-rendered from one MinecraftView, so nothing loads or shifts after the
 * first paint. Used by app/minecraft and /dev-preview/minecraft.
 */
export function MinecraftPage({
  view,
  invite,
  discordName,
  events,
  now,
  live = true,
  embedMap = true,
}: {
  view: MinecraftView;
  /** The community Discord's invite link, when one is set. */
  invite: string | null;
  discordName: string | null;
  /** What runs on the server right now, or null when nobody knows. */
  events: PublicEvents | null;
  /** When this page was made, for its first countdown. */
  now: number;
  /** False keeps `events` as given (previews). */
  live?: boolean;
  /** False leaves the map frame empty, so checking the layout never loads the live map. */
  embedMap?: boolean;
}) {
  const stops = [
    ['join', 'Join'],
    ['events', 'Events'],
    ['leaderboard', 'Leaderboard'],
    ...(view.goal ? [['goal', 'Goal']] : []),
    ['map', 'Map'],
    ['rules', 'Rules'],
  ];
  return (
    <World>
      <Hero view={view} />
      <div className="mc-ground">
        <nav className="mc-shaft" aria-label="Down the page">
          {stops.map(([id, label]) => (
            <a key={id} className="mc-stop" href={`#${id}`}>
              {label}
            </a>
          ))}
          <span className="mc-climber" aria-hidden="true">
            <Art n="peek" />
          </span>
        </nav>
        <Join view={view} invite={invite} discordName={discordName || 'Ribbit Retreat'} />
        <Events events={events} serverNow={now} offline={view.status === 'offline'} poll={live} />
        <Leaderboard view={view} />
        {view.goal && <Goal goal={view.goal} />}
        <section
          className={view.goal ? 'mc-layer mc-deep mc-on on-dark' : 'mc-layer mc-deep on-dark'}
          id="map"
          aria-labelledby="mc-map"
        >
          {!view.goal && <div className="mc-edge mc-e3" aria-hidden="true" />}
          <div className="d-wrap">
            <Ore n="diamond" top={250} />
            <div className="mc-map-h">
              <div>
                <h2 className="d-h2" id="mc-map">
                  Live map
                </h2>
                <p className="d-lead">
                  Fly around the world as it is right now. Drag to move, scroll or pinch to zoom.
                </p>
              </div>
              <a
                className="d-btn d-btn-paper"
                href={MINECRAFT_MAP_URL}
                target="_blank"
                rel="noopener noreferrer"
              >
                Open the full map<span className="sr"> (opens in a new tab)</span>
              </a>
            </div>
            <LiveMap
              title={`Live map of the ${view.server.name} Minecraft world`}
              views={MAP_VIEWS}
              embed={embedMap}
            />
          </div>
        </section>
        <Rules serverName={view.server.name} />
      </div>
    </World>
  );
}
