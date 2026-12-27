import type { Metadata, Viewport } from 'next';
import { cache } from 'react';
import { notFound, permanentRedirect } from 'next/navigation';
import { Package } from 'lucide-react';
import { balanceOf, frogHoldings } from '@refx/database';
import { BRAND, publicPagePath, viewerSiteOpen, viewerTtsOpen } from '@refx/shared';
import { FrogsView } from '../../../../components/pond/frogs/frogs-view';
import { PublicShell } from '../../../../components/pond/public-shell';
import { pondSite } from '../../../../components/pond/site';
import { PublicChannelShell } from '../../../../components/twitch/public-channel-shell';
import { publicTheme, publicThemeViewport } from '../../../../components/twitch/public-theme';
import { frogBook } from '../../../../lib/frog-page';
import { homepageChannel } from '../../../../lib/homepage-env';
import {
  publicCanonical,
  resolveChannelRoute,
  routeChannel,
  shortPathWithQuery,
  type ChannelRoute,
  type SearchParams,
} from '../../../../lib/public-pages';
import { publicPageAllowed } from '../../../../lib/public-rate-limit';
import { loginIgnored, signInNotice, viewerLoginHref } from '../../../../lib/viewer-rewards';
import { readViewer } from '../../../../lib/viewer-session';
import { viewerSiteByChannel } from '../../../../lib/viewer-site';
import { SlowDown } from '../../../leaderboard/slow-down';
import { ViewerBar } from '../viewer-bar';
import { FrogsBody } from './frogs-body';

/**
 * The frog collection, for both its addresses: the long /c/<channel>/frogs
 * (page.tsx) and the homepage channel's short /frogs (app/frogs/page.tsx).
 * See lib/public-pages.ts.
 */

/** One site lookup per request for the metadata and page. */
const loadSite = cache((channel: string) => viewerSiteByChannel(channel, 'frogs'));

/** The mobile browser bar in the page's colour (cream on the froggo theme). */
export function frogsViewport(route: ChannelRoute): Viewport {
  return publicThemeViewport(routeChannel(route));
}

export async function frogsMetadata(route: ChannelRoute): Promise<Metadata> {
  const closed = { title: 'Frog collection', robots: { index: false } };
  if (!(await publicPageAllowed('frogs'))) return closed;
  const site = (await resolveChannelRoute(route, loadSite))?.data;
  if (!site) return closed;
  return {
    title: `${site.channel} frog collection`,
    description: `Every frog in twitch.tv/${site.channel}'s mystery boxes, how rare each one is, and which are yours. Powered by ${BRAND.name}.`,
    ...publicCanonical(publicPagePath('frogs', site.guild.id, site.channel, homepageChannel())),
  };
}

/**
 * Every frog there is, with the odds and the price, for anyone; and for a
 * viewer signed in with Twitch, which ones they have. Only ever the signed-in
 * viewer's own, found by their Twitch id (so a rename changes nothing); there
 * is no way to ask for anyone else's. A plain 404 unless the frog box is on
 * (frogPageOpen), the same as for a channel without Hopps.
 */
export async function FrogsPage({
  route,
  searchParams,
}: {
  route: ChannelRoute;
  searchParams: SearchParams;
}) {
  if (!(await publicPageAllowed('frogs'))) return <SlowDown />;
  const resolved = await resolveChannelRoute(route, loadSite);
  if (!resolved) notFound();
  if (resolved.action === 'redirect') permanentRedirect(shortPathWithQuery('frogs', searchParams));
  const { guild, config, channel } = resolved.data;

  const viewer = await readViewer(guild.id);
  const [holdings, balance] = await Promise.all([
    viewer ? frogHoldings(guild.id, viewer.sub) : null,
    // This page is open without Points too, when boxes are free.
    viewer && config.points.enabled ? balanceOf(guild.id, viewer.sub) : null,
  ]);
  const book = frogBook(config.frogBox.odds, holdings);
  const ignored = Boolean(viewer && loginIgnored(config.points.ignored, viewer.login));
  const signin = searchParams.signin;
  const notice = signInNotice(Array.isArray(signin) ? signin[0] : signin);
  const home = homepageChannel();

  if (publicTheme(channel) === 'froggo') {
    return (
      <PublicShell
        site={await pondSite({ page: 'frogs', guild, channel, config, home })}
        className="pg-frogs"
      >
        <FrogsView
          config={config}
          book={book}
          viewer={viewer && { name: viewer.name, balance, ignored }}
          signInHref={viewerLoginHref(guild.id, 'frogs')}
          notice={notice}
        />
      </PublicShell>
    );
  }

  return (
    <PublicChannelShell
      page="frogs"
      guild={guild}
      channel={channel}
      config={config}
      home={home}
      eyebrow={
        <>
          <Package aria-hidden className="h-3.5 w-3.5" />
          Frog collection
        </>
      }
    >
      <ViewerBar
        guildId={guild.id}
        channel={channel}
        page="frogs"
        viewer={viewer && { name: viewer.name, login: viewer.login }}
        balance={balance}
        currency={config.points.name}
        notice={notice}
        ignored={ignored}
        rewardsOpen={viewerSiteOpen(config)}
        ttsOpen={viewerTtsOpen(config)}
      />
      <FrogsBody config={config} book={book} />
    </PublicChannelShell>
  );
}
