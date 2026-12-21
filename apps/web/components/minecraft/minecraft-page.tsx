import { Fragment, type ReactNode } from 'react';
import {
  MINECRAFT_MAP_EMBED_URL,
  MINECRAFT_MAP_URL,
  MINECRAFT_MODPACK_URL,
  formatPlaytime,
  type MinecraftGoal,
  type MinecraftView,
} from '../../lib/minecraft-feed';
import {
  formatAmount,
  freshnessLine,
  playersOnlineText,
  playtimeSpoken,
  rankLadderText,
  rankTone,
} from '../../lib/minecraft-format';
import { Glyph, RibbonHeading, StarSticker } from '../home/art';
import { fredoka } from '../home/fonts';
import { Frog, Leaf } from '../twitch/leaderboard/art';
import { nunito } from '../twitch/public-theme';
import { CopyAddress } from './copy-address';
import { External, PlayerChips, RankBadge, StatusPill } from './parts';
import { PlayerHead } from './player-head';
import '../home/home.css';
import './minecraft.css';

/**
 * The public /minecraft page for the community's All the Mods 10 server
 * ("Minecraft Mondays"), in the homepage's cream look: live status and how
 * to join, the playtime leaderboard with frog ranks, the community goal, the
 * live BlueMap map and the server rules. Server-rendered from one
 * MinecraftView (lib/minecraft-stats.ts), so nothing loads or shifts after
 * the first paint; the copy button and the heads' frog fallback are the only
 * client islands. Links to the homepage are plain <a>s, not next/link, so "/"
 * loads with its own CSP (next.config.ts). Used by app/minecraft and the fixture-driven
 * /dev-preview/minecraft, so the two can't drift.
 */

/** The server rules, exactly as the community wrote them, in order. */
export const MINECRAFT_RULES = [
  'Be kind',
  'Keep chat stream-friendly',
  'No griefing or stealing',
  'Ask before building near others',
  'No laggy farms',
  'Listen to the mods',
  'Have fun!',
] as const;

export interface MinecraftPageSite {
  /** The wordmark's label (the homepage channel's name). */
  name: string;
  /** Where the wordmark goes ("/"), or null when "/" serves no homepage here. */
  homeHref: string | null;
  /** The community Discord's invite link, when one is set. */
  invite: string | null;
  /** The Discord server's name ("Ribbit Retreat"). */
  discordName: string | null;
}

/** The address with line-break chances before each dot, so a phone wraps it at ".com", not mid-word. */
function breakableAddress(address: string): ReactNode {
  return address.split('.').map((part, i) => (
    <Fragment key={i}>
      {i > 0 && (
        <>
          <wbr />.
        </>
      )}
      {part}
    </Fragment>
  ));
}

