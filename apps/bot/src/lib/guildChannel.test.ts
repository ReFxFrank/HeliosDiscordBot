import { describe, expect, it, vi } from 'vitest';
import type { Client, Guild } from 'discord.js';
import { configuredTextChannel, guildChannel, guildTextChannel } from './guildChannel';

const channel = (id: string, guildId: string, text = true) => ({
  id,
  guildId,
  isTextBased: () => text,
});

/** A guild whose cache holds `cached`; fetch finds `fetchable`, or throws like discord.js does for other guilds' ids. */
function fakeGuild(id: string, cached: unknown[], fetchable: unknown[] = []) {
  const cache = new Map(cached.map((c) => [(c as { id: string }).id, c]));
  const byId = new Map(fetchable.map((c) => [(c as { id: string }).id, c]));
  return {
    id,
    channels: {
      cache,
      fetch: vi.fn(async (channelId: string) => {
        const hit = byId.get(channelId);
        if (!hit) throw new Error('GuildChannelUnowned');
        return hit;
      }),
    },
  } as unknown as Guild;
}

describe('guildChannel', () => {
  it('finds a channel of the guild from the cache or by fetching', async () => {
    const guild = fakeGuild('g1', [channel('c1', 'g1')], [channel('c2', 'g1')]);
    expect((await guildChannel(guild, 'c1'))?.id).toBe('c1');
    expect((await guildChannel(guild, 'c2'))?.id).toBe('c2');
  });

  it('never returns another guild’s channel', async () => {
    // Fetch refuses it (another guild's id)…
    expect(await guildChannel(fakeGuild('g1', []), 'foreign')).toBeNull();
    // …and even a stray cache entry from another guild is rejected.
    const stray = fakeGuild('g1', [channel('foreign', 'g2')]);
    expect(await guildChannel(stray, 'foreign')).toBeNull();
  });

  it('returns null for an empty id without asking Discord', async () => {
    const guild = fakeGuild('g1', []);
    expect(await guildChannel(guild, null)).toBeNull();
    expect(await guildChannel(guild, '')).toBeNull();
    expect(guild.channels.fetch).not.toHaveBeenCalled();
  });
});

describe('guildTextChannel', () => {
  it('only returns channels that can hold messages', async () => {
    const guild = fakeGuild('g1', [channel('text', 'g1'), channel('voice', 'g1', false)]);
    expect((await guildTextChannel(guild, 'text'))?.id).toBe('text');
    expect(await guildTextChannel(guild, 'voice')).toBeNull();
  });
});

describe('configuredTextChannel', () => {
  it('resolves through the configured guild, and gives null for a guild the bot isn’t in', async () => {
    const g1 = fakeGuild('g1', [channel('c1', 'g1')]);
    const g2 = fakeGuild('g2', [channel('c2', 'g2')]);
    const client = { guilds: { cache: new Map([['g1', g1], ['g2', g2]]) } } as unknown as Client;
    expect((await configuredTextChannel(client, 'g1', 'c1'))?.id).toBe('c1');
    // g1's settings holding g2's channel id: not found, so nothing is posted.
    expect(await configuredTextChannel(client, 'g1', 'c2')).toBeNull();
    expect(await configuredTextChannel(client, 'gone', 'c1')).toBeNull();
  });
});
