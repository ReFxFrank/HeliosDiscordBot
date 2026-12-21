import type { ReactNode } from 'react';
import Link from 'next/link';
import { BRAND } from '@refx/shared';
import { Glyph, StarSticker } from '../home/art';
import { ModsButton } from '../home/mods-button';
import type { PondTab } from './channel-tabs';
import { Frog, Leaf } from './leaderboard/art';
import { pondFredoka } from './pond-font';
import { nunito } from './public-theme';
import '../home/home.css';
import './pond.css';

/**
 * The thesleepyfroggo ("froggo" theme) frame of the public channel pages, in
 * the homepage's cream look so a visitor coming from "/" never sees the
 * style change: the homepage's top bar (frog wordmark, page tabs, the Mods
 * and Twitch buttons), a cream hero card on gingham, the page, and the
 * homepage's cocoa footer. It reuses home.css as is (everything there is scoped under .hp);
 * the extra pieces, and the viewer site's .trw-* look on cream, are in
 * pond.css under .pond. No hooks and no environment reads, so the error page
 * (a client component) can use it too.
 */

const NEW_TAB = <span className="sr-only"> (opens in a new tab)</span>;

export function PondShell({
  channel,
  community,
  homeHref,
  tabs,
  mods = null,
  hero,
  children,
}: {
  /** The Twitch login, shown as the wordmark like the homepage's name. */
  channel: string;
  /** Under the name in the footer (the Discord server's name). */
  community: string;
  /** "/" when the homepage is this channel; otherwise the wordmark is not a link. */
  homeHref: string | null;
  tabs: PondTab[];
  /**
   * The Mods button (pondModsHref): only on the homepage channel's pages
   * while the mods' hub opens. `current` on the hub itself.
   */
  mods?: { href: string; current?: boolean } | null;
  /**
   * The hero card; left out on the error page. `sub` replaces the line under
   * the title (the twitch.tv link) when a page has more to say there.
   */
  hero?: { eyebrow: ReactNode; title: ReactNode; iconUrl: string | null; sub?: ReactNode } | null;
  children: ReactNode;
}) {
  const twitchUrl = `https://www.twitch.tv/${encodeURIComponent(channel)}`;
  const wordmark = (
    <>
      <Frog className="hp-wordmark-frog" />
      <span className="hp-wordmark-label">{channel}</span>
    </>
  );

  return (
    <div className={`hp pond ${nunito.variable} ${pondFredoka.variable}`}>
      <a className="hp-skip" href="#main">
        Skip to content
      </a>

      <header className="hp-nav">
        <div className="hp-wrap hp-nav-inner">
          {homeHref ? (
            // A plain <a>: "/" needs its own Content-Security-Policy (see next.config.ts).
            <a className="hp-wordmark" href={homeHref}>
              {wordmark}
              <span className="sr-only"> home</span>
            </a>
          ) : (
            <span className="hp-wordmark pond-wordmark">{wordmark}</span>
          )}
          {tabs.length > 0 && (
            <nav aria-label="Channel pages" className="hp-nav-links pond-tabs">
              <ul>
                {tabs.map((tab) => (
                  <li key={tab.key}>
                    <Link href={tab.href} prefetch={false} aria-current={tab.current}>
                      {tab.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          )}
          {mods && <ModsButton href={mods.href} current={mods.current} />}
          <a
            href={twitchUrl}
            className="hp-btn hp-btn-primary hp-btn-sm"
            target="_blank"
            rel="noopener noreferrer"
          >
            <Glyph name="twitch" />
            Twitch
            {NEW_TAB}
          </a>
        </div>
      </header>

      <main id="main" className="pond-main">
        {hero && (
          <section className="pond-hero" aria-labelledby="pond-title">
            <div className="pond-hero-deco" aria-hidden>
              <Leaf className="pond-leaf pond-leaf-1" />
              <Leaf className="pond-leaf pond-leaf-2" />
              <StarSticker className="pond-star pond-star-1" />
              <StarSticker className="pond-star pond-star-2" />
            </div>
            <div className="hp-wrap pond-col">
              <div className="pond-hero-card">
                <Frog awake className="pond-hero-frog" />
                {hero.iconUrl ? (
                  <img src={hero.iconUrl} alt="" aria-hidden className="pond-hero-icon" />
                ) : (
                  <span aria-hidden className="pond-hero-icon pond-hero-icon-fallback">
                    <Frog />
                  </span>
                )}
                <div className="pond-hero-text">
                  <p className="hp-eyebrow pond-eyebrow">{hero.eyebrow}</p>
                  <h1 id="pond-title" className="pond-title">
                    {hero.title}
                  </h1>
                  <p className="pond-sub">
                    {hero.sub ?? (
                      <a href={twitchUrl} target="_blank" rel="noopener noreferrer">
                        twitch.tv/{channel}
                        {NEW_TAB}
                      </a>
                    )}
                  </p>
                </div>
              </div>
            </div>
          </section>
        )}

        <div className={`hp-wrap pond-col pond-body${hero ? '' : ' pond-body-bare'}`}>
          {children}
        </div>
      </main>

      <footer className="hp-footer">
        <div className="hp-wrap hp-footer-grid pond-footer-grid">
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
              <p className="hp-footer-name">{channel}</p>
              <p className="hp-footer-sub">{community}</p>
            </div>
          </div>
          <nav aria-label="Around the pond" className="hp-footer-col">
            <h2 className="hp-footer-h">Around the pond</h2>
            <ul className="pond-footer-links">
              {homeHref && (
                <li>
                  <a href={homeHref}>Home</a>
                </li>
              )}
              <li>
                <a href={twitchUrl} target="_blank" rel="noopener noreferrer">
                  Twitch channel
                  {NEW_TAB}
                </a>
              </li>
              {tabs.map((tab) => (
                <li key={tab.key}>
                  <Link href={tab.href} prefetch={false}>
                    {tab.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        </div>
        <div className="hp-wrap hp-footer-base">
          <p>
            Powered by <strong>{BRAND.name}</strong>
          </p>
        </div>
      </footer>
    </div>
  );
}