function GoalBlock({ goal }: { goal: MinecraftGoal }) {
  const shown = Math.min(goal.progress, goal.target);
  const numbers = `${formatAmount(goal.progress)} / ${formatAmount(goal.target)} ${goal.itemName}`;
  return (
    <section className="hp-section hp-band-blush" id="goal" aria-labelledby="mc-goal">
      <div className="hp-wrap">
        <RibbonHeading id="mc-goal" tone="blush">
          Community goal
        </RibbonHeading>
        <p className="hp-lead">A goal the whole server works on together.</p>
        <article className="hp-card hp-card-feature hp-mc-goal" aria-labelledby="mc-goal-name">
          <div className="hp-mc-goal-head">
            <h3 id="mc-goal-name" className="hp-card-title">
              {goal.name}
            </h3>
            {goal.complete && (
              <span className="hp-pill hp-mc-pill is-online">
                <StarSticker className="hp-mc-pill-star" />
                Complete!
              </span>
            )}
          </div>
          <div
            className={`hp-mc-bar${goal.complete ? ' is-complete' : ''}`}
            role="progressbar"
            aria-labelledby="mc-goal-name"
            aria-valuemin={0}
            aria-valuemax={goal.target}
            aria-valuenow={shown}
            aria-valuetext={`${numbers}, ${goal.percent}%${goal.complete ? ', complete' : ''}`}
          >
            <span className="hp-mc-bar-fill" style={{ width: `${goal.percent}%` }} />
          </div>
          <p className="hp-mc-goal-nums">
            <span>{numbers}</span>
            <span className="hp-mc-goal-pct">{goal.percent}%</span>
          </p>
          {(goal.rewards.length > 0 || goal.topDonors.length > 0) && (
            <div className="hp-mc-goal-cols">
              {goal.rewards.length > 0 && (
                <div>
                  <h4 className="hp-mc-h4">
                    {goal.complete ? 'Rewards' : 'Rewards when it’s done'}
                  </h4>
                  <ul className="hp-mc-rewards">
                    {goal.rewards.map((r, i) => (
                      <li key={`${r.item ?? r.itemName}-${i}`}>
                        <StarSticker className="hp-perk-star" />
                        <span>
                          <strong>{formatAmount(r.count)} ×</strong> {r.itemName}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {goal.topDonors.length > 0 && (
                <div>
                  <h4 className="hp-mc-h4">Top donors</h4>
                  <ol className="hp-mc-donors" role="list">
                    {goal.topDonors.map((d) => (
                      <li key={d.name}>
                        <PlayerHead uuid={d.uuid} size={28} />
                        <span className="hp-mc-donor-name">{d.name}</span>
                        <span className="hp-mc-donor-amount">{formatAmount(d.amount)}</span>
                      </li>
                    ))}
                  </ol>
                </div>
              )}
            </div>
          )}
        </article>
      </div>
    </section>
  );
}

export function MinecraftPage({
  view,
  site,
  embedMap = true,
}: {
  view: MinecraftView;
  site: MinecraftPageSite;
  /** False leaves the map frame empty (a preview option, so checking the layout never loads the live map). */
  embedMap?: boolean;
}) {
  const { server } = view;
  const online = view.status === 'online';
  const fresh = freshnessLine(view);
  const discordName = site.discordName || 'Ribbit Retreat';
  const ladder = rankLadderText(view.ranks);
  const nav = [
    { href: '#status', label: 'Status' },
    { href: '#join', label: 'Join' },
    { href: '#leaderboard', label: 'Leaderboard' },
    ...(view.goal ? [{ href: '#goal', label: 'Goal' }] : []),
    { href: '#map', label: 'Map' },
    { href: '#rules', label: 'Rules' },
  ];
  const wordmark = (
    <>
      <Frog className="hp-wordmark-frog" />
      <span className="hp-wordmark-label">{site.name}</span>
    </>
  );

  return (
    <div className={`hp hp-mc-page ${nunito.variable} ${fredoka.variable}`}>
      <a className="hp-skip" href="#main">
        Skip to content
      </a>

      <header className="hp-nav">
        <div className="hp-wrap hp-nav-inner">
          {site.homeHref ? (
            <a className="hp-wordmark" href={site.homeHref}>
              {wordmark}
              <span className="sr-only"> home</span>
            </a>
          ) : (
            <span className="hp-wordmark">{wordmark}</span>
          )}
          <nav aria-label="Sections" className="hp-nav-links">
            <ul>
              {nav.map((item) => (
                <li key={item.href}>
                  <a href={item.href}>{item.label}</a>
                </li>
              ))}
            </ul>
          </nav>
        </div>
      </header>

      <main id="main">
        {/* ── a. Live status ───────────────────────────────────────────── */}
        <section className="hp-hero hp-mc-hero" id="status" aria-labelledby="mc-title">
          <div className="hp-hero-deco" aria-hidden>
            <Leaf className="hp-leaf hp-leaf-1" />
            <Leaf className="hp-leaf hp-leaf-4" />
            <StarSticker className="hp-float-star hp-float-star-1" />
            <StarSticker className="hp-float-star hp-float-star-2" />
          </div>
          <div className="hp-wrap">
            <div className="hp-hero-card hp-mc-hero-card">
              <Frog awake className="hp-mc-hero-frog" />
              <p className="hp-eyebrow">{server.name} Minecraft server</p>
              <h1 id="mc-title" className="hp-name hp-mc-title">
                Minecraft Mondays
              </h1>
              <p className="hp-tagline">
                Our {server.modpack} server for the whole pond. Come build, explore and hang out!
              </p>

              <div className="hp-mc-status">
                <StatusPill status={view.status} />
                <p className="hp-mc-status-line">
                  {online
                    ? playersOnlineText(view.onlineCount, view.maxPlayers)
                    : 'The server is offline right now.'}
                </p>
              </div>
              {fresh && <p className="hp-mc-meta">{fresh}</p>}

              <dl className="hp-mc-facts">
                <div>
                  <dt>Modpack</dt>
                  <dd>
                    {server.modpack} {server.modpackVersion}
                  </dd>
                </div>
                <div>
                  <dt>Minecraft</dt>
                  <dd>{server.minecraft}</dd>
                </div>
                {view.uniquePlayers !== null && (
                  <div>
                    <dt>Players so far</dt>
                    <dd>{view.uniquePlayers.toLocaleString('en-US')}</dd>
                  </div>
                )}
                {view.server.worldDay !== null && (
                  <div>
                    <dt>World day</dt>
                    <dd>{view.server.worldDay.toLocaleString('en-US')}</dd>
                  </div>
                )}
              </dl>

              <CopyAddress address={view.address} />

              <div className="hp-cta hp-mc-cta">
                <External href={MINECRAFT_MAP_URL} className="hp-btn hp-btn-primary">
                  Live map
                </External>
                <External href={MINECRAFT_MODPACK_URL} className="hp-btn hp-btn-cream">
                  Get the modpack
                </External>
              </div>
            </div>
          </div>
        </section>

        <section className="hp-section" id="join" aria-labelledby="mc-join">
          <div className="hp-wrap">
            <RibbonHeading id="mc-join" tone="sage" frog>
              Come play
            </RibbonHeading>
            <div className="hp-mc-join">
              <article className="hp-card hp-mc-online" aria-labelledby="mc-online">
                <h3 id="mc-online" className="hp-card-title">
                  Who’s on now
                </h3>
                {!online ? (
                  <p className="hp-body">The server is offline right now, so nobody’s on.</p>
                ) : view.onlineCount === 0 ? (
                  <p className="hp-body">Nobody’s on right now. Hop in and be the first!</p>
                ) : (
                  <>
                    <PlayerChips
                      players={view.online}
                      more={Math.max(0, view.onlineCount - view.online.length)}
                      label="Players online now"
                      ranks
                    />
                    {view.online.length === 0 && (
                      <p className="hp-mc-meta">The server doesn’t list who’s on right now.</p>
                    )}
                  </>
                )}
                {view.source === 'ping' && !view.detailsAvailable && (
                  <p className="hp-mc-meta">
                    Ranks, playtime and the leaderboard come back once the server’s stats do.
                  </p>
                )}
              </article>

              <article className="hp-card hp-card-feature hp-mc-howto" aria-labelledby="mc-howto">
                <h3 id="mc-howto" className="hp-card-title">
                  How to join
                </h3>
                <ol className="hp-rules-list hp-mc-steps" role="list">
                  <li>
                    <span className="hp-rule-num" aria-hidden>
                      1
                    </span>
                    <span>
                      <span className="sr-only">Step 1: </span>
                      Install{' '}
                      <External href={MINECRAFT_MODPACK_URL}>
                        {server.modpack} {server.modpackVersion}
                      </External>{' '}
                      from CurseForge.
                    </span>
                  </li>
                  <li>
                    <span className="hp-rule-num" aria-hidden>
                      2
                    </span>
                    <span>
                      <span className="sr-only">Step 2: </span>
                      Join the{' '}
                      {site.invite ? (
                        <External href={site.invite}>{discordName} Discord</External>
                      ) : (
                        <>{discordName} Discord</>
                      )}{' '}
                      and verify as a Tadpole.
                    </span>
                  </li>
                  <li>
                    <span className="hp-rule-num" aria-hidden>
                      3
                    </span>
                    <span>
                      <span className="sr-only">Step 3: </span>
                      In Minecraft, go to <strong>Multiplayer → Add Server</strong> and enter{' '}
                      <code className="hp-mc-inline-code">{breakableAddress(view.address)}</code>.
                    </span>
                  </li>
                </ol>
                <p className="hp-mc-note">
                  Only verified Tadpoles can join: the server checks your Discord link. The first
                  time you join, the server will give you a code to verify in the Discord.
                </p>
                {site.invite && (
                  <External
                    href={site.invite}
                    className="hp-btn hp-btn-discord hp-btn-wide hp-mc-discord"
                  >
                    <Glyph name="discord" />
                    Join {discordName}
                  </External>
                )}
              </article>
            </div>
          </div>
        </section>

        {/* ── b. Playtime leaderboard ──────────────────────────────────── */}
        <section className="hp-section hp-band-sage" id="leaderboard" aria-labelledby="mc-board">
          <div className="hp-wrap">
            <RibbonHeading id="mc-board" tone="salmon">
              Playtime leaderboard
            </RibbonHeading>
            <p className="hp-lead">
              The pond’s most dedicated builders. Your frog rank grows with your playtime.
            </p>
            <div className="hp-card hp-mc-board-card">
              {!view.detailsAvailable ? (
                <p className="hp-body hp-mc-empty">
                  The leaderboard isn’t available right now. It’ll be back once the server’s stats
                  come in.
                </p>
              ) : view.leaderboard.length === 0 ? (
                <p className="hp-body hp-mc-empty">
                  No playtime recorded yet. Be the first on the board!
                </p>
              ) : (
                <ol className="hp-mc-board" role="list" aria-label="Top players by playtime">
                  {view.leaderboard.map((p, i) => (
                    <li key={p.name} className={i < 3 ? 'is-top' : undefined}>
                      <span className="hp-mc-pos" aria-hidden>
                        {i + 1}
                      </span>
                      <span className="sr-only">Number {i + 1}: </span>
                      <PlayerHead uuid={p.uuid} size={32} />
                      <span className="hp-mc-board-who">
                        <span className="hp-mc-board-name">{p.name}</span>
                        <RankBadge player={p} />
                      </span>
                      <span className="hp-mc-hours">
                        <span aria-hidden>{formatPlaytime(p.playtimeHours)}</span>
                        <span className="sr-only">, {playtimeSpoken(p.playtimeHours)} played</span>
                      </span>
                    </li>
                  ))}
                </ol>
              )}
              <div className="hp-mc-board-foot">
                {view.detailsAvailable && view.uniquePlayers !== null && (
                  <p className="hp-mc-meta">
                    {view.uniquePlayers === 1
                      ? '1 player has joined the server so far.'
                      : `${view.uniquePlayers.toLocaleString('en-US')} players have joined the server so far.`}
                  </p>
                )}
                <div className="hp-mc-ladder-wrap">
                  <h3 className="hp-mc-h4" id="mc-ranks">
                    Frog ranks by playtime
                  </h3>
                  <ul className="hp-mc-ladder" aria-labelledby="mc-ranks">
                    {ladder.map((r, i) => (
                      <li key={r.name}>
                        <span className={`hp-mc-rank is-${rankTone(view.ranks[i]?.id ?? null)}`}>
                          {r.name}
                        </span>
                        <span className="hp-mc-ladder-range">{r.range}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ── c. Community goal (hidden without one) ───────────────────── */}
        {view.goal && <GoalBlock goal={view.goal} />}

        {/* ── d. Live map and rules ────────────────────────────────────── */}
        <section className="hp-section" id="map" aria-labelledby="mc-map">
          <div className="hp-wrap">
            <RibbonHeading id="mc-map" tone="sage">
              Live map
            </RibbonHeading>
            <p className="hp-lead">
              Fly around the world as it is right now. Drag to move, scroll or pinch to zoom.
            </p>
            <div className="hp-mc-map">
              <p className="hp-mc-map-fallback">
                Loading the live map… If it doesn’t show up, open the full map below.
              </p>
              {embedMap && (
                <iframe
                  src={MINECRAFT_MAP_EMBED_URL}
                  title={`Live map of the ${server.name} Minecraft world`}
                  loading="lazy"
                  referrerPolicy="strict-origin-when-cross-origin"
                  sandbox="allow-scripts allow-same-origin allow-popups allow-pointer-lock"
                  allowFullScreen
                />
              )}
            </div>
            <p className="hp-more">
              <External href={MINECRAFT_MAP_URL} className="hp-btn hp-btn-cream">
                Open the full map
              </External>
            </p>
          </div>
        </section>

        <section className="hp-section hp-band-blush" id="rules" aria-labelledby="mc-rules">
          <div className="hp-wrap">
            <RibbonHeading id="mc-rules" tone="salmon" frog>
              Server rules
            </RibbonHeading>
            <div className="hp-card hp-rules hp-mc-rules">
              <ol className="hp-rules-list" role="list">
                {MINECRAFT_RULES.map((rule, i) => (
                  <li key={rule}>
                    <span className="hp-rule-num" aria-hidden>
                      {i + 1}
                    </span>
                    <span>
                      <span className="sr-only">Rule {i + 1}: </span>
                      {rule}
                    </span>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </section>
      </main>

      <footer className="hp-footer hp-mc-footer">
        <div className="hp-wrap hp-mc-footer-row">
          <p className="hp-footer-name">Minecraft Mondays</p>
          <nav aria-label="More links">
            <ul className="hp-mc-footer-links">
              {site.homeHref && (
                <li>
                  <a href={site.homeHref}>Back to the homepage</a>
                </li>
              )}
              <li>
                <External href={MINECRAFT_MAP_URL}>Live map</External>
              </li>
              {site.invite && (
                <li>
                  <External href={site.invite}>Discord</External>
                </li>
              )}
            </ul>
          </nav>
        </div>
        <div className="hp-wrap hp-footer-base">
          <p>Made with love for the {server.name} community.</p>
          <p>
            Not an official Minecraft product. Not approved by or associated with Mojang or
            Microsoft.
          </p>
        </div>
      </footer>
    </div>
  );
}
