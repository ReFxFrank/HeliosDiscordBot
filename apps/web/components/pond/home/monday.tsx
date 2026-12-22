import type { CSSProperties } from 'react';
import { ArrowRight, Map, Moon } from 'lucide-react';
import { MINECRAFT_PAGE_PATH, type MinecraftCardView } from '../../../lib/minecraft-feed';
import { freshnessLine, playersOnlineText } from '../../../lib/minecraft-format';
import { Art } from '../art';
import { Address, Island } from './island';
import { PlayerHead } from './player-head';

/** Minecraft Mondays: is the community's server up, who is on, and how to join. */
export function Monday({ card }: { card: MinecraftCardView }) {
  const online = card.status === 'online';
  const fresh = freshnessLine(card);
  return (
    <section className="d-sec d-sage" id="minecraft" aria-labelledby="minecraft-title">
      <span className="d-scallop" style={{ '--c': 'var(--bg-sage)' } as CSSProperties} />
      <Island>
        <div className="mc-say">
          <h2 className="d-h2" id="minecraft-title">
            Minecraft Mondays
          </h2>
          <p className="d-lead">
            The community’s All the Mods 10 server. Come build with the pond!
          </p>
          <ul className="who" aria-label="On the server right now">
            <li className={online ? 'd-chip chip-on' : 'd-chip d-chip-quiet'}>
              {online ? <span className="d-dot" /> : <Moon aria-hidden className="i" size={18} />}
              {online
                ? playersOnlineText(card.onlineCount, card.maxPlayers)
                : card.status === 'unknown'
                  ? 'Couldn’t check the server just now'
                  : 'The server is offline right now'}
            </li>
            {online &&
              card.players.map((player) => (
                <li key={player.name} className="d-chip">
                  <PlayerHead uuid={player.uuid} />
                  {player.name}
                </li>
              ))}
            {online && card.morePlayers > 0 && (
              <li className="d-chip d-chip-quiet">
                +{card.morePlayers.toLocaleString('en-US')} more
              </li>
            )}
          </ul>
          {fresh && <p className="d-note">{fresh}</p>}
          <Address address={card.address} />
          <div className="hero-cta">
            {/* Full page loads: that page has its own Content-Security-Policy (next.config.ts). */}
            <a className="d-btn d-btn-paper" href={MINECRAFT_PAGE_PATH}>
              How to join
              <ArrowRight aria-hidden className="i" size={20} />
            </a>
            <a className="d-btn d-btn-paper" href={`${MINECRAFT_PAGE_PATH}#map`}>
              <Map aria-hidden className="i" size={20} />
              Live map
            </a>
          </div>
        </div>
        <div className="mc-isle" data-float="10" data-sway="0.6" aria-hidden>
          <svg className="isle" viewBox="0 0 460 400" focusable="false">
            <g stroke="#4a2c24" strokeWidth="6" strokeLinejoin="round">
              <path d="M230 96 L410 186 L230 276 L50 186 Z" fill="#8dbb73" />
              <path d="M50 186 L230 276 V372 L50 282 Z" fill="#b5735c" />
              <path d="M410 186 L230 276 V372 L410 282 Z" fill="#9b4a3c" />
              <path
                d="M50 186 L230 276 V300 L200 285 V298 L170 283 V268 L140 253 V270 L110 255 V240 L80 225 V236 L50 221 Z"
                fill="#6f9e5d"
              />
              <path
                d="M410 186 L230 276 V300 L260 285 V302 L290 287 V270 L320 255 V268 L350 253 V240 L380 225 V238 L410 223 Z"
                fill="#5a8a4b"
              />
            </g>
            <g stroke="#4a2c24" strokeWidth="6" strokeLinejoin="round">
              <path d="M340 98 L386 121 L340 144 L294 121 Z" fill="#8dbb73" />
              <path d="M294 121 L340 144 V190 L294 167 Z" fill="#6f9e5d" />
              <path d="M386 121 L340 144 V190 L386 167 Z" fill="#5a8a4b" />
            </g>
            <g fill="#6f9e5d">
              <path d="M140 180 l18 9 -18 9 -18 -9 Z" />
              <path d="M250 236 l18 9 -18 9 -18 -9 Z" />
            </g>
            <g fill="#7c3a2e">
              <path d="M296 296 l22 -11 v20 l-22 11 Z" />
              <path d="M360 262 l18 -9 v16 l-18 9 Z" />
            </g>
            <g fill="#a0624d">
              <path d="M92 252 l22 11 v18 l-22 -11 Z" />
              <path d="M168 304 l24 12 v18 l-24 -12 Z" />
            </g>
          </svg>
          <Art n="frog" className="isle-frog" />
        </div>
      </Island>
    </section>
  );
}
