import type { Metadata, Viewport } from 'next';
import { notFound } from 'next/navigation';
import { TerminalSquare } from 'lucide-react';
import { twitchChatConfigSchema } from '@refx/shared';
import { homepageChannel } from '../../../lib/homepage-env';
import { buildSections } from '../../../lib/twitch-public-commands';
import { PublicChannelShell } from '../../../components/twitch/public-channel-shell';
import { CommandsBrowser } from '../../commands/[guildId]/commands-browser';
import '../../leaderboard/[guildId]/twitch/leaderboard.css';
import '../../commands/[guildId]/commands.css';

/**
 * DEV ONLY: the public chat commands page (/commands/<guild>) with static
 * mock data, so its look can be checked without a database. The same gate as
 * /dev-preview. Options: ?brand=1 (another channel, the brand theme),
 * ?empty=1 (no commands).
 */
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Commands preview' };
export const viewport: Viewport = { themeColor: '#fbf3e4' };

const GUILD_ID = '100000000000000001';
const NOW = Date.UTC(2026, 11, 16, 20, 0);

const CONFIG = twitchChatConfigSchema.parse({
  channel: 'thesleepyfroggo',
  points: { enabled: true, name: 'Ribbits', publicLeaderboard: true },
  rewards: {
    viewerSite: true,
    rewards: [
      {
        id: 'hydrate',
        title: 'Hydrate',
        command: 'hydrate',
        cost: 250,
        description: 'Froggo takes a big sip of water.',
        cooldown: 300,
        allowWeb: true,
      },
      {
        id: 'survivor',
        title: 'Choose My Survivor!',
        command: 'survivor',
        cost: 1500,
        input: 'required',
        inputHint: 'survivor’s name',
        perStream: 3,
        allowWeb: true,
      },
    ],
  },
  commands: [
    {
      id: 'discord',
      name: 'discord',
      aliases: ['disc'],
      response: 'Come hang out in the pond: https://discord.gg/example',
    },
    {
      id: 'lurk',
      name: 'lurk',
      response: '$(user) is cosy in the reeds, lurking. Thanks for the company!',
      cooldown: 30,
    },
    {
      id: 'schedule',
      name: 'schedule',
      response: 'Streams Tue, Thu and Sat from 7pm UK time. Naps in between.',
      whenOffline: true,
      whenLive: false,
    },
    {
      id: 'raidcall',
      name: 'raidcall',
      response: 'Raid message: froggoLove $(user) sent the pond to say hi! froggoLove',
      permission: 'moderator',
    },
  ],
});

export default async function CommandsPreviewPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (process.env.DASHBOARD_PREVIEW !== '1' || process.env.NODE_ENV === 'production') notFound();
  const query = await searchParams;
  const channel = query.brand === '1' ? 'ribbitretreat' : 'thesleepyfroggo';
  const sections = query.empty === '1' ? [] : buildSections(CONFIG, NOW);

  return (
    <PublicChannelShell
      page="commands"
      guild={{ id: GUILD_ID, name: 'Ribbit Retreat', icon: null }}
      channel={channel}
      config={CONFIG}
      home={homepageChannel()}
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
