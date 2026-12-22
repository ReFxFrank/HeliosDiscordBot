import type { Metadata, Viewport } from 'next';
import { cache } from 'react';
import { notFound, permanentRedirect } from 'next/navigation';
import { Smile } from 'lucide-react';
import { BRAND, publicPagePath } from '@refx/shared';
import { getChannelEmotes } from '../../../lib/twitch-emotes';
import { loadPublicChannel as loadChannel } from '../../../lib/twitch-public-channel';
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
import { EmotesView } from '../../../components/pond/emotes/emotes-view';
import { PublicShell } from '../../../components/pond/public-shell';
import { pondSite } from '../../../components/pond/site';
import { EmotesBrowser } from './emotes-browser';
import { SlowDown } from '../../leaderboard/slow-down';

/**
 * The public emotes page, for both its addresses: the long /emotes/<guild>
 * (page.tsx) and the homepage channel's short /emotes (app/emotes/page.tsx).
 * See lib/public-pages.ts.
 */

/** One database read per request for the viewport, metadata and page. */
const loadPublicChannel = cache(loadChannel);

/** The mobile browser bar in the page's colour (cream on the froggo theme). */
export async function emotesViewport(route: GuildRoute): Promise<Viewport> {
  if (!(await publicPageAllowed('emotes'))) return {};
  return publicThemeViewport((await resolveGuildRoute(route, loadPublicChannel))?.data.channel);
}

export async function emotesMetadata(route: GuildRoute): Promise<Metadata> {
  if (!(await publicPageAllowed('emotes'))) return { title: 'Emotes', robots: { index: false } };
  const data = (await resolveGuildRoute(route, loadPublicChannel))?.data;
  const channel = data?.channel ?? 'Twitch';
  return {
    title: `${channel} emotes`,
    description: `The emotes of twitch.tv/${channel}: Twitch, 7TV, BTTV and FFZ. Powered by ${BRAND.name}.`,
    ...(data?.config.defaults.emotes.enabled
      ? publicCanonical(
          publicPagePath('emotes', data.guild.id, data.channel, await linkHome(data.guild.id)),
        )
      : {}),
  };
}

/** Public gallery of a channel's emotes (what !emotes links to). */
export async function EmotesPage({
  route,
  searchParams,
}: {
  route: GuildRoute;
  searchParams: SearchParams;
}) {
  if (!(await publicPageAllowed('emotes'))) return <SlowDown />;
  const resolved = await resolveGuildRoute(route, loadPublicChannel);
  if (!resolved || !resolved.data.config.defaults.emotes.enabled) notFound();
  if (resolved.action === 'redirect') permanentRedirect(shortPathWithQuery('emotes', searchParams));
  const { data } = resolved;
  const groups = await getChannelEmotes(data.channel);

  if (publicTheme(data.channel) === 'froggo') {
    const site = await pondSite({
      page: 'emotes',
      guild: data.guild,
      channel: data.channel,
      config: data.config,
      home: await linkHome(data.guild.id),
    });
    return (
      <PublicShell site={site} className="pg-emotes">
        <EmotesView channel={data.channel} groups={groups} />
      </PublicShell>
    );
  }

  return (
    <PublicChannelShell
      page="emotes"
      guild={data.guild}
      channel={data.channel}
      config={data.config}
      home={await linkHome(data.guild.id)}
      eyebrow={
        <>
          <Smile aria-hidden className="h-3.5 w-3.5" />
          Emotes
        </>
      }
    >
      {groups.length === 0 ? (
        <div className="tlb-panel tlb-empty">
          No emotes to show right now. Twitch may be busy; try again in a minute.
        </div>
      ) : (
        <EmotesBrowser groups={groups} />
      )}
    </PublicChannelShell>
  );
}
