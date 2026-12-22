'use client';

import { usePathname } from 'next/navigation';
import { dashboardRoutePath } from '../../lib/dashboard-paths';
import { useHomeGuildId } from '../dashboard-links';
import { dashRest, sideOf, type DashSide } from './nav';

/**
 * Which dashboard page is open: the layout doesn't render again on client
 * navigation, so this comes from the address bar, as the real route (the short
 * /dashboard/… counts too). The previews say where they are instead.
 */
export interface DashPlace {
  rest: string;
  side: DashSide;
}

export function useDashPlace(preview?: { mode?: DashSide; path?: string }): DashPlace {
  const pathname = usePathname();
  const home = useHomeGuildId();
  if (preview?.mode) {
    const rest = preview.path ?? (preview.mode === 'twitch' ? '/twitch' : '');
    return { rest, side: preview.mode };
  }
  const rest = dashRest(dashboardRoutePath(pathname, home));
  return { rest, side: sideOf(rest) };
}
