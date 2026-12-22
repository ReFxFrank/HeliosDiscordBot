'use client';

import Link from 'next/link';
import { useDashboardPath } from '../dashboard-links';
import { dashGroups, itemFor } from './nav';
import { useDashPlace, type DashPlace } from './use-place';

const NONE: ReadonlySet<string> = new Set();

/** Pages that belong together, as tabs over each of them. Nothing on a page that stands alone. */
export function PageTabs({
  guildId,
  preview,
}: {
  guildId: string;
  preview?: { mode?: DashPlace['side']; path?: string };
}) {
  const dash = useDashboardPath();
  const { rest, side } = useDashPlace(preview);
  const item = itemFor(dashGroups(side, NONE), rest);
  if (!item?.tabs) return null;
  return (
    <nav key={item.path} className="n-tabs dash-tabs" aria-label={item.label}>
      <span className="marker" data-marker="on" aria-hidden />
      {item.tabs.map((tab) => (
        <Link
          key={tab.path}
          className="n-tab"
          href={dash(guildId, tab.path)}
          prefetch={false}
          aria-current={tab.path === rest ? 'page' : undefined}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
