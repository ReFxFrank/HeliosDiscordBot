'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '../lib/utils';
import { dashboardRoutePath } from '../lib/dashboard-paths';
import { useHomeGuildId } from './dashboard-links';

export function NavLink({
  href,
  label,
  icon,
  disabledGlobally,
  active: activeOverride,
}: {
  href: string;
  label: string;
  /**
   * Pre-rendered icon element. It must be rendered on the server (pass `<Icon />`,
   * not the `Icon` component) — React cannot serialize a component/function across
   * the server→client boundary. The icon inherits its color from this component
   * via `currentColor`, so callers should not set a text color on it.
   */
  icon?: ReactNode;
  /** Module the bot owner has globally disabled (dimmed + tooltip). */
  disabledGlobally?: boolean;
  /** Force the active state instead of matching the path (the dev preview). */
  active?: boolean;
}) {
  const pathname = usePathname();
  const home = useHomeGuildId();
  // Compared as real routes, so /dashboard/x and /servers/<home>/x read the same.
  const active =
    activeOverride ?? dashboardRoutePath(pathname, home) === dashboardRoutePath(href, home);

  return (
    <Link
      href={href}
      // The sidebar shows up to ~20 links: prefetching them all on every page
      // load is a burst of requests that trips Cloudflare's rate limit (1015).
      prefetch={false}
      title={disabledGlobally ? 'Temporarily disabled by the bot operator' : undefined}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'group relative flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm transition-colors',
        active
          ? 'bg-[var(--color-accent-soft)] font-medium text-[var(--color-fg)]'
          : 'text-[var(--color-fg-muted)] hover:bg-[var(--color-surface-raised)] hover:text-[var(--color-fg)]',
        disabledGlobally && 'opacity-40',
      )}
    >
      {icon && (
        <span
          className={cn(
            'inline-flex shrink-0 transition-colors',
            active
              ? 'text-[var(--color-accent)]'
              : 'text-[var(--color-fg-subtle)] group-hover:text-[var(--color-fg-secondary)]',
          )}
        >
          {icon}
        </span>
      )}
      <span className="truncate">{label}</span>
    </Link>
  );
}
