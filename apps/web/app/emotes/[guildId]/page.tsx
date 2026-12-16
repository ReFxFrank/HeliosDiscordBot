import type { Metadata, Viewport } from 'next';
import { cache } from 'react';
import { notFound } from 'next/navigation';
import { Smile } from 'lucide-react';
import { BRAND } from '@refx/shared';
import { getChannelEmotes } from '../../../lib/twitch-emotes';
import { loadPublicChannel as loadChannel } from '../../../lib/twitch-public-channel';
import { publicPageAllowed } from '../../../lib/public-rate-limit';
import { PublicChannelShell } from '../../../components/twitch/public-channel-shell';
import { publicThemeViewport } from '../../../components/twitch/public-theme';
import { EmotesBrowser } from './emotes-browser';
import { SlowDown } from '../../leaderboard/slow-down';
import '../../leaderboard/[guildId]/twitch/leaderboard.css';
import '../../commands/[guildId]/commands.css';
import './emotes.css';

export const dynamic = 'force-dynamic';

/** One database read per request for the viewport, metadata and page. */
const loadPublicChannel = cache(loadChannel);

/** The mobile browser bar in the page's colour (cream on the froggo theme). */
export async function generateViewport({
  params,
}: {
  params: Promise<{ guildId: string }>;
}): Promise<Viewport> {
  if (!(await publicPageAllowed('emotes'))) return {};
  return publicThemeViewport((await loadPublicChannel((await params).guildId))?.channel);
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ guildId: string }>;
}): Promise<Metadata> {
  if (!(await publicPageAllowed('emotes'))) return { title: 'Emotes', robots: { index: false } };
  const data = await loadPublicChannel((await params).guildId);
  const channel = data?.channel ?? 'Twitch';
  return {
    title: `${channel} emotes`,
    description: `The emotes of twitch.tv/${channel}: Twitch, 7TV, BTTV and FFZ. Powered by ${BRAND.name}.`,
  };
}

/** Public gallery of a channel's emotes (what !emotes links to). */
export default async function PublicEmotesPage({
  params,
}: {
  params: Promise<{ guildId: string }>;
}) {
  if (!(await publicPageAllowed('emotes'))) return <SlowDown />;
  const data = await loadPublicChannel((await params).guildId);
  if (!data || !data.config.defaults.emotes.enabled) notFound();
  const groups = await getChannelEmotes(data.channel);

  return (
    <PublicChannelShell
      page="emotes"
      guild={data.guild}
      channel={data.channel}
      config={data.config}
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
