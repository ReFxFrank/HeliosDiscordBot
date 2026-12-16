import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { TerminalSquare } from 'lucide-react';
import { BRAND } from '@refx/shared';
import { loadPublicChannel } from '../../../lib/twitch-public-channel';
import { buildSections } from '../../../lib/twitch-public-commands';
import { publicPageAllowed } from '../../../lib/public-rate-limit';
import { PublicChannelShell } from '../../../components/twitch/public-channel-shell';
import { CommandsBrowser } from './commands-browser';
import { SlowDown } from '../../leaderboard/slow-down';
import '../../leaderboard/[guildId]/twitch/leaderboard.css';
import './commands.css';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ guildId: string }>;
}): Promise<Metadata> {
  if (!(await publicPageAllowed('commands')))
    return { title: 'Chat commands', robots: { index: false } };
  const data = await loadPublicChannel((await params).guildId);
  const channel = data?.channel ?? 'Twitch';
  return {
    title: `${channel} chat commands`,
    description: `Every chat command in twitch.tv/${channel}, and what it does. Powered by ${BRAND.name}.`,
  };
}

/** Public list of a channel's Twitch chat commands (what !commands links to). */
export default async function PublicCommandsPage({
  params,
}: {
  params: Promise<{ guildId: string }>;
}) {
  if (!(await publicPageAllowed('commands'))) return <SlowDown />;
  const data = await loadPublicChannel((await params).guildId);
  if (!data) notFound();
  const sections = buildSections(data.config);

  return (
    <PublicChannelShell
      page="commands"
      guild={data.guild}
      channel={data.channel}
      config={data.config}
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
