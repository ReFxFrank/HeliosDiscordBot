import { describe, expect, it, vi } from 'vitest';
import { bttvGroup, ffzGroup, groupTwitchEmotes, sevenTvGroup } from './twitch-emotes';

describe('groupTwitchEmotes', () => {
  it('groups by how viewers unlock them, follower first, sorted by name', () => {
    const groups = groupTwitchEmotes([
      { id: 'emotesv2_b', name: 'nomz25Panic', tier: '1000', emote_type: 'subscriptions', format: ['static'] },
      { id: 'emotesv2_a', name: 'nomz25Hii', tier: '1000', emote_type: 'subscriptions', format: ['static', 'animated'] },
      { id: '301', name: 'nomz25Big', tier: '3000', emote_type: 'subscriptions', format: ['static'] },
      { id: '302', name: 'nomz25Fol', tier: '', emote_type: 'follower', format: ['static'] },
      { id: '303', name: 'nomz25Bits', tier: '', emote_type: 'bitstier', format: ['static'] },
    ]);
    expect(groups.map((g) => g.id)).toEqual([
      'twitch-follower',
      'twitch-tier1',
      'twitch-tier3',
      'twitch-bits',
    ]);
    expect(groups[1]?.emotes.map((e) => e.name)).toEqual(['nomz25Hii', 'nomz25Panic']);
    expect(groups[1]?.emotes[0]).toEqual({
      name: 'nomz25Hii',
      url: 'https://static-cdn.jtvnw.net/emoticons/v2/emotesv2_a/animated/dark/2.0',
      animated: true,
    });
  });

  it('puts emotes Twitch gives no type into their own group, not Tier 1', () => {
    const groups = groupTwitchEmotes([
      { id: 'emotesv2_x', name: 'nomz25FroggyDance', tier: '', emote_type: '', format: ['static'] },
    ]);
    expect(groups.map((g) => g.id)).toEqual(['twitch-other']);
  });

  it('skips emotes whose id could break out of the CDN address', () => {
    const groups = groupTwitchEmotes([
      { id: '../../evil', name: 'x', emote_type: 'subscriptions' },
      { id: 'a b', name: 'y', emote_type: 'subscriptions' },
    ]);
    expect(groups).toEqual([]);
  });
});

describe('third-party emotes', () => {
  it('reads 7TV', () => {
    const group = sevenTvGroup({
      emote_set: {
        emotes: [
          { id: '01ABC', name: 'froggySpin', data: { animated: true } },
          { id: 'bad/id', name: 'nope' },
        ],
      },
    });
    expect(group?.emotes).toEqual([
      { name: 'froggySpin', url: 'https://cdn.7tv.app/emote/01ABC/2x.webp', animated: true },
    ]);
    expect(sevenTvGroup({})).toBeNull();
  });

  it('reads BTTV channel and shared emotes', () => {
    const group = bttvGroup({
      channelEmotes: [{ id: '5f1', code: 'catJAM', imageType: 'gif' }],
      sharedEmotes: [{ id: '5f2', code: 'AYAYA', imageType: 'png' }],
    });
    expect(group?.emotes.map((e) => [e.name, e.url, e.animated])).toEqual([
      ['AYAYA', 'https://cdn.betterttv.net/emote/5f2/2x', false],
      ['catJAM', 'https://cdn.betterttv.net/emote/5f1/2x', true],
    ]);
    expect(bttvGroup({ message: 'user not found' })).toBeNull();
  });

  it('reads FFZ sets', () => {
    const group = ffzGroup({
      sets: {
        '1': { emoticons: [{ id: 123, name: 'OMEGALUL' }] },
        '2': { emoticons: [{ id: 456, name: 'Wiggle', animated: { '1': 'x' } }] },
      },
    });
    expect(group?.emotes).toEqual([
      { name: 'OMEGALUL', url: 'https://cdn.frankerfacez.com/emote/123/2', animated: false },
      {
        name: 'Wiggle',
        url: 'https://cdn.frankerfacez.com/emote/456/animated/2.webp',
        animated: true,
      },
    ]);
    expect(ffzGroup(null)).toBeNull();
  });
});

