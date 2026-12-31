import {
  AudioLines,
  BarChart3,
  Clapperboard,
  Coins,
  Gift,
  Hammer,
  Hash,
  House,
  LayoutDashboard,
  LayoutGrid,
  LineChart,
  MoonStar,
  Music,
  PackageOpen,
  PanelTop,
  PartyPopper,
  Pickaxe,
  Plug,
  Quote,
  ScrollText,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  SquareSlash,
  SquareTerminal,
  WandSparkles,
  type LucideIcon,
} from 'lucide-react';
import { groupedModuleMeta } from '../../lib/modules';

/**
 * Where everything in the dashboard is: the sidebar's links, the tabs that
 * hold pages which belong together, and what the search finds. Paths are what
 * follows /servers/<id>; the components turn them into addresses.
 */

export type DashSide = 'discord' | 'twitch';

export interface DashPage {
  path: string;
  label: string;
  /** Other words people search for. */
  words?: string;
}

export interface DashItem extends DashPage {
  icon: LucideIcon;
  /** Pages of their own that share this link: shown as tabs over each of them (this page first). */
  tabs?: DashPage[];
  /** Pages reached from this one, which keep its link lit. */
  also?: string[];
  /** Which count of waiting things the link carries. */
  waiting?: 'tts' | 'orders';
}

export interface DashGroup {
  label: string;
  items: DashItem[];
  /** Can be folded away; true when it starts folded. */
  folds?: boolean;
}

const t = (rest: string) => `/twitch${rest}`;

/** Only for the people it is meant for (lib/editor-access.ts). */
const EDITOR = t('/editor');

const TWITCH: DashGroup[] = [
  {
    label: 'Stream',
    items: [
      { path: t(''), label: 'Overview', icon: MoonStar, words: 'connect account channel status' },
      {
        path: t('/analytics'),
        label: 'Analytics',
        icon: LineChart,
        words: 'stats followers viewers messages growth',
      },
      {
        path: t('/stream-alerts'),
        label: 'Alerts',
        icon: PartyPopper,
        tabs: [
          {
            path: t('/stream-alerts'),
            label: 'On stream',
            words: 'alerts goal follower sub bits raid party music lights rgb gif',
          },
          {
            path: t('/alerts'),
            label: 'In chat',
            words: 'alerts chat raid follow poll hype train message',
          },
        ],
      },
      {
        path: t('/bonk'),
        label: 'Bonk',
        icon: Hammer,
        words: 'throw barrage items sounds overlay obs',
      },
      {
        path: t('/model'),
        label: 'Model',
        icon: Sparkles,
        words: 'vtube studio hotkey expression',
      },
      {
        path: t('/deck'),
        label: 'Frog Deck',
        icon: LayoutGrid,
        words: 'buttons obs scene mods device screen stream deck',
        also: [t('/deck/device')],
      },
      {
        path: EDITOR,
        label: 'Video editor',
        icon: Clapperboard,
        words: 'clip vod cut tiktok youtube shorts captions export',
      },
    ],
  },
  {
    label: 'Chat',
    items: [
      {
        path: t('/commands'),
        label: 'Commands',
        icon: SquareTerminal,
        tabs: [
          { path: t('/commands'), label: 'Custom', words: 'custom commands own reply' },
          { path: t('/defaults'), label: 'Default', words: 'default commands built in uptime' },
          { path: t('/keywords'), label: 'Keywords', words: 'auto reply phrase' },
          { path: t('/timers'), label: 'Timers', words: 'repeat message minutes' },
        ],
      },
      {
        path: t('/filters'),
        label: 'Moderation',
        icon: ShieldCheck,
        tabs: [
          { path: t('/filters'), label: 'Spam filters', words: 'links caps emotes symbols' },
          { path: t('/blocked-terms'), label: 'Blocked terms', words: 'banned words' },
        ],
      },
      {
        path: t('/logs'),
        label: 'Log',
        icon: ScrollText,
        words: 'history who changed redeemed deck presses',
      },
      {
        path: t('/quotes'),
        label: 'Quotes & counters',
        icon: Quote,
        tabs: [
          { path: t('/quotes'), label: 'Quotes' },
          { path: t('/counters'), label: 'Counters', words: 'deaths count overlay' },
        ],
      },
      {
        path: t('/songs'),
        label: 'Songs',
        icon: Music,
        words: 'song requests sr queue player youtube',
      },
      {
        path: t('/tts'),
        label: 'Text to speech',
        icon: AudioLines,
        words: 'tts voices queue approve reject limits blocked words',
        waiting: 'tts',
      },
    ],
  },
  {
    label: 'Community',
    items: [
      {
        path: t('/points'),
        label: 'Points',
        icon: Coins,
        tabs: [
          {
            path: t('/points'),
            label: 'Earning and games',
            words: 'points ribbits check-in daily bonus gamble slots duel heist raffle',
          },
          {
            path: t('/points/viewers'),
            label: 'Viewers',
            words: 'balance watch time leaderboard reset',
          },
        ],
      },
      {
        path: t('/rewards'),
        label: 'Rewards',
        icon: Gift,
        words: 'redeem price shop refund orders waiting discount',
        waiting: 'orders',
      },
      {
        path: t('/frogs'),
        label: 'Frogs',
        icon: PackageOpen,
        words: 'frog blind box mystery collection odds shiny rarity give remove overlay obs',
      },
      {
        path: t('/homepage'),
        label: 'Homepage',
        icon: House,
        words: 'site about rules schedule socials credits clips',
      },
    ],
  },
  {
    label: 'Setup',
    items: [
      {
        path: t('/integrations'),
        label: 'Connections',
        icon: Plug,
        tabs: [
          {
            path: t('/integrations'),
            label: 'Apps',
            words: 'integrations riot youtube last.fm tiktok mastodon valorant',
          },
          {
            path: t('/controls'),
            label: 'Bot controls',
            words: 'shoutout say speak join leave nuke',
          },
        ],
      },
    ],
  },
];

