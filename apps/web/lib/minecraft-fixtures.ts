import {
  composeMinecraftView,
  parseMinecraftFeed,
  viewFromFeed,
  type MinecraftPingStatus,
  type MinecraftView,
} from './minecraft-feed';

/**
 * DEV PREVIEW ONLY: made-up stats feeds (contract v1, every field present)
 * for the /dev-preview Minecraft pages. Never import this from production
 * code: the feed is the only real source of player data.
 *
 * Every timestamp is relative to the `now` passed in, so a preview never
 * goes stale. The names and UUIDs are invented.
 */

export const MINECRAFT_FIXTURE_STATES = [
  /** Online, players on, an active goal. */
  'online',
  /** Online, nobody on (leaderboard still there), no goal. */
  'online-empty',
  /** Feed 10 minutes old → offline; leaderboard and goal kept. */
  'offline',
  /** Feed 404s and the server doesn't answer a ping → offline, no details. */
  'missing',
  /** Feed 404s but the server answers a ping → online, names only, no details. */
  'ping',
  /** Online with players, goal null (goal block hidden). */
  'goal-null',
  /** Online with players, goal in progress. */
  'goal-active',
  /** Online with players, goal finished an hour ago. */
  'goal-complete',
] as const;

export type MinecraftFixtureState = (typeof MINECRAFT_FIXTURE_STATES)[number];

export function isMinecraftFixtureState(value: unknown): value is MinecraftFixtureState {
  return (
    typeof value === 'string' && (MINECRAFT_FIXTURE_STATES as readonly string[]).includes(value)
  );
}

const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');

const RANKS = [
  { id: 'tadpole', name: 'Tadpole', minHours: 0 },
  { id: 'froglet', name: 'Froglet', minHours: 3 },
  { id: 'frog', name: 'Frog', minHours: 12 },
  { id: 'bullfrog', name: 'Bullfrog', minHours: 40 },
];

function rankOf(hours: number): { rank: string; rankName: string } {
  let r = RANKS[0] as (typeof RANKS)[number];
  for (const rank of RANKS) if (rank.minHours <= hours) r = rank;
  return { rank: r.id, rankName: r.name };
}

/** [name, uuid, playtimeHours]. One uuid is the contract's placeholder style (→ frog head). */
const PLAYERS: [string, string, number][] = [
  ['LilyPadLuna', '3f2a9c1e-5b7d-4e8f-9a0b-1c2d3e4f5a6b', 63.4],
  ['MossyMarsh', '7b8c9d0e-1f2a-4b3c-8d4e-5f6a7b8c9d0e', 41.0],
  ['CroakAndDagger', '0a1b2c3d-4e5f-4a6b-9c7d-8e9f0a1b2c3d', 27.9],
  ['TadpoleTilly', '9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b', 15.2],
  ['ReedRunner', '5d4c3b2a-1f0e-4d9c-8b7a-6f5e4d3c2b1a', 12.0],
  ['PondSkipper', '2c3d4e5f-6a7b-4c8d-9e0f-1a2b3c4d5e6f', 8.6],
  ['Ribbiton', '8f7e6d5c-4b3a-4f2e-9d1c-0b9a8f7e6d5c', 5.2],
  ['BogBuddy', '0f1e2d3c-...-...', 3.0],
  ['Newtonian', '6a5b4c3d-2e1f-4a0b-8c9d-7e6f5a4b3c2d', 2.4],
  ['FlyCatcher_7', '4e5f6a7b-8c9d-4e0f-9a1b-2c3d4e5f6a7b', 0.7],
  ['SleepyLog', '1d2e3f4a-5b6c-4d7e-8f9a-0b1c2d3e4f5a', 0.3],
];

function entry([name, uuid, hours]: [string, string, number]) {
  return { name, uuid, ...rankOf(hours), playtimeHours: hours };
}

function goal(now: number, complete: boolean) {
  const target = 2000;
  const progress = complete ? 2000 : 1234;
  return {
    name: 'Iron for the Frog Bank',
    item: 'minecraft:iron_ingot',
    itemName: 'Iron Ingot',
    target,
    progress,
    percent: Math.round((progress / target) * 1000) / 10,
    complete,
    startedAt: iso(now - 26 * 60 * 60_000),
    finishedAt: complete ? iso(now - 60 * 60_000) : null,
    rewards: [
      { item: 'minecraft:diamond', itemName: 'Diamond', count: 8 },
      { item: 'minecraft:golden_apple', itemName: 'Golden Apple', count: 2 },
    ],
    topDonors: [
      { name: 'MossyMarsh', uuid: '7b8c9d0e-1f2a-4b3c-8d4e-5f6a7b8c9d0e', amount: 640 },
      { name: 'LilyPadLuna', uuid: '3f2a9c1e-5b7d-4e8f-9a0b-1c2d3e4f5a6b', amount: 352 },
      { name: 'BogBuddy', uuid: '0f1e2d3c-...-...', amount: 118 },
    ],
  };
}

/**
 * The raw feed JSON (as the URL would serve it) for a state, or null for the
 * states with no feed ('missing', 'ping').
 */
export function minecraftFixtureFeed(state: MinecraftFixtureState, now: number): unknown {
  if (state === 'missing' || state === 'ping') return null;
  const stale = state === 'offline';
  const empty = state === 'online-empty';
  const onlineNames = [
    'LilyPadLuna',
    'CroakAndDagger',
    'Ribbiton',
    'BogBuddy',
    'Newtonian',
    'SleepyLog',
  ];
  const goalValue = state === 'goal-null' || empty ? null : goal(now, state === 'goal-complete');
  return {
    version: 1,
    generatedAt: iso(now - (stale ? 10 * 60_000 : 20_000)),
    server: {
      name: 'Ribbit Retreat',
      address: 'play.thesleepyfroggo.com',
      modpack: 'All the Mods 10',
      modpackVersion: '8.8',
      minecraft: '1.21.1',
      maxPlayers: 20,
      uptimeSeconds: 3 * 3600 + 17 * 60,
      tps: 19.8,
      mspt: 12.3,
      worldDay: 42,
    },
    online: empty ? [] : PLAYERS.filter(([name]) => onlineNames.includes(name)).map(entry),
    uniquePlayers: 27,
    leaderboard: PLAYERS.slice(0, 10).map(entry),
    ranks: RANKS,
    goal: goalValue,
  };
}

/** The ping answer for a state ('ping' only; null otherwise = no answer). */
export function minecraftFixturePing(state: MinecraftFixtureState): MinecraftPingStatus | null {
  if (state !== 'ping') return null;
  return {
    onlineCount: 4,
    maxPlayers: 20,
    sample: [
      { name: 'LilyPadLuna', uuid: '3f2a9c1e-5b7d-4e8f-9a0b-1c2d3e4f5a6b' },
      { name: 'Ribbiton', uuid: null },
      { name: 'SleepyLog', uuid: '1d2e3f4a-5b6c-4d7e-8f9a-0b1c2d3e4f5a' },
    ],
    version: '1.21.1',
  };
}

/** The view the page would get in this state, through the same code as production. */
export function minecraftFixtureView(state: MinecraftFixtureState, now: number): MinecraftView {
  const feed = parseMinecraftFeed(minecraftFixtureFeed(state, now));
  return composeMinecraftView(feed ? viewFromFeed(feed, now) : null, minecraftFixturePing(state));
}
