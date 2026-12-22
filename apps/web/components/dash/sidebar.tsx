'use client';

import { Fragment, useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ChevronDown, Menu, Search } from 'lucide-react';
import type { ManageableGuild } from '../../lib/discord';
import { useDashboardPath } from '../dashboard-links';
import { Art } from '../pond/art';
import { BrandIcon } from '../pond/brand-icon';
import { useScene } from '../pond/pond';
import { ServerSwitcher } from '../server-switcher';
import { dashGroups, itemFor, type DashGroup } from './nav';
import { useDashStatus } from './status';
import { openFind } from './topbar';
import { useDashPlace, type DashPlace } from './use-place';

/**
 * The dashboard's sidebar: which server, which side (Discord or Twitch), and
 * that side's pages, over a small pond after dark. Beside the page it stays
 * put; when the window is narrow it folds to a bar with Search and Menu.
 */
export function Sidebar({
  guildId,
  brand,
  current,
  guilds,
  off,
  preview,
  user,
  signOut,
}: {
  guildId: string;
  brand: string;
  current: { name: string; icon: string | null };
  guilds: ManageableGuild[];
  /** Modules switched off everywhere. */
  off: readonly string[];
  preview?: { mode?: DashPlace['side']; path?: string };
  user?: { name: string; image: string | null };
  signOut: ReactNode;
}) {
  const dash = useDashboardPath();
  const pathname = usePathname();
  const status = useDashStatus();
  const { rest, side } = useDashPlace(preview);
  const [open, setOpen] = useState(false);
  /** Groups the visitor folded or unfolded themselves. */
  const [folds, setFolds] = useState<Record<string, boolean>>({});
  useEffect(() => setOpen(false), [pathname]);

  const groups = dashGroups(side, new Set(off));
  const here = itemFor(groups, rest);
  const isOpen = (group: DashGroup) =>
    folds[group.label] ?? (!group.folds || group.items.some((item) => item === here));

  // Taller than the window, it scrolls with the page until its end shows, then holds on.
  const root = useScene((s, { gsap, dropAt }) => {
    const stick = s.q('.sb-stick');
    const tall = new ResizeObserver(() =>
      stick?.style.setProperty('--tall', `${stick.offsetHeight}px`),
    );
    if (stick) tall.observe(stick);
    s.off(() => tall.disconnect());
    const frog = s.frog('.sb-frog .art-frog');
    const water = s.q('.sb-water canvas');
    s.on(s.q('.sb-pond'), 'pointerdown', () => {
      if (!frog || !water || !s.moving) return;
      gsap.killTweensOf(frog.el);
      frog.hop({
        h: 34,
        dur: 0.44,
        land: () => dropAt(water, frog.el, 90),
      });
    });
  }, []);

  return (
    <div className="n-side" ref={root}>
      <div className="sb" data-open={open}>
        <div className="sb-run">
          <div className="sb-stick">
            <div className="sb-top">
              <Link
                className="sb-brand"
                href={dash(guildId, side === 'twitch' ? '/twitch' : '')}
                prefetch={false}
              >
                <span className="sb-mark" aria-hidden>
                  <Art n="peek" wear="glasses" w={36} />
                </span>
                <span className="cut">{brand}</span>
              </Link>
              <button
                type="button"
                className="n-btn n-btn-icon sb-find"
                aria-label="Find a page"
                onClick={openFind}
              >
                <Search aria-hidden className="i" size={19} />
              </button>
              <button
                type="button"
                className="n-btn sb-menu"
                aria-expanded={open}
                onClick={() => setOpen(!open)}
              >
                <Menu aria-hidden className="i" size={18} />
                {open ? 'Close' : 'Menu'}
              </button>
            </div>

            <div className="sb-pick">
              <ServerSwitcher currentId={guildId} current={current} guilds={guilds} />
              <nav className="sb-side" aria-label="Which side">
                <span className="marker" data-marker="on" aria-hidden />
                <Link
                  href={dash(guildId)}
                  prefetch={false}
                  aria-current={side === 'discord' ? 'true' : undefined}
                >
                  <BrandIcon n="discord" size={18} />
                  Discord
                </Link>
                <Link
                  href={dash(guildId, '/twitch')}
                  prefetch={false}
                  aria-current={side === 'twitch' ? 'true' : undefined}
                >
                  <BrandIcon n="twitch" size={16} />
                  Twitch
                </Link>
              </nav>
            </div>

            <nav
              key={side}
              className="sb-nav"
              aria-label={side === 'twitch' ? 'Twitch pages' : 'Discord pages'}
            >
              <span className="marker" data-marker="follow" aria-hidden>
                <span className="sb-pad" />
              </span>
              {groups.map((group) => {
                const shown = isOpen(group);
                return (
                  <Fragment key={group.label}>
                    {group.folds === undefined ? (
                      <h2>{group.label}</h2>
                    ) : (
                      <h2>
                        <button
                          type="button"
                          className="sb-fold"
                          aria-expanded={shown}
                          onClick={() => setFolds((was) => ({ ...was, [group.label]: !shown }))}
                        >
                          {group.label}
                          <ChevronDown aria-hidden className="i" size={15} />
                        </button>
                      </h2>
                    )}
                    {shown &&
                      group.items.map((item) => {
                        const Icon = item.icon;
                        const waiting = item.waiting ? (status?.waiting[item.waiting] ?? 0) : 0;
                        return (
                          <Link
                            key={item.path}
                            href={dash(guildId, item.path)}
                            // Fetching every link ahead on each page trips Cloudflare's rate limit.
                            prefetch={false}
                            aria-current={item === here ? 'page' : undefined}
                          >
                            <Icon aria-hidden className="i" size={18} />
                            <span className="cut">{item.label}</span>
                            {waiting > 0 && (
                              <span className="sb-n">
                                {waiting > 99 ? '99+' : waiting}
                                <span className="sr"> waiting</span>
                              </span>
                            )}
                          </Link>
                        );
                      })}
                  </Fragment>
                );
              })}
            </nav>

            <div className="sb-me">
              {user && (
                <>
                  {user.image ? (
                    <img src={user.image} alt="" width={34} height={34} className="sb-face" />
                  ) : (
                    <span
                      className="face"
                      style={{ '--s': '34px' } as React.CSSProperties}
                      aria-hidden
                    >
                      {user.name.slice(0, 1).toUpperCase()}
                    </span>
                  )}
                  <b className="cut">{user.name}</b>
                </>
              )}
              {signOut}
            </div>
          </div>
        </div>
        <div className="sb-pond" aria-hidden>
          <span className="sb-moon" />
          <span className="sb-water">
            <canvas data-water="night" />
          </span>
          <canvas data-fireflies="12" />
          <span className="sb-reed">
            <Art n="reeds" h={112} />
          </span>
          <span className="sb-frog" data-float="4">
            <Art n="frog" wear="glasses" w={66} />
            <Art n="pad" tone="dark" w={104} />
          </span>
        </div>
      </div>
    </div>
  );
}
