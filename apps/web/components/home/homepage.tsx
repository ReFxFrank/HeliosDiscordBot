import type { ReactNode } from 'react';
import Link from 'next/link';
import { HOMEPAGE_SOCIALS, type HomepageSocialKey } from '@refx/shared';
import type { HomepageView, PondPage } from '../../lib/homepage';
import { MINECRAFT_PAGE_PATH, type MinecraftCardView } from '../../lib/minecraft-feed';
import { formatStreamLength } from '../../lib/stream-schedule';
import { SHORT_DASHBOARD_PATH, homeGuildId } from '../../lib/dashboard-paths';
import { Blossom, Frog, Leaf } from '../twitch/leaderboard/art';
import { nunito } from '../twitch/public-theme';
import { Glyph, RibbonHeading, StarSticker, type GlyphName } from './art';
import { fredoka } from './fonts';
import { MinecraftCard } from './minecraft-card';
import { ModsButton } from './mods-button';
import { NextStreamLine, ScheduleWeek } from './schedule-islands';
import './home.css';

/**
 * The streamer's public homepage: hero with live status, weekly schedule,
 * about, the Discord community and pond rules, the Minecraft Mondays card
 * (when there is one, minecraft-card.tsx), the channel's other public
 * pages, top clips, socials and a footer. Server-rendered; only the time-zone
 * bits are client islands (schedule-islands.tsx). Used by "/" and by the
 * fixture-driven /dev-preview/home.
 */

const NEW_TAB = <span className="sr-only"> (opens in a new tab)</span>;

function External({
  href,
  className,
  children,
}: {
  href: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <a href={href} className={className} target="_blank" rel="noopener noreferrer">
      {children}
      {NEW_TAB}
    </a>
  );
}

const SOCIAL_GLYPHS: Record<HomepageSocialKey, GlyphName> = {
  youtube: 'youtube',
  tiktok: 'tiktok',
  twitter: 'twitter',
  instagram: 'instagram',
  bluesky: 'bluesky',
  kofi: 'kofi',
};

const SOCIAL_LABELS: Record<HomepageSocialKey, string> = {
  youtube: 'YouTube',
  tiktok: 'TikTok',
  twitter: 'X (Twitter)',
  instagram: 'Instagram',
  bluesky: 'Bluesky',
  kofi: 'Ko-fi',
};