const MODULE_WORDS: Record<string, string> = {
  welcome: 'join leave card dm boost greeting',
  moderation: 'cases ban warn timeout kick history punishment lockdown',
  leveling: 'xp rank card levels voice',
  tickets: 'support help claim transcript',
  roles: 'reaction role menus panel buttons colour',
  automod: 'spam links invites caps bad words raid filter',
  verification: 'verify captcha human gate',
  logging: 'logs audit edited deleted',
  autoroles: 'join role bots',
  starboard: 'stars best messages',
  achievements: 'milestones badges',
  commands: 'prefix auto reply',
  invites: 'who invited',
  applications: 'forms apply staff',
  social: 'live twitch youtube tiktok notify',
  giveaways: 'winner prize',
  scheduled: 'repeat later timer',
  stats: 'member count channel',
  'temp-voice': 'voice room create',
  suggestions: 'ideas feedback',
  polls: 'vote question',
};

/**
 * Modules the bot's owner has switched off everywhere are left out completely.
 * `home`: this is the homepage's own server, the only one with a Minecraft server.
 * `editor`: the video editor is for whoever is signed in.
 */
export function dashGroups(
  side: DashSide,
  off: ReadonlySet<string>,
  home = false,
  editor = false,
): DashGroup[] {
  if (side === 'twitch') {
    if (editor) return TWITCH;
    return TWITCH.map((group) => ({
      ...group,
      items: group.items.filter((item) => item.path !== EDITOR),
    }));
  }
  const modules = groupedModuleMeta()
    .filter((entry) => entry.group !== 'Twitch')
    .map((entry): DashGroup => ({
      label: entry.group,
      folds: entry.group !== 'ReFx City' && entry.group !== 'Essentials',
      items: entry.modules
        .filter((module) => !off.has(module.module))
        .map((module) => ({
          path: `/${module.configSlug}`,
          label: module.name,
          icon: module.icon,
          words: MODULE_WORDS[module.configSlug ?? ''],
          also: module.configSlug === 'leveling' ? ['/leaderboard'] : undefined,
        })),
    }))
    .filter((group) => group.items.length > 0);
  const city = modules.filter((group) => group.label === 'ReFx City');
  return [
    ...city,
    {
      label: 'Server',
      items: [
        {
          path: '',
          label: 'Overview',
          icon: LayoutDashboard,
          words: 'modules quick setup members on off',
        },
        { path: '/insights', label: 'Insights', icon: BarChart3, words: 'stats growth members' },
        ...(home
          ? [
              {
                path: '/minecraft',
                label: 'Minecraft server',
                icon: Pickaxe,
                words: 'restart stop start backup kick ban mute announce players atm10 game',
              },
            ]
          : []),
        {
          path: '/settings',
          label: 'Settings',
          icon: SlidersHorizontal,
          words: 'language timezone colour staff roles backup export import',
        },
      ],
    },
    ...modules.filter((group) => group.label !== 'ReFx City'),
    {
      label: 'Server tools',
      items: [
        {
          path: '/slash-commands',
          label: 'Slash commands',
          icon: SquareSlash,
          words: 'switch off disable',
        },
        { path: '/embeds', label: 'Embeds', icon: PanelTop, words: 'builder message post' },
        { path: '/channels', label: 'Channels', icon: Hash, words: 'delete tidy category' },
        {
          path: '/setup',
          label: 'Server setup',
          icon: WandSparkles,
          words: 'template preset start roles',
        },
      ],
    },
  ];
}

/** The path after /servers/<id> of a dashboard page's real route ('' for the overview). */
export function dashRest(route: string): string {
  return route.replace(/^\/servers\/[^/]+/, '').replace(/\/$/, '');
}

export const sideOf = (rest: string): DashSide =>
  rest === '/twitch' || rest.startsWith('/twitch/') ? 'twitch' : 'discord';

const pagesOf = (item: DashItem) => [
  item.path,
  ...(item.tabs ?? []).map((tab) => tab.path),
  ...(item.also ?? []),
];

/** The sidebar link a page belongs to. */
export function itemFor(groups: readonly DashGroup[], rest: string): DashItem | null {
  return (
    groups.flatMap((group) => group.items).find((item) => pagesOf(item).includes(rest)) ?? null
  );
}

export interface DashHit extends DashPage {
  icon: LucideIcon;
  where: string;
  side: DashSide;
}

/** Everything the search can open: each link, and each page that is only a tab. */
export function findList(off: ReadonlySet<string>, home = false, editor = false): DashHit[] {
  return (['twitch', 'discord'] as const).flatMap((side) =>
    dashGroups(side, off, home, editor).flatMap((group) =>
      group.items.flatMap((item): DashHit[] =>
        item.tabs
          ? item.tabs.map((tab) => ({ ...tab, icon: item.icon, where: item.label, side }))
          : [{ ...item, where: group.label, side }],
      ),
    ),
  );
}

/** This side first, and a match in the name before a match in the other words. */
export function findPages(list: readonly DashHit[], query: string, near: DashSide, max = 7) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const all = (text: string) => words.every((word) => text.toLowerCase().includes(word));
  const rank = (hit: DashHit) => (hit.side === near ? 0 : 2) + (all(hit.label) ? 0 : 1);
  return list
    .filter((hit) =>
      words.length ? all(`${hit.label} ${hit.where} ${hit.words ?? ''}`) : hit.side === near,
    )
    .sort((a, b) => rank(a) - rank(b))
    .slice(0, max);
}
