import type { Metadata, Viewport } from 'next';
import { notFound } from 'next/navigation';
import { TerminalSquare } from 'lucide-react';
import { twitchChatConfigSchema } from '@refx/shared';
import { homepageChannel } from '../../../lib/homepage-env';
import { buildSections } from '../../../lib/twitch-public-commands';
import { PublicChannelShell } from '../../../components/twitch/public-channel-shell';
import { CommandsBrowser } from '../../commands/[guildId]/commands-browser';
import { CommandsView } from '../../../components/pond/commands/commands-view';
import { PublicShell } from '../../../components/pond/public-shell';
import { pondSite } from '../../../components/pond/site';
import { publicTheme } from '../../../components/twitch/public-theme';
import '../../leaderboard/[guildId]/twitch/leaderboard.css';
import '../../commands/[guildId]/commands.css';

/**
 * DEV ONLY: the public chat commands page (/commands/<guild>) with static
 * mock data, so its look can be checked without a database. The same gate as
 * /dev-preview. Options: ?brand=1 (another channel, the brand theme),
 * ?empty=1 (no commands), ?one=1 (a single command), ?long=1 (very long names
 * and texts), ?many=1 (150 channel commands), ?frogs=1 (the frog
 * box is on), ?closed=1 (no shop or TTS).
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

/** The config with the asked-for channel commands. */
function configFor(query: Record<string, string | string[] | undefined>) {
  if (query.empty === '1' || query.one === '1') {
    return twitchChatConfigSchema.parse({
      channel: 'thesleepyfroggo',
      commands: query.one === '1' ? [{ id: 'lurk', name: 'lurk', response: 'Lurking!' }] : [],
    });
  }
  if (query.long === '1') {
    return twitchChatConfigSchema.parse({
      ...CONFIG,
      points: { enabled: true, name: 'Sleepy Lilypad Token', publicLeaderboard: true },
      rewards: {
        ...CONFIG.rewards,
        rewards: [
          {
            id: 'big',
            title: 'Big',
            command: 'thelongestrewardnameever',
            cost: 999999999,
            input: 'required',
            inputHint: 'a very long hint about what to type',
            description: 'x'.repeat(120),
            cooldown: 86000,
            perStream: 1000,
          },
        ],
      },
      commands: [
        {
          id: 'long',
          name: 'supercalifragilisticexpiali',
          aliases: ['anotherverylongaliasname', 'yetanotherlongalias'],
          response:
            'A very long answer with a link https://example.com/a/very/long/path/that/never/ends/at/all/really and $(user) and ' +
            'w'.repeat(200),
          permission: 'subscriber',
        },
      ],
    });
  }
  if (query.many === '1') {
    return twitchChatConfigSchema.parse({
      ...CONFIG,
      commands: Array.from({ length: 150 }, (_, i) => ({
        id: `c${i}`,
        name: `frog${i}`,
        response: `Frog number ${i} says ribbit.`,
      })),
    });
  }
  if (query.frogs === '1') {
    return twitchChatConfigSchema.parse({ ...CONFIG, frogBox: { enabled: true, perStream: 5 } });
  }
  return CONFIG;
}

export default async function CommandsPreviewPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (process.env.DASHBOARD_PREVIEW !== '1' || process.env.NODE_ENV === 'production') notFound();
  const query = await searchParams;
  const channel = query.brand === '1' ? 'ribbitretreat' : 'thesleepyfroggo';
  const config = configFor(query);
  // An empty channel: every built-in switched off too.
  const sections = query.empty === '1' ? [] : buildSections(config, NOW);
  const shown = query.one === '1' ? sections.slice(0, 1) : sections;
  const guild = { id: GUILD_ID, name: 'Ribbit Retreat', icon: null };

  if (publicTheme(channel) === 'froggo') {
    const site = await pondSite({
      page: 'commands',
      guild,
      channel,
      config,
      home: homepageChannel(),
    });
    const open = (key: string) =>
      query.closed === '1' ? null : (site.tabs.find((tab) => tab.key === key)?.href ?? null);
    return (
      <PublicShell site={site} className="pg-commands">
        <CommandsView
          channel={channel}
          currency={config.points.name.trim() || 'points'}
          sections={shown}
          shopHref={open('rewards')}
          ttsHref={open('tts')}
        />
      </PublicShell>
    );
  }

  return (
    <PublicChannelShell
      page="commands"
      guild={guild}
      channel={channel}
      config={config}
      home={homepageChannel()}
      eyebrow={
        <>
          <TerminalSquare aria-hidden className="h-3.5 w-3.5" />
          Chat commands
        </>
      }
    >
      {shown.length === 0 ? (
        <div className="tlb-panel tlb-empty">No chat commands here yet.</div>
      ) : (
        <CommandsBrowser sections={shown} />
      )}
    </PublicChannelShell>
  );
}
