import {
  clearFrogEvents,
  frogClearedKey,
  frogCopiesKey,
  frogEventsAfter,
  frogEventsKey,
  frogOverlayKey,
  frogPlayedKey,
  frogPlayerKey,
  frogSeqKey,
  pollFrogEvents,
  pushFrogEvent,
  readFrogProgress,
  type FrogEventBody,
} from '@refx/shared';
import { Redis } from 'ioredis';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

/** The frog overlay's Redis scripts, on a real Redis (skipped with VITEST_SKIP_INTEGRATION=1). */

const GUILD = `test-frogs-${Date.now()}-${process.pid}`;
const NOW = Date.now();
const box = (id: string): FrogEventBody => ({
  type: 'box',
  id,
  source: 'chat',
  viewer: 'Lily',
  frog: { id: 1, name: 'Puddle', rarity: 'common' },
  isNew: true,
  copies: 1,
  shinies: 0,
  merged: false,
  owned: 1,
  total: 24,
});
const KEYS = [
  frogEventsKey,
  frogSeqKey,
  frogOverlayKey,
  frogPlayerKey,
  frogPlayedKey,
  frogClearedKey,
  frogCopiesKey,
].map((key) => key(GUILD));

describe.runIf(process.env.VITEST_SKIP_INTEGRATION !== '1')('frog overlay events', () => {
  const redis = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379', { lazyConnect: true });
  const poll = (played = 0, instance = 'obs1', obs = true, now = NOW) =>
    pollFrogEvents(redis, GUILD, { played, instance, obs }, now);

  beforeEach(async () => void (await redis.del(...KEYS)));
  afterAll(async () => {
    await redis.del(...KEYS);
    await redis.quit();
  });

  it('numbers boxes in order and hands them to the overlay', async () => {
    const seqs = [await pushFrogEvent(redis, GUILD, box('a'), NOW)];
    seqs.push(
      ...(await Promise.all(['b', 'c'].map((id) => pushFrogEvent(redis, GUILD, box(id), NOW)))),
    );
    expect(seqs[0]).toBeGreaterThan(NOW);
    expect(new Set(seqs).size).toBe(3);
    const { seq, events, cleared } = await poll();
    expect(seq).toBe(Math.max(...seqs));
    expect(cleared).toBeNull();
    expect(frogEventsAfter(events, seqs[0] ?? 0, NOW).map((event) => event.seq)).toEqual(
      seqs.slice(1).sort((a, b) => a - b),
    );
  });

  it('keeps counting up after the counter expired', async () => {
    const before = await pushFrogEvent(redis, GUILD, box('a'), NOW);
    await redis.del(frogSeqKey(GUILD));
    expect((await poll()).seq).toBeNull();
    expect(await pushFrogEvent(redis, GUILD, box('b'), NOW + 1_000)).toBeGreaterThan(before);
  });

  it('says how far the overlay played, never further back or past the end', async () => {
    const first = await pushFrogEvent(redis, GUILD, box('a'), NOW);
    const second = await pushFrogEvent(redis, GUILD, box('b'), NOW);
    expect(await readFrogProgress(redis, GUILD)).toEqual({ open: false, played: 0 });
    await poll(second);
    expect(await readFrogProgress(redis, GUILD)).toEqual({ open: true, played: second });
    await poll(first);
    await poll(second + 500);
    expect((await readFrogProgress(redis, GUILD)).played).toBe(second);
  });

  it('lets only one open copy report, and OBS before a browser tab', async () => {
    const seq = await pushFrogEvent(redis, GUILD, box('a'), NOW);
    await poll(0, 'tab', false);
    await poll(0, 'obs1', true);
    await poll(seq, 'tab', false);
    await poll(seq, 'obs2', true);
    expect((await readFrogProgress(redis, GUILD)).played).toBe(0);
    await poll(seq, 'obs1', true);
    expect((await readFrogProgress(redis, GUILD)).played).toBe(seq);
    expect(await redis.zcard(frogCopiesKey(GUILD))).toBe(3);
    await poll(0, 'obs1', true, NOW + 60_000);
    expect(await redis.zcard(frogCopiesKey(GUILD))).toBe(1);
  });

  it('clears up to the latest box, which releases every name', async () => {
    expect(await clearFrogEvents(redis, GUILD)).toBeNull();
    await pushFrogEvent(redis, GUILD, box('a'), NOW);
    const last = await pushFrogEvent(redis, GUILD, box('b'), NOW);
    expect(await clearFrogEvents(redis, GUILD)).toBe(last);
    expect((await poll()).cleared).toBe(last);
    expect((await readFrogProgress(redis, GUILD)).played).toBe(last);
    expect(await pushFrogEvent(redis, GUILD, box('c'), NOW)).toBe(last + 1);
  });

  it('leaves nothing in Redis for good', async () => {
    await pushFrogEvent(redis, GUILD, box('a'), NOW);
    await clearFrogEvents(redis, GUILD);
    await poll();
    for (const key of KEYS) expect(await redis.ttl(key)).toBeGreaterThan(0);
  });
});
