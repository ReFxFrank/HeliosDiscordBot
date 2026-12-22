import type { CSSProperties } from 'react';
import { HOMEPAGE_SOCIALS, type HomepageSocialKey } from '@refx/shared';
import type { HomepageView } from '../../../lib/homepage';
import type { MinecraftCardView } from '../../../lib/minecraft-feed';
import { SHORT_DASHBOARD_PATH, homeGuildId } from '../../../lib/dashboard-paths';
import { formatStreamLength } from '../../../lib/stream-schedule';
import { Art } from '../art';
import { BrandIcon, type BrandIconName } from '../brand-icon';
import { External } from '../external';
import { PublicShell, type PondSite } from '../public-shell';
import { About } from './about';
import { Around } from './around';
import { Community } from './community';
import { Hero } from './hero';
import { Monday } from './monday';
import { Week } from './week';
import { clipLength } from './words';
import './home.css';

/**
 * The streamer's public homepage ("/"): the pond with her television, the week
 * on lily pads, a card for each of the channel's pages, Minecraft Mondays,
 * about her, the community, top clips and where else to find her. Everything
 * is server-rendered from lib/homepage.ts; a section without anything to show
 * is left out. Also drawn from fixtures by /dev-preview/home.
 */

const SOCIALS: Record<HomepageSocialKey, { label: string; icon: BrandIconName }> = {
  youtube: { label: 'YouTube', icon: 'youtube' },
  tiktok: { label: 'TikTok', icon: 'tiktok' },
  twitter: { label: 'X (Twitter)', icon: 'x' },
  instagram: { label: 'Instagram', icon: 'instagram' },
  bluesky: { label: 'Bluesky', icon: 'bluesky' },
  kofi: { label: 'Ko-fi', icon: 'kofi' },
};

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

export function HomePage({
  view,
  minecraft = null,
}: {
  view: HomepageView;
  /** The Minecraft Mondays card (lib/minecraft-stats.ts loadMinecraftCard); null leaves it out. */
  minecraft?: MinecraftCardView | null;
}) {
  const { homepage, live, clips } = view;
  const { invite } = homepage.discord;
  const twitchUrl = `https://www.twitch.tv/${encodeURIComponent(view.channel)}`;
  const length = formatStreamLength(homepage.durationHours);
  const socials = HOMEPAGE_SOCIALS.flatMap(({ key }) => {
    const url = homepage.socials[key];
    return url ? [{ key, url, ...SOCIALS[key] }] : [];
  });
  const site: PondSite = {
    channel: view.channel,
    homeHref: '/',
    tabs: view.pages.map(({ key, href, title }) => ({ key, href, label: title })),
    minecraft: minecraft !== null,
    mods: view.modsHref ? { href: view.modsHref } : null,
    live: live.status === 'live',
    about: homepage.eyebrow,
    credits: homepage.credits,
    community: homepage.communityName,
    // Her own server's dashboard has a short address when HOMEPAGE_GUILD_ID is set.
    dashboardHref: homeGuildId() ? SHORT_DASHBOARD_PATH : '/servers',
  };

  return (
    <PublicShell site={site} home className="pg-home">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: jsonLd(
            view,
            twitchUrl,
            socials.map((social) => social.url),
          ),
        }}
      />
      <Hero view={view} twitchUrl={twitchUrl} />

      {homepage.schedule.length > 0 && (
        <section className="d-sec schedule" id="schedule" aria-labelledby="schedule-title">
          <div className="d-wrap mid">
            <div className="d-ribbon" data-in="unroll">
              <h2 id="schedule-title">Stream schedule</h2>
            </div>
            <p className="d-lead">
              Come hang out in the pond.{length && ` Streams usually run ${length}.`}
            </p>
          </div>
          <Week
            rows={homepage.schedule}
            zone={homepage.timezone}
            durationHours={homepage.durationHours}
            serverNow={view.now}
            liveNow={live.status === 'live'}
          />
          <div className="d-wrap mid ping">
            <p className="d-note">
              Plans change sometimes. Follow on <External href={twitchUrl}>Twitch</External>
              {invite && (
                <>
                  {' '}
                  or join the <External href={invite}>Discord</External>
                </>
              )}{' '}
              to get a ping when a stream starts.
            </p>
          </div>
        </section>
      )}

      <Around view={view} />
      {minecraft && <Monday card={minecraft} />}
      {(homepage.about || homepage.facts.length > 0) && <About homepage={homepage} />}
      {(invite || homepage.rules.length > 0) && <Community homepage={homepage} />}

      {clips.length > 0 && (
        <section className="d-sec d-sage" id="clips" aria-labelledby="clips-title">
          <span className="d-scallop" style={{ '--c': 'var(--bg-sage)' } as CSSProperties} />
          <div className="d-wrap">
            <div className="mid">
              <div className="d-ribbon" data-in="unroll">
                <h2 id="clips-title">Top clips</h2>
              </div>
            </div>
            <ul className="clips">
              {clips.map((clip) => (
                <li key={clip.id}>
                  <External href={clip.url} className="d-card clip" press>
                    <span className="clip-pic">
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
                        <Art n="frog" mood="happy" className="clip-frog" />
                      )}
                      <span className="clip-go" aria-hidden>
                        <BrandIcon n="play" size={30} />
                      </span>
                      {clip.durationSeconds > 0 && (
                        <span className="clip-len num">{clipLength(clip.durationSeconds)}</span>
                      )}
                    </span>
                    <span className="clip-title">{clip.title}</span>
                    <span className="clip-views d-note">
                      {clip.views.toLocaleString('en-US')} {clip.views === 1 ? 'view' : 'views'}
                    </span>
                  </External>
                </li>
              ))}
            </ul>
            <div className="mid clips-more">
              <External href={`${twitchUrl}/videos`} className="d-btn d-btn-paper">
                More clips and past streams
              </External>
            </div>
          </div>
        </section>
      )}

      <section className="d-sec links" id="links" aria-labelledby="links-title">
        <span className="d-scallop" style={{ '--c': 'var(--bg)' } as CSSProperties} />
        <div className="d-wrap mid">
          <h2 className="d-h2" id="links-title">
            Find me online
          </h2>
          <ul className="social">
            <li>
              <External href={twitchUrl} className="d-btn d-btn-paper">
                <BrandIcon n="twitch" size={22} />
                Twitch
              </External>
            </li>
            {invite && (
              <li>
                <External href={invite} className="d-btn d-btn-paper">
                  <BrandIcon n="discord" size={22} />
                  Discord
                </External>
              </li>
            )}
            {socials.map((social) => (
              <li key={social.key}>
                <External href={social.url} className="d-btn d-btn-paper">
                  <BrandIcon n={social.icon} size={22} />
                  {social.label}
                </External>
              </li>
            ))}
          </ul>
        </div>
      </section>
    </PublicShell>
  );
}
