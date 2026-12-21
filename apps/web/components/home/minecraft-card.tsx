import {
  MINECRAFT_MAP_URL,
  MINECRAFT_PAGE_PATH,
  type MinecraftCardView,
} from '../../lib/minecraft-feed';
import { freshnessLine, playersOnlineText } from '../../lib/minecraft-format';
import { CopyAddress } from '../minecraft/copy-address';
import { External, PlayerChips, StatusPill } from '../minecraft/parts';
import { Leaf } from '../twitch/leaderboard/art';
import { RibbonHeading } from './art';
import '../minecraft/minecraft.css';

/**
 * The home page's small "Minecraft Mondays" section: is the community's
 * All the Mods 10 server up, who's on (a few heads), the address to copy,
 * and the way to the live map and the full /minecraft page. Presentational;
 * app/page.tsx loads the data (lib/minecraft-stats.ts) and leaves the
 * section out when the feature is off.
 */
export function MinecraftCard({ card }: { card: MinecraftCardView }) {
  const online = card.status === 'online';
  const fresh = freshnessLine(card);
  return (
    <section className="hp-section" id="minecraft" aria-labelledby="hp-minecraft">
      <div className="hp-wrap">
        <RibbonHeading id="hp-minecraft" tone="sage">
          Minecraft Mondays
        </RibbonHeading>
        <p className="hp-lead">The community’s All the Mods 10 server. Come build with the pond!</p>
        <article
          className="hp-card hp-card-feature hp-mc-card"
          aria-label="Minecraft server status"
        >
          <Leaf className="hp-mc-card-leaf" />
          <div className="hp-mc-card-status">
            <StatusPill status={card.status} />
            <p className="hp-mc-card-line">
              {online
                ? playersOnlineText(card.onlineCount, card.maxPlayers)
                : card.status === 'unknown'
                  ? 'Couldn’t check the server just now.'
                  : 'The server is offline right now.'}
            </p>
          </div>
          {online && (
            <PlayerChips
              players={card.players}
              more={card.morePlayers}
              label="Players online now"
            />
          )}
          {fresh && <p className="hp-mc-meta">{fresh}</p>}
          <CopyAddress address={card.address} />
          <div className="hp-mc-actions">
            <External href={MINECRAFT_MAP_URL} className="hp-btn hp-btn-primary hp-btn-sm">
              Live map
            </External>
            {/* A plain link, not next/link: /minecraft needs its own CSP (next.config.ts). */}
            <a href={MINECRAFT_PAGE_PATH} className="hp-btn hp-btn-cream hp-btn-sm">
              How to join &amp; leaderboard
              <span aria-hidden> →</span>
            </a>
          </div>
        </article>
      </div>
    </section>
  );
}
