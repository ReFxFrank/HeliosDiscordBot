import type { ReactNode } from 'react';
import Link from 'next/link';
import { clsx } from 'clsx';
import { BRAND } from '@refx/shared';
import type { PondTab } from '../twitch/channel-tabs';
import { Art } from './art';
import { dayFonts } from './day-fonts';
import { Pond } from './pond';
import { PublicNav, type PondNavLink } from './public-nav';
import './public-shell.css';

/**
 * The frame of every public page on the froggo theme, the homepage included:
 * the top bar, the page itself in <main>, and the footer where the frog naps.
 * A page passes its own pg- class for <main> and draws everything inside it.
 * No hooks and no environment reads, so the error page (a client component)
 * can use it too.
 */

const ORDER = ['home', 'rewards', 'tts', 'frogs', 'leaderboard', 'commands', 'emotes', 'minecraft'];
const FOOTER: Record<string, string> = {
  rewards: 'Rewards shop',
  tts: 'Text to speech',
  frogs: 'Frog collection',
  leaderboard: 'Leaderboard',
  commands: 'Chat commands',
  emotes: 'Emotes',
  minecraft: 'Minecraft Mondays',
};

export interface PondFooter {
  /** Under the name: the homepage's small line ("Cozy Canadian frog VTuber"), or the server's name. */
  about?: string | null;
  credits?: string[];
  /** Who the site is made for ("Tadpoles"). */
  community?: string | null;
  /** The streamer's way into the dashboard. */
  dashboardHref?: string | null;
}

export interface PondSite extends PondFooter {
  /** The Twitch login; the wordmark. */
  channel: string;
  /** "/" when the homepage is this channel; otherwise the wordmark is not a link. */
  homeHref: string | null;
  /** The channel's open pages (channelTabs), the current one marked. */
  tabs: PondTab[];
  /** Whether to link the Minecraft page, and whether this is it. */
  minecraft?: boolean | 'page';
  /** The Mods button (pondModsHref): only while the mods' hub opens. */
  mods?: { href: string; current?: boolean } | null;
  /** On Twitch right now, as far as the site knows. */
  live?: boolean;
}

export function PublicShell({
  site,
  home = false,
  className,
  children,
}: {
  site: PondSite;
  /** This is the homepage itself. */
  home?: boolean;
  /** The page's own pg- class. */
  className?: string;
  children: ReactNode;
}) {
  const links: PondNavLink[] = [
    ...(site.homeHref
      ? [{ key: 'home', href: site.homeHref, current: home ? ('page' as const) : undefined }]
      : []),
    ...site.tabs.map(({ key, href, current }) => ({ key, href, current })),
    ...(site.minecraft
      ? [
          {
            key: 'minecraft',
            href: '/minecraft',
            current: site.minecraft === 'page' ? ('page' as const) : undefined,
          },
        ]
      : []),
  ].sort((a, b) => ORDER.indexOf(a.key) - ORDER.indexOf(b.key));

  return (
    <Pond className={clsx('day pond-page', dayFonts)}>
      <PublicNav
        channel={site.channel}
        homeHref={site.homeHref}
        links={links}
        mods={site.mods ?? null}
        live={site.live ?? false}
      />
      <main id="main" className={className}>
        {children}
      </main>
      <PublicFooter site={site} links={links} />
    </Pond>
  );
}

function PublicFooter({ site, links }: { site: PondSite; links: PondNavLink[] }) {
  const year = new Date().getUTCFullYear();
  const pages = links.filter((link) => FOOTER[link.key]);
  return (
    <footer className="pf on-dark">
      <div className="pf-trim gingham" aria-hidden />
      <div className="d-wrap">
        <div className="pf-in">
          <div className="pf-me">
            <div className="pf-bubbles" aria-hidden>
              <span style={{ left: '16%', width: 16, height: 16 }} />
              <span style={{ left: '46%', width: 24, height: 24 }} />
              <span style={{ left: '72%', width: 13, height: 13 }} />
            </div>
            <div className="pf-nap">
              <Art n="frog" mood="sleep" wear="nightcap" w={128} />
              <Art n="zzz" w={44} />
            </div>
            <div>
              <b>{site.channel}</b>
              {site.about && <p>{site.about}</p>}
            </div>
          </div>
          {pages.length > 0 && (
            <nav className="pf-col" aria-label="Around the pond">
              <h2>Around the pond</h2>
              {pages.map((link) =>
                link.key === 'minecraft' ? (
                  // A full page load: the page has its own Content-Security-Policy (next.config.ts).
                  <a key={link.key} href={link.href}>
                    {FOOTER[link.key]}
                  </a>
                ) : (
                  <Link key={link.key} href={link.href} prefetch={false}>
                    {FOOTER[link.key]}
                  </Link>
                ),
              )}
            </nav>
          )}
          {site.credits && site.credits.length > 0 && (
            <div className="pf-col">
              <h2>Credits</h2>
              {site.credits.map((credit, i) => (
                <p key={i}>{credit}</p>
              ))}
            </div>
          )}
        </div>
        <div className="pf-end">
          <span suppressHydrationWarning>
            © {year} {site.channel}.{' '}
            {site.community
              ? `Made with love for the ${site.community}.`
              : `Powered by ${BRAND.name}.`}
          </span>
          {site.dashboardHref && (
            // A plain link: the dashboard needs its own page policy (next.config.ts).
            <a href={site.dashboardHref} rel="nofollow">
              Streamer dashboard
            </a>
          )}
        </div>
      </div>
    </footer>
  );
}
