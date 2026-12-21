import { describe, expect, it } from 'vitest';
import {
  MINECRAFT_DEFAULT_ADDRESS,
  MINECRAFT_DEFAULT_RANKS,
  composeMinecraftView,
  emptyMinecraftView,
  formatPlaytime,
  minecraftHeadUrl,
  normalizeMinecraftFeed,
  normalizeMinecraftUuid,
  parseMinecraftAddress,
  parseMinecraftFeed,
  rankForHours,
  readableItemName,
  toMinecraftCard,
  type MinecraftPingStatus,
} from './minecraft-feed';
import {
  MINECRAFT_FIXTURE_STATES,
  minecraftFixtureFeed,
  minecraftFixturePing,
  minecraftFixtureView,
} from './minecraft-fixtures';

const NOW = Date.parse('2026-12-21T18:05:00Z');

/** The contract's own example, verbatim. */
const CONTRACT_EXAMPLE = {
  version: 1,
  generatedAt: '2026-12-21T18:04:00Z',
  server: {
    name: 'Ribbit Retreat',
    address: 'play.thesleepyfroggo.com',
    modpack: 'All the Mods 10',
    modpackVersion: '8.8',
    minecraft: '1.21.1',
    maxPlayers: 20,
    uptimeSeconds: 3600,
    tps: 20.0,
    mspt: 12.3,
    worldDay: 42,
  },
  online: [
    {
      name: 'FrankBarbs',
      uuid: '0f1e2d3c-...-...',
      rank: 'froglet',
      rankName: 'Froglet',
      playtimeHours: 5.2,
    },
  ],
  uniquePlayers: 12,
  leaderboard: [
    {
      name: 'FrankBarbs',
      uuid: '0f1e2d3c-...',
      rank: 'froglet',
      rankName: 'Froglet',
      playtimeHours: 5.2,
    },
  ],
  ranks: [
    { id: 'tadpole', name: 'Tadpole', minHours: 0 },
    { id: 'froglet', name: 'Froglet', minHours: 3 },
    { id: 'frog', name: 'Frog', minHours: 12 },
    { id: 'bullfrog', name: 'Bullfrog', minHours: 40 },
  ],
  goal: null,
};

const CONTRACT_GOAL = {
  name: 'Iron for the Frog Bank',
  item: 'minecraft:iron_ingot',
  itemName: 'Iron Ingot',
  target: 2000,
  progress: 1234,
  percent: 61.7,
  complete: false,
  startedAt: '2026-12-21T17:00:00Z',
  finishedAt: null,
  rewards: [{ item: 'minecraft:diamond', itemName: 'Diamond', count: 8 }],
  topDonors: [{ name: 'FrankBarbs', uuid: '...', amount: 640 }],
};

const UUID = '069a79f4-44e9-4726-a5be-fca90e38aaf5';

