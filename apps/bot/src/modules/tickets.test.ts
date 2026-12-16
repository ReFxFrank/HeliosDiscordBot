import { PermissionFlagsBits, PermissionsBitField } from 'discord.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// A tiny in-memory Redis for the open lock.
const fake = vi.hoisted(() => ({
  store: new Map<string, string>(),
  down: false,
  /** Redis offline with the offline queue on: SET waits until it reconnects. */
  hang: null as null | { release: () => void },
}));
vi.mock('../services/redis', () => ({
  redis: {
    set: vi.fn(async (key: string, value: string, _ex: string, _ttl: number, nx: string) => {
      if (fake.down) throw new Error('redis down');
      if (fake.hang) {
        const hang = fake.hang;
        await new Promise<void>((resolve) => (hang.release = resolve));
      }
      if (nx === 'NX' && fake.store.has(key)) return null;
      fake.store.set(key, value);
      return 'OK';
    }),
    eval: vi.fn(async (_script: string, _n: number, key: string, token: string) => {
      if (fake.store.get(key) === token) fake.store.delete(key);
      return 1;
    }),
    publish: vi.fn(),
  },
}));

import {
  OPEN_LOCK_REDIS_TIMEOUT_MS,
  pickSupportRoleIds,
  scheduleOpenAutoClose,
  withTicketOpenLock,
  type SupportRoleCandidate,
} from './tickets';

function role(
  id: string,
  name: string,
  position: number,
  perms: bigint[] = [],
  managed = false,
): SupportRoleCandidate {
  return { id, name, position, managed, permissions: new PermissionsBitField(perms) };
}

describe('pickSupportRoleIds', () => {
  const { ManageMessages, ModerateMembers, Administrator, KickMembers } = PermissionFlagsBits;

  it('ignores self-assignable roles that merely contain "mod" or "admin"', () => {
    const roles = [
      role('everyone', '@everyone', 0, [ManageMessages]),
      role('mw', 'Modern Warfare', 10),
      role('mp', 'Modpack Fans', 9),
      role('aav', 'Admin Abuse Victim', 8),
      role('mods', 'Moderators', 5, [ModerateMembers]),
    ];
    expect(pickSupportRoleIds(roles, 'everyone')).toEqual(['mods']);
  });

  it('doesn’t trust a staff name without moderation permissions', () => {
    expect(pickSupportRoleIds([role('s', 'Staff', 3)], 'everyone')).toEqual([]);
  });

  it('puts staff-named roles first, then the highest roles, up to 5', () => {
    const roles = [
      role('owner', 'Owner', 50, [Administrator]),
      role('helper', 'Helpers', 4, [ManageMessages]),
      role('admin', 'Admin', 40, [Administrator]),
      role('bouncer', 'Bouncer', 30, [KickMembers]),
      role('a', 'A', 20, [ManageMessages]),
      role('b', 'B', 10, [ManageMessages]),
      role('bot', 'Some Bot', 60, [Administrator], true),
    ];
    expect(pickSupportRoleIds(roles, 'everyone')).toEqual([
      'admin',
      'helper',
      'owner',
      'bouncer',
      'a',
    ]);
  });
});

describe('withTicketOpenLock', () => {
  beforeEach(() => {
    fake.store.clear();
    fake.down = false;
    fake.hang = null;
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('lets only one of a burst of clicks open a ticket', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const opened: number[] = [];
    const attempts = [1, 2, 3, 4, 5].map((n) =>
      withTicketOpenLock('g1', 'u1', 'busy', async () => {
        opened.push(n);
        await gate;
        return 'opened';
      }),
    );
    release();
    const results = await Promise.all(attempts);
    expect(opened).toEqual([1]);
    expect(results.filter((r) => r === 'opened')).toHaveLength(1);
    expect(results.filter((r) => r === 'busy')).toHaveLength(4);
  });

  it('frees the lock afterwards, even when opening fails', async () => {
    await expect(
      withTicketOpenLock('g1', 'u1', 'busy', async () => {
        throw new Error('channel create failed');
      }),
    ).rejects.toThrow('channel create failed');
    expect(fake.store.size).toBe(0);
    await expect(withTicketOpenLock('g1', 'u1', 'busy', async () => 'opened')).resolves.toBe(
      'opened',
    );
  });

  it('respects a lock held by another process', async () => {
    fake.store.set('ticket:opening:g1:u1', 'someone-else');
    await expect(withTicketOpenLock('g1', 'u1', 'busy', async () => 'opened')).resolves.toBe(
      'busy',
    );
    // ...and doesn't delete a lock it doesn't own.
    expect(fake.store.get('ticket:opening:g1:u1')).toBe('someone-else');
  });

  it('keeps different members independent', async () => {
    const [a, b] = await Promise.all([
      withTicketOpenLock('g1', 'u1', 'busy', async () => 'opened'),
      withTicketOpenLock('g1', 'u2', 'busy', async () => 'opened'),
    ]);
    expect([a, b]).toEqual(['opened', 'opened']);
  });

  it('still works (in-process) when Redis is down', async () => {
    fake.down = true;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const first = withTicketOpenLock('g1', 'u1', 'busy', async () => {
      await gate;
      return 'opened';
    });
    const second = await withTicketOpenLock('g1', 'u1', 'busy', async () => 'opened');
    release();
    expect(await first).toBe('opened');
    expect(second).toBe('busy');
  });

  it('opens anyway when Redis never answers, and drops the late lock afterwards', async () => {
    vi.useFakeTimers();
    fake.hang = { release: () => undefined };
    const opening = withTicketOpenLock('g1', 'u1', 'busy', async () => 'opened');
    // A second click meanwhile is still refused by the in-process lock.
    await expect(withTicketOpenLock('g1', 'u1', 'busy', async () => 'opened')).resolves.toBe(
      'busy',
    );
    await vi.advanceTimersByTimeAsync(OPEN_LOCK_REDIS_TIMEOUT_MS);
    await expect(opening).resolves.toBe('opened');

    // Redis comes back and the queued SET lands: it must not block the next open.
    fake.hang.release();
    await vi.runAllTimersAsync();
    expect(fake.store.size).toBe(0);
  });
});

describe('scheduleOpenAutoClose', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('arms the auto-close job for the new ticket', async () => {
    const schedule = vi.fn(async () => undefined);
    const logger = { warn: vi.fn() };
    await scheduleOpenAutoClose({ jobs: { schedule }, logger } as never, 't1', 3_600_000);
    expect(schedule).toHaveBeenCalledWith(
      expect.any(String),
      'ticketAutoClose',
      { ticketId: 't1' },
      expect.objectContaining({ delayMs: 3_600_000 }),
    );
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('doesn’t hang the open when Redis never answers', async () => {
    vi.useFakeTimers();
    const schedule = vi.fn(() => new Promise<void>(() => undefined));
    const logger = { warn: vi.fn() };
    let done = false;
    const arming = scheduleOpenAutoClose({ jobs: { schedule }, logger } as never, 't1', 1000).then(
      () => (done = true),
    );
    await vi.advanceTimersByTimeAsync(OPEN_LOCK_REDIS_TIMEOUT_MS - 1);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await arming;
    expect(done).toBe(true);
    expect(logger.warn).toHaveBeenCalledOnce();
  });

  it('logs a failed schedule instead of failing the open', async () => {
    const schedule = vi.fn(async () => {
      throw new Error('redis down');
    });
    const logger = { warn: vi.fn() };
    await expect(
      scheduleOpenAutoClose({ jobs: { schedule }, logger } as never, 't1', 1000),
    ).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledOnce();
  });
});