function clipLength(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function PondPageArt({ page }: { page: PondPage }) {
  if (page.key === 'leaderboard') return <Frog awake className="hp-page-art" />;
  if (page.key === 'emotes') return <Blossom className="hp-page-art" />;
  if (page.key === 'rewards' || page.key === 'tts') return <StarSticker className="hp-page-art" />;
  return <Leaf className="hp-page-art" />;
}

/** Structured data for search engines: the streamer and where else to find them. */
function jsonLd(view: HomepageView, twitchUrl: string, sameAs: string[]): string {
  const data = {
    '@context': 'https://schema.org',
    '@type': 'ProfilePage',
    ...(view.origin ? { url: `${view.origin}/` } : {}),
    mainEntity: {
      '@type': 'Person',
      name: view.displayName,
      alternateName: view.channel,
      description: view.homepage.tagline || undefined,
      ...(view.avatar ? { image: view.avatar } : {}),
      sameAs: [twitchUrl, ...sameAs],
    },
  };
  // "<" escaped so text in the settings can never close the script tag.
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

export function Homepage({
  view,
  minecraft = null,
}: {
  view: HomepageView;
  /** The Minecraft Mondays card (lib/minecraft-stats.ts loadMinecraftCard); null leaves it out. */
  minecraft?: MinecraftCardView | null;
}) {
  const { homepage, live, clips, pages } = view;
  const twitchUrl = `https://www.twitch.tv/${encodeURIComponent(view.channel)}`;
  const invite = homepage.discord.invite;
  const socials = HOMEPAGE_SOCIALS.filter((s) => homepage.socials[s.key]).map((s) => ({
    key: s.key,
    url: homepage.socials[s.key],
  }));
  const isLive = live.status === 'live';
  const stream = live.status === 'live' ? live.stream : null;
  const rows = homepage.schedule;
  const hasSchedule = rows.length > 0;
  const hasAbout = Boolean(homepage.about) || homepage.facts.length > 0;
  const hasCommunity = Boolean(invite) || homepage.rules.length > 0;
  const length = formatStreamLength(homepage.durationHours);
  const year = new Date(view.now).getUTCFullYear();
  const viewers = stream ? stream.viewers.toLocaleString('en-US') : '';

  const nav = [
    hasSchedule && { href: '#schedule', label: 'Schedule' },
    hasAbout && { href: '#about', label: 'About' },
    hasCommunity && { href: '#community', label: 'Community' },
    minecraft && { href: '#minecraft', label: 'Minecraft' },
    clips.length > 0 && { href: '#clips', label: 'Clips' },
  ].filter((item): item is { href: string; label: string } => Boolean(item));

  return (
    <div className={`hp ${nunito.variable} ${fredoka.variable}`}>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLd(view, twitchUrl, [...socials.map((s) => s.url)]) }}
      />
      <a className="hp-skip" href="#main">
        Skip to content
      </a>

      <header className="hp-nav">
        <div className="hp-wrap hp-nav-inner">
          <a className="hp-wordmark" href="#top">
            <Frog className="hp-wordmark-frog" />
            <span className="hp-wordmark-label">{view.displayName}</span>
          </a>
          {nav.length > 0 && (
            <nav aria-label="Sections" className="hp-nav-links">
              <ul>
                {nav.map((item) => (
                  <li key={item.href}>
                    <a href={item.href}>{item.label}</a>
                  </li>
                ))}
              </ul>
            </nav>
          )}
          {/* The streamer's and her mods' way in, so nobody has to keep /mods or the dashboard's address. */}
          {view.modsHref && <ModsButton href={view.modsHref} />}
          <External href={twitchUrl} className="hp-btn hp-btn-primary hp-btn-sm">
            {isLive && <span className="hp-live-dot" aria-hidden />}
            <Glyph name="twitch" />
            {isLive ? 'Live' : 'Twitch'}
          </External>
        </div>
      </header>

      <main id="main">
        {/* ── Hero ─────────────────────────────────────────────────────── */}
        <section className="hp-hero" id="top" aria-labelledby="hp-name">
          <div className="hp-hero-deco" aria-hidden>
            <Leaf className="hp-leaf hp-leaf-1" />
            <Leaf className="hp-leaf hp-leaf-2" />
            <Leaf className="hp-leaf hp-leaf-3" />
            <Leaf className="hp-leaf hp-leaf-4" />
            <StarSticker className="hp-float-star hp-float-star-1" />
            <StarSticker className="hp-float-star hp-float-star-2" />
            <StarSticker className="hp-float-star hp-float-star-3" />
          </div>
          <div className="hp-wrap hp-hero-grid">
            <div className="hp-hero-card">
              {homepage.eyebrow && <p className="hp-eyebrow">{homepage.eyebrow}</p>}
              <h1 id="hp-name" className="hp-name">
                {view.displayName}
              </h1>
              {homepage.tagline && <p className="hp-tagline">{homepage.tagline}</p>}

              {stream ? (
                <div className="hp-status">
                  <span className="hp-pill hp-pill-live">
                    <span className="hp-live-dot" aria-hidden />
                    Live now
                  </span>
                  <p className="hp-status-line">
                    {stream.game ? (
                      <>
                        Playing <strong>{stream.game}</strong>
                      </>
                    ) : (
                      'Streaming now'
                    )}
                    {stream.viewers > 0 && <> · {viewers} watching</>}
                  </p>
                  {stream.title && <p className="hp-status-title">“{stream.title}”</p>}
                </div>
              ) : hasSchedule ? (
                <NextStreamLine
                  rows={rows}
                  zone={homepage.timezone}
                  durationHours={homepage.durationHours}
                  serverNow={view.now}
                  liveKnown={live.status === 'offline'}
                />
              ) : null}

              <div className="hp-cta">
                <External href={twitchUrl} className="hp-btn hp-btn-primary">
                  <Glyph name="twitch" />
                  {isLive ? 'Watch live now' : live.status === 'offline' ? 'Follow on Twitch' : 'Watch on Twitch'}
                </External>
                {invite && (
                  <External href={invite} className="hp-btn hp-btn-cream">
                    <Glyph name="discord" />
                    Join the Discord
                  </External>
                )}
              </div>
            </div>

            <div className={`hp-hero-art${stream ? ' is-live' : ''}`}>
              {stream ? (
                <External href={twitchUrl} className="hp-live-card">
                  <span className="hp-live-media">
                    {stream.thumbnail ? (
                      <img
                        src={stream.thumbnail}
                        srcSet={
                          stream.thumbnailHd
                            ? `${stream.thumbnail} 640w, ${stream.thumbnailHd} 1280w`
                            : undefined
                        }
                        sizes="(min-width: 900px) 540px, calc(100vw - 40px)"
                        alt=""
                        width={640}
                        height={360}
                        decoding="async"
                        fetchPriority="high"
                      />
                    ) : (
                      <Frog awake className="hp-live-fallback" />
                    )}
                    <span className="hp-play" aria-hidden>
                      <svg viewBox="0 0 24 24" focusable="false">
                        <path d="M8 5.5 V18.5 L18.5 12 Z" />
                      </svg>
                    </span>
                    <span className="hp-pill hp-pill-live hp-live-tag" aria-hidden>
                      <span className="hp-live-dot" />
                      Live
                    </span>
                  </span>
                  <span className="hp-live-caption">
                    <span className="hp-live-caption-title">{stream.title || 'Live on Twitch'}</span>
                    <span className="hp-live-caption-meta">
                      {[stream.game, stream.viewers > 0 ? `${viewers} watching` : '']
                        .filter(Boolean)
                        .join(' · ') || 'twitch.tv/' + view.channel}
                    </span>
                  </span>
                  <span className="sr-only">Watch the stream on Twitch</span>
                </External>
              ) : (
                <div className="hp-avatar-stage">
                  <span className="hp-avatar-blob" aria-hidden />
                  <span className="hp-avatar-ring">
                    {view.avatar ? (
                      <img
                        src={view.avatar}
                        alt={`${view.displayName}’s Twitch profile picture`}
                        width={300}
                        height={300}
                        decoding="async"
                        fetchPriority="high"
                        className="hp-avatar"
                      />
                    ) : (
                      <span className="hp-avatar hp-avatar-fallback" aria-hidden>
                        <Frog />
                      </span>
                    )}
                  </span>
                  <Frog awake className="hp-avatar-frog" />
                  <StarSticker className="hp-avatar-star hp-avatar-star-1" />
                  <StarSticker className="hp-avatar-star hp-avatar-star-2" />
                </div>
              )}
            </div>
          </div>
        </section>

        {/* ── Schedule ────────────────────────────────────────────────── */}
        {hasSchedule && (
          <section className="hp-section" id="schedule" aria-labelledby="hp-schedule">
            <div className="hp-wrap">
              <RibbonHeading id="hp-schedule" tone="salmon" frog>
                Stream schedule
              </RibbonHeading>
              <p className="hp-lead">
                Come hang out in the pond{length ? `. Streams usually run ${length}` : ''}.
              </p>
              <div className="hp-card hp-card-feature hp-schedule-card">
                <ScheduleWeek
                  rows={rows}
                  zone={homepage.timezone}
                  durationHours={homepage.durationHours}
                  serverNow={view.now}
                  liveNow={isLive}
                />
                <p className="hp-schedule-foot">
                  Plans change sometimes: follow on{' '}
                  <External href={twitchUrl}>Twitch</External>
                  {invite && (
                    <>
                      {' '}
                      or join the <External href={invite}>Discord</External>
                    </>
                  )}{' '}
                  to get a ping when the stream starts.
                </p>
              </div>
            </div>
          </section>
        )}

        {/* ── About ───────────────────────────────────────────────────── */}
        {hasAbout && (
          <section className="hp-section hp-band-blush" id="about" aria-labelledby="hp-about">
            <div className="hp-wrap">
              <RibbonHeading id="hp-about" tone="blush">
                About me
              </RibbonHeading>
              <div className="hp-card hp-about-card">
                {homepage.about && <p className="hp-about-text">{homepage.about}</p>}
                {homepage.facts.length > 0 && (
                  <div className="hp-facts-wrap">
                    <h3 className="hp-card-title">A few things about me</h3>
                    <ul className="hp-facts">
                      {homepage.facts.map((fact, i) => (
                        <li key={i}>
                          <Leaf className="hp-fact-leaf" />
                          {fact}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </div>
          </section>
        )}

        {/* ── Community ───────────────────────────────────────────────── */}
        {hasCommunity && (
          <section className="hp-section" id="community" aria-labelledby="hp-community">
            <div className="hp-wrap">
              <RibbonHeading id="hp-community" tone="sage" frog>
                The pond
              </RibbonHeading>
              {homepage.communityName && (
                <p className="hp-lead">
                  Chat is home to the {homepage.communityName}. Here’s where we hang out between
                  streams, and how we keep the pond cozy.
                </p>
              )}
              <div className={`hp-community${invite && homepage.rules.length > 0 ? ' is-pair' : ''}`}>
                {invite && (
                  <article className="hp-card hp-card-feature hp-discord" aria-labelledby="hp-discord">
                    <div className="hp-discord-head">
                      <span className="hp-discord-badge" aria-hidden>
                        <Glyph name="discord" />
                      </span>
                      <div>
                        <p className="hp-discord-kicker">Discord server</p>
                        <h3 id="hp-discord" className="hp-card-title">
                          {homepage.discord.name || 'Our Discord'}
                        </h3>
                      </div>
                    </div>
                    {homepage.discord.blurb && <p className="hp-body">{homepage.discord.blurb}</p>}
                    {homepage.discord.perks.length > 0 && (
                      <ul className="hp-perks">
                        {homepage.discord.perks.map((perk, i) => (
                          <li key={i}>
                            <StarSticker className="hp-perk-star" />
                            {perk}
                          </li>
                        ))}
                      </ul>
                    )}
                    <External href={invite} className="hp-btn hp-btn-discord hp-btn-wide">
                      <Glyph name="discord" />
                      Join {homepage.discord.name || 'the Discord'}
                    </External>
                  </article>
                )}
                {homepage.rules.length > 0 && (
                  <article className="hp-card hp-rules" aria-labelledby="hp-rules">
                    <h3 id="hp-rules" className="hp-card-title">
                      Pond rules
                    </h3>
                    <ol className="hp-rules-list">
                      {homepage.rules.map((rule, i) => (
                        <li key={i}>
                          <span className="hp-rule-num" aria-hidden>
                            {i + 1}
                          </span>
                          <span>{rule}</span>
                        </li>
                      ))}
                    </ol>
                    {homepage.rulesNote && <p className="hp-rules-note">{homepage.rulesNote}</p>}
                  </article>
                )}
              </div>
            </div>
          </section>
        )}

        {/* ── Minecraft Mondays (when the feature is on) ── */}
        {minecraft && <MinecraftCard card={minecraft} />}

        {/* ── Other public pages (+ the viewer site, when switched on) ─── */}
        {pages.length > 0 && (
          <section className="hp-section hp-section-tight" aria-labelledby="hp-pages">
            <div className="hp-wrap">
              <h2 id="hp-pages" className="hp-subhead">
                More from the pond
              </h2>
              <ul className="hp-pages">
                {pages.map((page) => (
                  <li key={page.key}>
                    <Link href={page.href} prefetch={false} className="hp-card hp-page">
                      <PondPageArt page={page} />
                      <span className="hp-page-text">
                        <span className="hp-page-title">
                          {page.title}
                          <span className="hp-page-arrow" aria-hidden>
                            →
                          </span>
                        </span>
                        <span className="hp-page-desc">{page.description}</span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          </section>
        )}

        {/* ── Clips ───────────────────────────────────────────────────── */}
        {clips.length > 0 && (
          <section className="hp-section hp-band-sage" id="clips" aria-labelledby="hp-clips">
            <div className="hp-wrap">
              <RibbonHeading id="hp-clips" tone="salmon">
                Top clips
              </RibbonHeading>
              <ul className="hp-clips">
                {clips.map((clip) => (
                  <li key={clip.id}>
                    <External href={clip.url} className="hp-card hp-clip">
                      <span className="hp-clip-media">
                        {clip.thumbnail ? (
                          <img
                            src={clip.thumbnail}
                            alt=""
                            width={480}
                            height={272}
                            loading="lazy"
                            decoding="async"
                          />
                        ) : (
                          <Frog className="hp-clip-fallback" />
                        )}
                        {clip.durationSeconds > 0 && (
                          <span className="hp-clip-len">{clipLength(clip.durationSeconds)}</span>
                        )}
                      </span>
                      <span className="hp-clip-title">{clip.title}</span>
                      <span className="hp-clip-meta">
                        {clip.views.toLocaleString('en-US')} {clip.views === 1 ? 'view' : 'views'}
                      </span>
                    </External>
                  </li>
                ))}
              </ul>
              <p className="hp-more">
                <External href={`${twitchUrl}/videos`} className="hp-btn hp-btn-cream">
                  More clips and past streams
                </External>
              </p>
            </div>
          </section>
        )}

        {/* ── Socials ─────────────────────────────────────────────────── */}
        <section className="hp-section" id="links" aria-labelledby="hp-links">
          <div className="hp-wrap">
            <RibbonHeading id="hp-links" tone="blush">
              Find me online
            </RibbonHeading>
            <ul className="hp-socials">
              <li>
                <External href={twitchUrl} className="hp-social">
                  <Glyph name="twitch" />
                  Twitch
                </External>
              </li>
              {invite && (
                <li>
                  <External href={invite} className="hp-social">
                    <Glyph name="discord" />
                    Discord
                  </External>
                </li>
              )}
              {socials.map((social) => (
                <li key={social.key}>
                  <External href={social.url} className="hp-social">
                    <Glyph name={SOCIAL_GLYPHS[social.key]} />
                    {SOCIAL_LABELS[social.key]}
                  </External>
                </li>
              ))}
            </ul>
          </div>
        </section>
      </main>

      <footer className="hp-footer">
        <div className="hp-wrap hp-footer-grid">
          <div className="hp-footer-brand">
            <span className="hp-footer-frog" aria-hidden>
              <Frog />
              <span className="hp-snore">
                <span>z</span>
                <span>z</span>
                <span>z</span>
              </span>
            </span>
            <div>
              <p className="hp-footer-name">{view.displayName}</p>
              {homepage.eyebrow && <p className="hp-footer-sub">{homepage.eyebrow}</p>}
            </div>
          </div>
          <nav aria-label="Around the pond" className="hp-footer-col">
            <h2 className="hp-footer-h">Around the pond</h2>
            <ul>
              <li>
                <External href={twitchUrl}>Twitch channel</External>
              </li>
              {invite && (
                <li>
                  <External href={invite}>Discord server</External>
                </li>
              )}
              {pages.map((page) => (
                <li key={page.key}>
                  <Link href={page.href} prefetch={false}>
                    {page.title}
                  </Link>
                </li>
              ))}
              {minecraft && (
                <li>
                  {/* A plain link, not next/link: /minecraft needs its own CSP (next.config.ts). */}
                  <a href={MINECRAFT_PAGE_PATH}>Minecraft Mondays</a>
                </li>
              )}
            </ul>
          </nav>
          {homepage.credits.length > 0 && (
            <div className="hp-footer-col">
              <h2 className="hp-footer-h">Credits</h2>
              <ul>
                {homepage.credits.map((credit, i) => (
                  <li key={i}>{credit}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
        <div className="hp-wrap hp-footer-base">
          <p>
            © {year} {view.displayName}. Made with love for the {homepage.communityName || 'community'}.
          </p>
          <Link
            // The homepage server's own dashboard (/dashboard) when HOMEPAGE_GUILD_ID is set.
            href={homeGuildId() ? SHORT_DASHBOARD_PATH : '/servers'}
            prefetch={false}
            rel="nofollow"
            className="hp-footer-login"
          >
            Streamer dashboard
          </Link>
        </div>
      </footer>
    </div>
  );
}