describe('parseMinecraftFeed', () => {
  it('accepts the contract example (placeholder uuids become null, nothing dropped)', () => {
    const feed = parseMinecraftFeed(CONTRACT_EXAMPLE);
    expect(feed).not.toBeNull();
    expect(feed?.online).toEqual([
      { name: 'FrankBarbs', uuid: null, rank: 'froglet', rankName: 'Froglet', playtimeHours: 5.2 },
    ]);
    expect(feed?.leaderboard).toHaveLength(1);
    expect(feed?.ranks).toHaveLength(4);
    expect(feed?.server.address).toBe('play.thesleepyfroggo.com');
    expect(feed?.goal).toBeNull();
  });

  it('accepts the contract goal example', () => {
    const feed = parseMinecraftFeed({ ...CONTRACT_EXAMPLE, goal: CONTRACT_GOAL });
    expect(feed?.goal).toMatchObject({
      name: 'Iron for the Frog Bank',
      target: 2000,
      progress: 1234,
      rewards: [{ item: 'minecraft:diamond', itemName: 'Diamond', count: 8 }],
      topDonors: [{ name: 'FrankBarbs', uuid: null, amount: 640 }],
    });
  });

  it('refuses anything that is not a v1 feed object', () => {
    for (const bad of [
      null,
      'nope',
      42,
      [],
      {},
      { ...CONTRACT_EXAMPLE, version: 2 },
      { version: '1' },
    ]) {
      expect(parseMinecraftFeed(bad)).toBeNull();
    }
  });

  it('drops bad list entries but keeps the rest of the feed', () => {
    const feed = parseMinecraftFeed({
      ...CONTRACT_EXAMPLE,
      online: [
        { name: 'Good_One', uuid: UUID, rank: 'frog', rankName: 'Frog', playtimeHours: 13 },
        { name: '§cAnonymous Player', uuid: UUID },
        { name: 'has space' },
        { uuid: UUID },
        'FrankBarbs',
        null,
        { name: 'NoExtras' },
      ],
      leaderboard: 'not a list',
      ranks: [
        { id: 'tadpole', name: 'Tadpole', minHours: -1 },
        { id: 'frog', name: 'Frog', minHours: 12 },
      ],
    });
    expect(feed?.online.map((p) => p.name)).toEqual(['Good_One', 'NoExtras']);
    expect(feed?.online[1]).toEqual({
      name: 'NoExtras',
      uuid: null,
      rank: null,
      rankName: null,
      playtimeHours: null,
    });
    expect(feed?.leaderboard).toEqual([]);
    expect(feed?.ranks.map((r) => r.id)).toEqual(['frog']);
  });

  it('turns bad fields into nulls instead of failing', () => {
    const feed = parseMinecraftFeed({
      version: 1,
      generatedAt: 'yesterday-ish',
      server: {
        name: '\u202eevil',
        address: 'not an address!',
        maxPlayers: -3,
        tps: null,
        mspt: 'fast',
      },
      uniquePlayers: 1.5,
      goal: { name: 'No target' },
    });
    expect(feed).toMatchObject({
      generatedAt: null,
      server: { name: null, address: null, maxPlayers: null, tps: null, mspt: null },
      online: [],
      leaderboard: [],
      ranks: [],
      uniquePlayers: null,
      goal: null,
    });
  });

  it('caps list lengths', () => {
    const many = Array.from({ length: 1000 }, (_, i) => ({ name: `P${i}`, playtimeHours: i }));
    const feed = parseMinecraftFeed({ ...CONTRACT_EXAMPLE, online: many, leaderboard: many });
    expect(feed?.online).toHaveLength(200);
    expect(feed?.leaderboard).toHaveLength(50);
  });
});

