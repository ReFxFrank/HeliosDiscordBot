import { describe, expect, it } from 'vitest';
import {
  minecraftChatFacts,
  minecraftChatReply,
  minecraftStatusFromFeed,
  minecraftStatusFromSnapshot,
  parseMinecraftChatFeed,
} from './minecraft';

const NOW = Date.parse('2026-12-23T01:20:00Z');
const PAGE = 'https://thesleepyfroggo.com/minecraft';

const feed = (over: Record<string, unknown> = {}, server: Record<string, unknown> = {}) =>
  JSON.stringify({
    version: 1,
    generatedAt: '2026-12-23T01:19:30Z',
    server: {
      name: 'Ribbit Retreat',
      address: 'play.thesleepyfroggo.com',
      modpack: 'All the Mods 10',
      modpackVersion: '9.1',
      minecraft: '1.21.1',
      maxPlayers: 20,
      ...server,
    },
    online: [{ name: 'A' }, { name: 'B' }],
    ...over,
  });

const snapshot = (state: string, players = 3, at = NOW - 5_000) =>
  JSON.stringify({
    at,
    server: { state, maxPlayers: 20, players: Array.from({ length: players }, () => ({})) },
  });

describe('minecraftChatReply', () => {
  const facts = minecraftChatFacts(null);

  it('says the pack, address, status and how to join in one chat message', () => {
    const text = minecraftChatReply(facts, { state: 'online', players: 3, maxPlayers: 20 }, PAGE);
    expect(text).toBe(
      '🐸 Ribbit Retreat Minecraft: All the Mods 10 8.8 (Minecraft 1.21.1) · Address: play.thesleepyfroggo.com · Online now, 3 of 20 playing · You need the modpack and our Discord to join, here’s how: https://thesleepyfroggo.com/minecraft',
    );
    expect(text.length).toBeLessThan(500);
  });

  it('words each status, and leaves an unknown one out', () => {
    const say = (status: Parameters<typeof minecraftChatReply>[1]) =>
      minecraftChatReply(facts, status, PAGE);
    expect(say({ state: 'online', players: 0, maxPlayers: 20 })).toContain('nobody’s on yet');
    expect(say({ state: 'online', players: 1, maxPlayers: null })).toContain(
      'Online now, 1 playing',
    );
    expect(say({ state: 'starting' })).toContain('Starting up right now');
    expect(say({ state: 'offline' })).toContain('Offline right now');
    expect(say(null)).not.toMatch(/online|offline|playing/i);
  });

  it('works without a website address', () => {
    expect(minecraftChatReply(facts, null, null)).toMatch(/our Discord to join$/);
  });
});

describe('the stats feed', () => {
  it('gives the current pack version and who is on', () => {
    const parsed = parseMinecraftChatFeed(feed());
    expect(minecraftChatFacts(parsed).modpackVersion).toBe('9.1');
    expect(minecraftStatusFromFeed(parsed, NOW)).toEqual({
      state: 'online',
      players: 2,
      maxPlayers: 20,
    });
  });

  it('says nothing about now once it is old, from the future or undated', () => {
    const at = (generatedAt: string) =>
      minecraftStatusFromFeed(parseMinecraftChatFeed(feed({ generatedAt })), NOW);
    expect(at('2026-12-23T01:16:00Z')).toBeNull();
    expect(at('2026-12-23T01:30:00Z')).toBeNull();
    expect(at('yesterday')).toBeNull();
    expect(minecraftStatusFromFeed(null, NOW)).toBeNull();
  });

  it('uses the known facts for anything unsafe or missing', () => {
    const parsed = parseMinecraftChatFeed(
      feed(
        {},
        { name: '§cHacked', address: 'https://bad.example/x', modpack: '', minecraft: null },
      ),
    );
    expect(minecraftChatFacts(parsed)).toEqual({
      name: 'Ribbit Retreat',
      address: 'play.thesleepyfroggo.com',
      modpack: 'All the Mods 10',
      modpackVersion: '9.1',
      minecraft: '1.21.1',
    });
  });

  it('refuses what is not the feed', () => {
    expect(parseMinecraftChatFeed('<html>')).toBeNull();
    expect(parseMinecraftChatFeed('null')).toBeNull();
    expect(parseMinecraftChatFeed(feed({ version: 2 }))).toBeNull();
  });
});

describe('the game server agent’s report', () => {
  it('says how the server is doing', () => {
    expect(minecraftStatusFromSnapshot(snapshot('running'), NOW)).toEqual({
      state: 'online',
      players: 3,
      maxPlayers: 20,
    });
    expect(minecraftStatusFromSnapshot(snapshot('starting'), NOW)).toEqual({ state: 'starting' });
    expect(minecraftStatusFromSnapshot(snapshot('stopping'), NOW)).toEqual({ state: 'offline' });
    expect(minecraftStatusFromSnapshot(snapshot('stopped'), NOW)).toEqual({ state: 'offline' });
  });

  it('says nothing when it is old, unknown or broken', () => {
    expect(minecraftStatusFromSnapshot(snapshot('running', 3, NOW - 31_000), NOW)).toBeNull();
    expect(minecraftStatusFromSnapshot(snapshot('unknown'), NOW)).toBeNull();
    expect(minecraftStatusFromSnapshot('{', NOW)).toBeNull();
    expect(minecraftStatusFromSnapshot(null, NOW)).toBeNull();
  });
});
