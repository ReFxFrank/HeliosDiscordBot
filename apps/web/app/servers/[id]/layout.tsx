import type { ReactNode } from 'react';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { prisma } from '@refx/database';
import { guardGuildAccess } from '../../../lib/auth-guards';
import { canOpenEditor } from '../../../lib/editor-access';
import { moduleBySlug } from '../../../lib/modules';
import { DashboardShell } from '../../../components/dashboard-shell';
import { DashboardLinksProvider } from '../../../components/dashboard-links';
import { homeGuildId } from '../../../lib/dashboard-paths';

export const dynamic = 'force-dynamic';

export default async function GuildLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const { session, guilds } = await guardGuildAccess(id);

  const [guild, flagRows, installedRows] = await Promise.all([
    prisma.guild.findUnique({ where: { id } }),
    prisma.globalModuleFlag.findMany({ where: { enabled: false }, select: { module: true } }),
    // Which of the user's manageable guilds actually have the bot — the
    // switcher must only offer those (a bot-less guild would just 404 here).
    prisma.guild.findMany({
      where: { id: { in: guilds.map((g) => g.id) }, leftAt: null },
      select: { id: true },
    }),
  ]);
  // No row, or the bot was kicked (row retained for re-invite) → not installed.
  if (!guild || guild.leftAt) notFound();

  const installed = new Set(installedRows.map((row) => row.id));
  const switchableGuilds = guilds.filter((g) => installed.has(g.id));

  // The DB `Guild.icon`/`name` can be stale (only refreshed on the bot's guild
  // sync). The session guild list is fetched live from Discord on each request,
  // so prefer its icon hash + name and fall back to the DB row.
  const sessionGuild = guilds.find((g) => g.id === id);
  const currentName = sessionGuild?.name ?? guild.name ?? id;
  const currentIcon = sessionGuild?.icon ?? guild.icon ?? null;

  const globallyOff = new Set((flagRows as { module: string }[]).map((f) => f.module));

  // Hard-block direct navigation to a config page whose module the owner has
  // globally disabled — slug-based, so it covers every current and future
  // module automatically.
  const pathname = (await headers()).get('x-pathname') ?? '';
  const slug = pathname.split('/')[3];
  if (slug) {
    const slugModule = moduleBySlug(slug);
    if (slugModule && globallyOff.has(slugModule)) notFound();
  }

  // The Frog Deck's full-screen page (a tablet, a second screen, an OBS dock)
  // is the deck alone: same access check above, no sidebar.
  // The provider hands HOMEPAGE_GUILD_ID to client components, so the links
  // they build use the short /dashboard/… addresses for that server.
  const home = homeGuildId();
  if (/^\/servers\/[^/]+\/twitch\/deck\/screen\/?$/.test(pathname)) {
    return <DashboardLinksProvider homeGuildId={home}>{children}</DashboardLinksProvider>;
  }

  return (
    <DashboardLinksProvider homeGuildId={home}>
      <DashboardShell
        guildId={id}
        current={{ name: currentName, icon: currentIcon }}
        guilds={switchableGuilds}
        globallyOff={globallyOff}
        editor={canOpenEditor(session)}
        user={{ name: session.user?.name ?? 'Signed in', image: session.user?.image ?? null }}
      >
        {children}
      </DashboardShell>
    </DashboardLinksProvider>
  );
}