describe('a channel that left a provider', () => {
  it('reads a 7TV account with no emote set as no emotes, not a failure', () => {
    expect(sevenTvGroup({ id: '1', emote_set: null })?.emotes).toEqual([]);
  });
});

describe('getChannelEmotes', () => {
  it('drops a provider’s emotes once it says the channel isn’t there', async () => {
    const { getChannelEmotes, resetEmoteCache } = await import('./twitch-emotes');
    const avatars = await import('./twitch-avatars');
    resetEmoteCache();
    const appGet = vi.spyOn(avatars, 'twitchAppGet').mockImplementation(async (path) =>
      path === '/users' ? { data: [{ id: '42' }] } : { data: [] },
    );
    let bttvStatus = 200;
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('betterttv')) {
        return bttvStatus === 200
          ? new Response(JSON.stringify({ channelEmotes: [{ id: 'e1', code: 'catJAM' }] }))
          : new Response('{}', { status: bttvStatus });
      }
      return new Response('{}', { status: 404 });
    });
    try {
      const first = await getChannelEmotes('somechannel', 1_000);
      expect(first.map((g) => g.id)).toEqual(['bttv']);
      // BTTV down (500): keep showing what we had.
      bttvStatus = 500;
      const second = await getChannelEmotes('somechannel', 1_000 + 11 * 60_000);
      expect(second.map((g) => g.id)).toEqual(['bttv']);
      // BTTV says the channel isn't there any more (404): drop it.
      bttvStatus = 404;
      const third = await getChannelEmotes('somechannel', 1_000 + 22 * 60_000);
      expect(third).toEqual([]);
    } finally {
      appGet.mockRestore();
      fetchMock.mockRestore();
      resetEmoteCache();
    }
  });
});

describe('peekChannelEmotes', () => {
  it('answers from the cache at once and fills a cold one in the background', async () => {
    const { peekChannelEmotes, getChannelEmotes, resetEmoteCache, EMOTES_TTL_MS } = await import(
      './twitch-emotes'
    );
    const avatars = await import('./twitch-avatars');
    resetEmoteCache();
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const appGet = vi.spyOn(avatars, 'twitchAppGet').mockImplementation(async (path) => {
      if (path === '/users') {
        await gate;
        return { data: [{ id: '42' }] };
      }
      return { data: [] };
    });
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) =>
      String(input).includes('betterttv')
        ? new Response(JSON.stringify({ channelEmotes: [{ id: 'e1', code: 'catJAM' }] }))
        : new Response('{}', { status: 404 }),
    );
    try {
      // Cold: nothing yet, one lookup started however often the poll peeks.
      expect(peekChannelEmotes('SomeChannel', 1_000)).toBeNull();
      expect(peekChannelEmotes('somechannel', 1_001)).toBeNull();
      release();
      // Waits for the same lookup the peek started.
      await getChannelEmotes('somechannel', 1_002);
      const users = () => appGet.mock.calls.filter(([path]) => path === '/users').length;
      expect(users()).toBe(1);
      expect(peekChannelEmotes('somechannel', 2_000)?.map((g) => g.id)).toEqual(['bttv']);
      expect(users()).toBe(1);
      // Stale: still answers with what it has and asks again in the background.
      expect(peekChannelEmotes('somechannel', 1_000 + EMOTES_TTL_MS)?.map((g) => g.id)).toEqual([
        'bttv',
      ]);
      await getChannelEmotes('somechannel', 1_000 + EMOTES_TTL_MS);
      expect(users()).toBe(2);
    } finally {
      appGet.mockRestore();
      fetchMock.mockRestore();
      resetEmoteCache();
    }
  });

  it('never looks up something that isn’t a Twitch login', async () => {
    const { peekChannelEmotes } = await import('./twitch-emotes');
    const avatars = await import('./twitch-avatars');
    const appGet = vi.spyOn(avatars, 'twitchAppGet');
    try {
      expect(peekChannelEmotes('../evil')).toBeNull();
      expect(appGet).not.toHaveBeenCalled();
    } finally {
      appGet.mockRestore();
    }
  });
});
