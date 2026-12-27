import { describe, expect, it, vi } from 'vitest';
import type { FrogChangeRow } from '@refx/shared';
import {
  frogChangeBy,
  frogChangeItem,
  frogHeldText,
  frogRemoveConfirmText,
  readFrogOverlayStatus,
} from './twitch-frogs';

const AT = Date.UTC(2026, 11, 27, 12);
const row = (over: Partial<FrogChangeRow> = {}): FrogChangeRow => ({
  id: 'c1',
  guildId: 'g',
  userId: '101',
  login: 'lily',
  displayName: 'Lily',
  kind: 'open',
  frogId: 18,
  copiesDelta: 1,
  shiniesDelta: 0,
  copiesAfter: 1,
  shiniesAfter: 0,
  ownedAfter: 1,
  cost: 150,
  streamId: null,
  source: 'chat',
  by: null,
  requestKey: null,
  at: new Date(AT),
  ...over,
});

describe('the recent list', () => {
  it('shows a new frog, a Shiny, and a Shiny broken back up', () => {
    expect(frogChangeItem(row(), AT + 5 * 60_000)).toMatchObject({
      frog: { id: 18, name: 'Stargazer', rarity: 'epic' },
      isNew: true,
      madeShiny: false,
      by: null,
      ago: '5m ago',
      at: '2026-12-27 12:00 UTC',
    });
    expect(
      frogChangeItem(row({ copiesDelta: -4, shiniesDelta: 1, copiesAfter: 0, shiniesAfter: 1 })),
    ).toMatchObject({ isNew: false, madeShiny: true });
    // Down to one copy by a remove isn't a new frog.
    expect(frogChangeItem(row({ kind: 'remove', copiesDelta: -1 })).isNew).toBe(false);
    expect(
      frogChangeItem(row({ kind: 'remove', copiesDelta: 4, shiniesDelta: -1, copiesAfter: 4 })),
    ).toMatchObject({ brokeShiny: true });
  });

  it('still names a frog this build doesn’t know', () => {
    expect(frogChangeItem(row({ frogId: 99 })).frog).toEqual({
      id: 99,
      name: 'Frog',
      rarity: 'common',
    });
  });

  it('says who gave or removed one', () => {
    expect(frogChangeBy('twitch:42:froggomod')).toBe('froggomod');
    expect(frogChangeBy('dashboard:123')).toBe('Discord user 123, on the dashboard');
    expect(frogChangeBy(null)).toBeNull();
  });
});

it('says what somebody has, and what removing takes', () => {
  expect(frogHeldText({ copies: 1, shinies: 2 })).toBe('1 copy and 2 Shiny');
  expect(frogHeldText({ copies: 0, shinies: 0 })).toBe('no copies');
  const puddle = { id: 1, name: 'Puddle' };
  expect(frogRemoveConfirmText('Lily', puddle, { copies: 3, shinies: 0 })).toBe(
    'Take one Puddle #1 from Lily? They have 3 copies.',
  );
  expect(frogRemoveConfirmText('Lily', puddle, { copies: 0, shinies: 1 })).toBe(
    'Take one Puddle #1 from Lily? They only have 1 Shiny, so one Shiny goes back to 4 copies.',
  );
});

describe('whether the overlay is open', () => {
  it('counts the copies seen in the last 10 seconds', async () => {
    const redis = {
      mget: vi.fn(async () => ['1', null]),
      zcount: vi.fn(async () => 2),
    };
    await expect(readFrogOverlayStatus(redis, 'g', AT)).resolves.toEqual({ open: true, copies: 2 });
    expect(redis.zcount).toHaveBeenCalledWith('twitchfrogs:copies:g', AT - 10_000, '+inf');
  });

  it('doesn’t hold the page up, or break it, when Redis hangs or fails', async () => {
    const hang = () => new Promise<never>(() => undefined);
    const start = Date.now();
    await expect(readFrogOverlayStatus({ mget: hang, zcount: hang }, 'g')).resolves.toBeNull();
    expect(Date.now() - start).toBeLessThan(2_500);
    const fail = async () => Promise.reject(new Error('down'));
    await expect(readFrogOverlayStatus({ mget: fail, zcount: fail }, 'g')).resolves.toBeNull();
  });
});
