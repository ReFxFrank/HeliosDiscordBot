'use client';

import { createContext, useCallback, useContext, type ReactNode } from 'react';
import { dashboardPath } from '../lib/dashboard-paths';

/**
 * Hands the homepage server's id (HOMEPAGE_GUILD_ID, read on the server) to
 * the dashboard's client components, so the links they build use the short
 * /dashboard/… addresses for that server. Without a provider (the dev
 * preview) every link is the long /servers/<id>/… form.
 */
const HomeGuildContext = createContext<string | null>(null);

export function DashboardLinksProvider({
  homeGuildId,
  children,
}: {
  homeGuildId: string | null;
  children: ReactNode;
}) {
  return <HomeGuildContext.Provider value={homeGuildId}>{children}</HomeGuildContext.Provider>;
}

/** The homepage server's id, or null when short addresses are off. */
export function useHomeGuildId(): string | null {
  return useContext(HomeGuildContext);
}

/** dashboardPath for client components: (guildId, '/twitch/points') → '/dashboard/twitch/points' or the long form. */
export function useDashboardPath(): (guildId: string, rest?: string) => string {
  const home = useContext(HomeGuildContext);
  return useCallback((guildId: string, rest = '') => dashboardPath(guildId, rest, home), [home]);
}