describe('normalizeMinecraftFeed', () => {
  it('is online when fresh, with fallbacks and ranks', () => {
    const view = normalizeMinecraftFeed(CONTRACT_EXAMPLE, NOW);
    expect(view).toMatchObject({
      status: 'online',
      source: 'feed',
      address: 'play.thesleepyfroggo.com',
      onlineCount: 1,
      maxPlayers: 20,
      uniquePlayers: 12,
      generatedAt: '2026-12-21T18:04:00.000Z',
      updatedAgoSeconds: 60,
      detailsAvailable: true,
      server: {
        modpack: 'All the Mods 10',
        modpackVersion: '8.8',
        minecraft: '1.21.1',
        tps: 20,
        uptimeSeconds: 3600,
      },
    });
    expect(view?.online[0]).toEqual({
      name: 'FrankBarbs',
      uuid: null,
      rank: 'froglet',
      rankName: 'Froglet',
      playtimeHours: 5.2,
    });
  });

  it('is offline once generatedAt is over 3 minutes old, keeping the leaderboard', () => {
    const at = NOW - 3 * 60_000 - 1;
    const view = normalizeMinecraftFeed(
      { ...CONTRACT_EXAMPLE, generatedAt: new Date(at).toISOString() },
      NOW,
    );
    expect(view).toMatchObject({
      status: 'offline',
      source: 'feed',
      online: [],
      onlineCount: 0,
      detailsAvailable: true,
    });
    expect(view?.leaderboard).toHaveLength(1);
    expect(view?.server).toMatchObject({
      uptimeSeconds: null,
      tps: null,
      mspt: null,
      worldDay: 42,
    });
    expect(view?.updatedAgoSeconds).toBe(180);
    // Exactly 3 minutes is still online.
    const edge = normalizeMinecraftFeed(
      { ...CONTRACT_EXAMPLE, generatedAt: new Date(NOW - 3 * 60_000).toISOString() },
      NOW,
    );
    expect(edge?.status).toBe('online');
  });

  it('treats a garbage or far-future generatedAt as offline', () => {
    for (const generatedAt of [
      'garbage',
      '',
      null,
      12345,
      '2026-13-45T99:99:99Z',
      '2027-01-01T00:00:00Z',
    ]) {
      const view = normalizeMinecraftFeed({ ...CONTRACT_EXAMPLE, generatedAt }, NOW);
      expect(view?.status, String(generatedAt)).toBe('offline');
      expect(view?.generatedAt).toBeNull();
      expect(view?.updatedAgoSeconds).toBeNull();
    }
    const view = normalizeMinecraftFeed({ ...CONTRACT_EXAMPLE, generatedAt: undefined }, NOW);
    expect(view?.status).toBe('offline');
  });

  it('allows small clock skew ahead', () => {
    const view = normalizeMinecraftFeed(
      { ...CONTRACT_EXAMPLE, generatedAt: new Date(NOW + 30_000).toISOString() },
      NOW,
    );
    expect(view).toMatchObject({ status: 'online', updatedAgoSeconds: 0 });
  });

  it('falls back for missing server info, ranks and rank names', () => {
    const view = normalizeMinecraftFeed(
      {
        version: 1,
        generatedAt: '2026-12-21T18:04:30Z',
        online: [
          { name: 'Alpha', playtimeHours: 12.5 },
          { name: 'Beta', rank: 'bullfrog', playtimeHours: 50 },
          { name: 'Gamma' },
          { name: 'alpha', playtimeHours: 1 },
        ],
      },
      NOW,
    );
    expect(view?.address).toBe(MINECRAFT_DEFAULT_ADDRESS);
    expect(view?.server).toMatchObject({
      name: 'Ribbit Retreat',
      modpack: 'All the Mods 10',
      modpackVersion: '8.8',
      minecraft: '1.21.1',
    });
    expect(view?.ranks).toEqual([...MINECRAFT_DEFAULT_RANKS]);
    expect(view?.online).toEqual([
      { name: 'Alpha', uuid: null, rank: 'frog', rankName: 'Frog', playtimeHours: 12.5 },
      { name: 'Beta', uuid: null, rank: 'bullfrog', rankName: 'Bullfrog', playtimeHours: 50 },
      { name: 'Gamma', uuid: null, rank: null, rankName: null, playtimeHours: null },
    ]);
    expect(view?.maxPlayers).toBeNull();
    expect(view?.uniquePlayers).toBeNull();
  });

  it('sorts the leaderboard by playtime and keeps the top 10', () => {
    const leaderboard = Array.from({ length: 14 }, (_, i) => ({ name: `P${i}`, playtimeHours: i }));
    const view = normalizeMinecraftFeed({ ...CONTRACT_EXAMPLE, leaderboard }, NOW);
    expect(view?.leaderboard.map((p) => p.name)).toEqual([
      'P13',
      'P12',
      'P11',
      'P10',
      'P9',
      'P8',
      'P7',
      'P6',
      'P5',
      'P4',
    ]);
  });

  it('works out goal percent, item name and completion', () => {
    const view = normalizeMinecraftFeed({ ...CONTRACT_EXAMPLE, goal: CONTRACT_GOAL }, NOW);
    expect(view?.goal).toMatchObject({ percent: 61.7, complete: false, itemName: 'Iron Ingot' });

    const tagged = normalizeMinecraftFeed(
      {
        ...CONTRACT_EXAMPLE,
        goal: { ...CONTRACT_GOAL, item: '#c:ingots/iron', itemName: null, progress: 2500 },
      },
      NOW,
    );
    expect(tagged?.goal).toMatchObject({ itemName: 'Iron Ingots', percent: 100, complete: true });

    const old = normalizeMinecraftFeed(
      {
        ...CONTRACT_EXAMPLE,
        goal: { ...CONTRACT_GOAL, complete: true, finishedAt: '2026-12-01T00:00:00Z' },
      },
      NOW,
    );
    expect(old?.goal).toBeNull();
  });
});

