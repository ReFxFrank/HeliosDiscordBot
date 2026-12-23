import type { Metadata, Viewport } from 'next';
import { cache } from 'react';
import { notFound, permanentRedirect } from 'next/navigation';
import { TerminalSquare } from 'lucide-react';
import { BRAND, minecraftStatsUrl, publicPagePath } from '@refx/shared';
import { loadPublicChannel as loadChannel } from '../../../lib/twitch-public-channel';
import { buildSections } from '../../../lib/twitch-public-commands';
import { publicPageAllowed } from '../../../lib/public-rate-limit';
import {
  linkHome,
  publicCanonical,
  resolveGuildRoute,
  shortPathWithQuery,
  type GuildRoute,
  type SearchParams,
} from '../../../lib/public-pages';
import { PublicChannelShell } from '../../../components/twitch/public-channel-shell';
import { publicTheme, publicThemeViewport } from '../../../components/twitch/public-theme';
import { CommandsView } from '../../../components/pond/commands/commands-view';
import { PublicShell } from '../../../components/pond/public-shell';
import { pondSite } from '../../../components/pond/site';
import { CommandsBrowser } from './commands-browser';
import { SlowDown } from '../../leaderboard/slow-down';

/**
 * The public chat commands page, for both its addresses: the long
 * /commands/<guild> (page.tsx) and the homepage channel's short /commands
 * (app/commands/page.tsx). See lib/public-pages.ts.
 */

/** One database read per request for the viewport, metadata and page. */
const loadPublicChannel = cache(loadChannel);

/** The mobile browser bar in the page's colour (cream on the froggo theme). */
export async function commandsViewport(route: GuildRoute): Promise<Viewport> {
  if (!(await publicPageAllowed('commands'))) return {};
  return publicThemeViewport((await resolveGuildRoute(route, loadPublicChannel))?.data.channel);
}

export async function commandsMetadata(route: GuildRoute): Promise<Metadata> {
  if (!(await publicPageAllowed('commands')))
    return { title: 'Chat commands', robots: { index: false } };
  const data = (await resolveGuildRoute(route, loadPublicChannel))?.data;
  const channel = data?.channel ?? 'Twitch';
  return {
    title: `${channel} chat commands`,
    description: `Every chat command in twitch.tv/${channel}, and what it does. Powered by ${BRAND.name}.`,
    ...(data
      ? publicCanonical(
          publicPagePath('commands', data.guild.id, data.channel, await linkHome(data.guild.id)),
        )
      : {}),
  };
}

/** Public list of a channel's Twitch chat commands (what !commands links to). */
export async function CommandsPage({
  route,
  searchParams,
}: {
  route: GuildRoute;
  searchParams: SearchParams;
}) {
  if (!(await publicPageAllowed('commands'))) return <SlowDown />;
  const resolved = await resolveGuildRoute(route, loadPublicChannel);
  if (!resolved) notFound();
  if (resolved.action === 'redirect')
    permanentRedirect(shortPathWithQuery('commands', searchParams));
  const { data } = resolved;
  const home = await linkHome(data.guild.id);
  const sections = buildSections(data.config, Date.now(), {
    minecraft: home !== null && minecraftStatsUrl(process.env) !== null,
  });

  if (publicTheme(data.channel) === 'froggo') {
    const site = await pondSite({
      page: 'commands',
      guild: data.guild,
      channel: data.channel,
      config: data.config,
      home,
    });
    const open = (key: string) => site.tabs.find((tab) => tab.key === key)?.href ?? null;
    return (
      <PublicShell site={site} className="pg-commands">
        <CommandsView
          channel={data.channel}
          currency={data.config.points.name.trim() || 'points'}
          sections={sections}
          shopHref={open('rewards')}
          ttsHref={open('tts')}
        />
      </PublicShell>
    );
  }

  return (
    <PublicChannelShell
      page="commands"
      guild={data.guild}
      channel={data.channel}
      config={data.config}
      home={home}
      eyebrow={
        <>
          <TerminalSquare aria-hidden className="h-3.5 w-3.5" />
          Chat commands
        </>
      }
    >
      {sections.length === 0 ? (
        <div className="tlb-panel tlb-empty">No chat commands here yet.</div>
      ) : (
        <CommandsBrowser sections={sections} />
      )}
    </PublicChannelShell>
  );
}
