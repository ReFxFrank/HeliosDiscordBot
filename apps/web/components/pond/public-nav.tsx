'use client';

import { useId, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AudioLines,
  Gift,
  House,
  MessageCircle,
  Package,
  Pickaxe,
  ShieldCheck,
  Smile,
  Trophy,
  type LucideIcon,
} from 'lucide-react';
import { Art } from './art';
import { BrandIcon } from './brand-icon';
import { SkipLink } from './pond';

export interface PondNavLink {
  key: string;
  href: string;
  /** 'page' for the page itself, 'true' for the section it belongs to. */
  current?: 'page' | 'true';
}

/** What the menu calls each page (and the phone's menu, where there is room for more). */
const NAMES: Record<string, { short: string; long?: string; icon: LucideIcon }> = {
  home: { short: 'Home', icon: House },
  rewards: { short: 'Shop', icon: Gift },
  tts: { short: 'TTS', long: 'Text to speech', icon: AudioLines },
  frogs: { short: 'Frogs', long: 'Frog collection', icon: Package },
  leaderboard: { short: 'Leaderboard', icon: Trophy },
  commands: { short: 'Commands', icon: MessageCircle },
  emotes: { short: 'Emotes', icon: Smile },
  minecraft: { short: 'Minecraft', icon: Pickaxe },
  mods: { short: 'Mods', icon: ShieldCheck },
};

/**
 * "/" and "/minecraft" have their own Content-Security-Policy (next.config.ts),
 * which only a full page load picks up, so links to them are plain ones.
 */
function PageLink({
  link,
  label,
  title,
}: {
  link: PondNavLink;
  label: React.ReactNode;
  title?: string;
}) {
  if (link.href === '/' || link.href === '/minecraft') {
    return (
      <a href={link.href} aria-current={link.current} title={title}>
        {label}
      </a>
    );
  }
  return (
    <Link href={link.href} prefetch={false} aria-current={link.current} title={title}>
      {label}
    </Link>
  );
}

/** The top bar of every public page: a frog hops to the page you are on, or the one you point at. */
export function PublicNav({
  channel,
  homeHref,
  links,
  mods,
  live,
}: {
  channel: string;
  homeHref: string | null;
  links: PondNavLink[];
  mods: { href: string; current?: boolean } | null;
  live: boolean;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const sheet = useId();
  const twitch = `https://www.twitch.tv/${encodeURIComponent(channel)}`;
  const brand = (
    <>
      <Art n="peek" w={52} />
      <span className="pn-name">{channel}</span>
    </>
  );
  const all: PondNavLink[] = mods
    ? [...links, { key: 'mods', href: mods.href, current: mods.current ? 'page' : undefined }]
    : links;

  return (
    <header
      className="pn"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !open) return;
        setOpen(false);
        button.current?.focus({ preventScroll: true });
      }}
    >
      <SkipLink />
      <div className="d-wrap pn-in">
        {homeHref ? (
          <a className="pn-brand" href={homeHref}>
            {brand}
            <span className="sr"> home</span>
          </a>
        ) : (
          <span className="pn-brand">{brand}</span>
        )}
        {links.length > 0 && (
          <nav className="pn-links" aria-label="Main">
            <span className="marker" data-marker="follow" data-spin="0" aria-hidden>
              <span className="pn-frog">
                <Art n="peek" w={40} />
              </span>
            </span>
            {links.map((link) => (
              <PageLink
                key={link.key}
                link={link}
                label={NAMES[link.key]?.short}
                title={NAMES[link.key]?.long}
              />
            ))}
          </nav>
        )}
        <div className="pn-end">
          {mods && (
            <Link
              className="d-btn d-btn-paper d-btn-sm pn-mods"
              href={mods.href}
              prefetch={false}
              rel="nofollow"
              aria-current={mods.current ? 'page' : undefined}
            >
              <ShieldCheck aria-hidden className="i" size={18} />
              Mods
              <span className="sr"> (mod and streamer sign-in)</span>
            </Link>
          )}
          <a
            className={live ? 'd-btn d-btn-live d-btn-sm' : 'd-btn d-btn-sm'}
            href={twitch}
            target="_blank"
            rel="noopener noreferrer"
          >
            {live ? <span className="d-dot" /> : <BrandIcon n="twitch" size={18} />}
            {live ? 'Live' : 'Twitch'}
            <span className="sr"> (opens in a new tab)</span>
          </a>
          {all.length > 0 && (
            <button
              ref={button}
              type="button"
              className="d-btn d-btn-paper d-btn-sm pn-menu"
              aria-expanded={open}
              aria-controls={sheet}
              onClick={() => setOpen(!open)}
            >
              {open ? 'Close' : 'Menu'}
            </button>
          )}
        </div>
      </div>
      {open && (
        <nav
          className="pn-sheet"
          id={sheet}
          aria-label="All pages"
          data-in="drop"
          onClick={(event) => {
            // Also when it is the page you are on already, which loads nothing new.
            if ((event.target as Element).closest('a')) setOpen(false);
          }}
        >
          {all.map((link) => {
            const name = NAMES[link.key];
            const Icon = name?.icon ?? House;
            return (
              <PageLink
                key={link.key}
                link={link}
                label={
                  <>
                    <Icon aria-hidden className="i" size={20} />
                    {name?.long ?? name?.short}
                  </>
                }
              />
            );
          })}
        </nav>
      )}
    </header>
  );
}
