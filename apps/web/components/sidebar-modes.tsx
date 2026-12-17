'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '../lib/utils';
import { dashboardRoutePath } from '../lib/dashboard-paths';
import { useDashboardPath, useHomeGuildId } from './dashboard-links';

/**
 * Discord | Twitch switch at the top of the dashboard sidebar. Layouts don't
 * re-render on client navigation, so the active side is worked out here from
 * the current path: anything under /servers/<id>/twitch (or the homepage
 * server's /dashboard/twitch) is the Twitch side,
 * and only that side's links are shown.
 */
export function SidebarModes({
  guildId,
  discord,
  twitch,
  mode,
}: {
  guildId: string;
  discord: ReactNode;
  twitch: ReactNode;
  /** Force a side instead of reading it from the path (the dev preview). */
  mode?: 'discord' | 'twitch';
}) {
  const pathname = usePathname();
  const home = useHomeGuildId();
  const dash = useDashboardPath();
  // Read from the real route, so the short /dashboard/twitch/… counts too.
  const twitchMode = mode
    ? mode === 'twitch'
    : dashboardRoutePath(pathname, home).split('/')[3] === 'twitch';
  const tab =
    'flex flex-1 items-center justify-center gap-2 rounded-md px-2 py-1 text-sm font-medium transition-colors';

  return (
    <>
      <div
        className="flex gap-1 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface-sunken)] p-1"
        role="tablist"
      >
        <Link
          prefetch={false}
          href={dash(guildId)}
          role="tab"
          aria-selected={!twitchMode}
          className={cn(
            tab,
            !twitchMode
              ? 'bg-[var(--color-surface-raised)] text-[var(--color-fg)] inset-ring inset-ring-[var(--color-line)]'
              : 'text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]',
          )}
        >
          <span
            aria-hidden
            className={cn(
              'h-1.5 w-1.5 rounded-full',
              !twitchMode ? 'bg-[var(--color-discord)]' : 'bg-[var(--color-fg-faint)]',
            )}
          />
          Discord
        </Link>
        <Link
          prefetch={false}
          href={dash(guildId, '/twitch')}
          role="tab"
          aria-selected={twitchMode}
          className={cn(
            tab,
            twitchMode
              ? 'bg-[var(--color-surface-raised)] text-[var(--color-fg)] inset-ring inset-ring-[var(--color-line)]'
              : 'text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]',
          )}
        >
          <span
            aria-hidden
            className={cn(
              'h-1.5 w-1.5 rounded-full',
              twitchMode ? 'bg-[var(--color-twitch)]' : 'bg-[var(--color-fg-faint)]',
            )}
          />
          Twitch
        </Link>
      </div>
      {twitchMode ? twitch : discord}
    </>
  );
}