describe('rankForHours', () => {
  it('follows the thresholds', () => {
    expect(rankForHours(0).id).toBe('tadpole');
    expect(rankForHours(2.99).id).toBe('tadpole');
    expect(rankForHours(3).id).toBe('froglet');
    expect(rankForHours(11.9).id).toBe('froglet');
    expect(rankForHours(12).id).toBe('frog');
    expect(rankForHours(39.99).id).toBe('frog');
    expect(rankForHours(40).id).toBe('bullfrog');
    expect(rankForHours(4000).name).toBe('Bullfrog');
  });

  it('treats junk hours as 0 and uses a custom ladder in any order', () => {
    expect(rankForHours(null).id).toBe('tadpole');
    expect(rankForHours(-5).id).toBe('tadpole');
    expect(rankForHours(Number.NaN).id).toBe('tadpole');
    const ladder = [
      { id: 'b', name: 'B', minHours: 10 },
      { id: 'a', name: 'A', minHours: 1 },
    ];
    expect(rankForHours(0, ladder).id).toBe('a');
    expect(rankForHours(10, ladder).id).toBe('b');
    expect(rankForHours(5, []).id).toBe('froglet');
  });
});

describe('uuids and heads', () => {
  it('accepts strict dashed or undashed hex only', () => {
    expect(normalizeMinecraftUuid(UUID)).toBe(UUID);
    expect(normalizeMinecraftUuid(UUID.replace(/-/g, '').toUpperCase())).toBe(UUID);
    for (const bad of [
      '0f1e2d3c-...-...',
      '...',
      '',
      null,
      42,
      `${UUID}x`,
      '069a79f4-44e94726-a5be-fca90e38aaf5',
      '069a79f4-44e9-4726-a5be-fca90e38aaf',
      '../../evil',
      '00000000-0000-0000-0000-000000000000',
    ]) {
      expect(normalizeMinecraftUuid(bad), String(bad)).toBeNull();
    }
  });

  it('builds mc-heads URLs only from valid uuids', () => {
    expect(minecraftHeadUrl(UUID)).toBe(`https://mc-heads.net/avatar/${UUID}/32`);
    expect(minecraftHeadUrl(UUID.replace(/-/g, ''), 64)).toBe(
      `https://mc-heads.net/avatar/${UUID}/64`,
    );
    expect(minecraftHeadUrl('0f1e2d3c-...')).toBeNull();
    expect(minecraftHeadUrl(null)).toBeNull();
    expect(minecraftHeadUrl(UUID, 100_000)).toBe(`https://mc-heads.net/avatar/${UUID}/256`);
  });
});

describe('helpers', () => {
  it('parses addresses', () => {
    expect(parseMinecraftAddress('play.thesleepyfroggo.com')).toEqual({
      host: 'play.thesleepyfroggo.com',
      port: null,
    });
    expect(parseMinecraftAddress('10.0.0.5:25566')).toEqual({ host: '10.0.0.5', port: 25566 });
    for (const bad of ['', 'a b', 'host:0', 'host:70000', 'http://x', '-bad.com', 'x:']) {
      expect(parseMinecraftAddress(bad), bad).toBeNull();
    }
  });

  it('names items', () => {
    expect(readableItemName('minecraft:golden_apple')).toBe('Golden Apple');
    expect(readableItemName('#c:ingots/iron')).toBe('Iron Ingots');
    expect(readableItemName(null)).toBeNull();
  });

  it('formats playtime', () => {
    expect(formatPlaytime(0.5)).toBe('30 min');
    expect(formatPlaytime(5.24)).toBe('5.2 h');
    expect(formatPlaytime(1234.4)).toBe('1,234 h');
    expect(formatPlaytime(null)).toBe('–');
  });
});

describe('composeMinecraftView', () => {
  const PING: MinecraftPingStatus = {
    onlineCount: 5,
    maxPlayers: 20,
    sample: [
      { name: 'FrankBarbs', uuid: null },
      { name: 'Stranger', uuid: UUID },
    ],
    version: '1.21.1',
  };

  it('keeps a fresh feed and ignores the ping', () => {
    const feed = normalizeMinecraftFeed(CONTRACT_EXAMPLE, NOW);
    expect(composeMinecraftView(feed, PING)).toBe(feed);
  });

  it('uses a ping when there is no feed, with details unavailable', () => {
    const view = composeMinecraftView(null, PING);
    expect(view).toMatchObject({
      status: 'online',
      source: 'ping',
      onlineCount: 5,
      maxPlayers: 20,
      detailsAvailable: false,
      leaderboard: [],
    });
    expect(view.online).toEqual([
      { name: 'FrankBarbs', uuid: null, rank: null, rankName: null, playtimeHours: null },
      { name: 'Stranger', uuid: UUID, rank: null, rankName: null, playtimeHours: null },
    ]);
  });

  it('matches ping names to a stale feed’s leaderboard', () => {
    const stale = normalizeMinecraftFeed(
      { ...CONTRACT_EXAMPLE, generatedAt: '2026-12-20T00:00:00Z' },
      NOW,
    );
    const view = composeMinecraftView(stale, PING);
    expect(view).toMatchObject({ status: 'online', source: 'ping', detailsAvailable: true });
    expect(view.online[0]).toMatchObject({
      name: 'FrankBarbs',
      rank: 'froglet',
      playtimeHours: 5.2,
    });
    expect(view.leaderboard).toHaveLength(1);
  });

  it('is offline with nothing', () => {
    expect(composeMinecraftView(null, null)).toEqual(emptyMinecraftView());
    expect(emptyMinecraftView()).toMatchObject({
      status: 'offline',
      source: 'none',
      detailsAvailable: false,
    });
  });

  it('slices a card', () => {
    const card = toMinecraftCard(composeMinecraftView(null, PING), 1);
    expect(card).toMatchObject({
      status: 'online',
      onlineCount: 5,
      morePlayers: 4,
      address: MINECRAFT_DEFAULT_ADDRESS,
    });
    expect(card.players).toHaveLength(1);
  });
});

describe('fixtures', () => {
  it('are complete contract feeds that parse without dropping anything', () => {
    for (const state of MINECRAFT_FIXTURE_STATES) {
      const raw = minecraftFixtureFeed(state, NOW) as typeof CONTRACT_EXAMPLE | null;
      if (raw === null) continue;
      expect(Object.keys(raw).sort()).toEqual(Object.keys(CONTRACT_EXAMPLE).sort());
      expect(Object.keys(raw.server).sort()).toEqual(Object.keys(CONTRACT_EXAMPLE.server).sort());
      const feed = parseMinecraftFeed(raw);
      expect(feed, state).not.toBeNull();
      expect(feed?.online).toHaveLength(raw.online.length);
      expect(feed?.leaderboard).toHaveLength(raw.leaderboard.length);
      if (raw.goal) {
        const goal = raw.goal as unknown as typeof CONTRACT_GOAL;
        expect(Object.keys(goal).sort()).toEqual(Object.keys(CONTRACT_GOAL).sort());
        expect(feed?.goal?.topDonors).toHaveLength(goal.topDonors.length);
      }
    }
  });

  it('render the intended states', () => {
    const view = (s: (typeof MINECRAFT_FIXTURE_STATES)[number]) => minecraftFixtureView(s, NOW);
    expect(view('online')).toMatchObject({
      status: 'online',
      source: 'feed',
      onlineCount: 6,
      goal: { complete: false },
    });
    expect(view('online-empty')).toMatchObject({ status: 'online', onlineCount: 0, goal: null });
    expect(view('offline')).toMatchObject({
      status: 'offline',
      source: 'feed',
      detailsAvailable: true,
    });
    expect(view('offline').leaderboard).toHaveLength(10);
    expect(view('missing')).toMatchObject({
      status: 'offline',
      source: 'none',
      detailsAvailable: false,
    });
    expect(view('ping')).toMatchObject({
      status: 'online',
      source: 'ping',
      onlineCount: 4,
      detailsAvailable: false,
    });
    expect(minecraftFixturePing('ping')?.sample).toHaveLength(3);
    expect(view('goal-null').goal).toBeNull();
    expect(view('goal-active').goal).toMatchObject({ complete: false, percent: 61.7 });
    expect(view('goal-complete').goal).toMatchObject({ complete: true, percent: 100 });
    // Ranks in the fixtures agree with the thresholds.
    for (const p of view('online').leaderboard)
      expect(p.rank).toBe(rankForHours(p.playtimeHours).id);
  });
});
