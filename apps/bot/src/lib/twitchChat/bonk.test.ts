import {
  BONK_OVERLAY_FRESH_MS,
  BONK_OVERLAY_TTL_SECONDS,
  twitchChatConfigSchema,
  type TwitchBonkOverlayStatus,
} from '@refx/shared';
import { describe, expect, it } from 'vitest';
import {
  bonkForCheer,
  bonkForFollow,
  bonkForNotification,
  bonkForRaid,
  bonkOverlayProblem,
  bonkRewardFor,
  bonkThrow,
} from './bonk';

const bonk = (extra: Record<string, unknown> = {}) =>
  twitchChatConfigSchema.parse({ points: { enabled: true }, bonk: { enabled: true, ...extra } })
    .bonk;

const NOW = 1_800_000_000_000;
const status = (extra: Partial<TwitchBonkOverlayStatus> = {}): TwitchBonkOverlayStatus => ({
  at: NOW,
  vts: 'connected',
  model: { id: 'm', name: 'Frog' },
  calibrated: false,
  calibration: { step: 'idle', message: null },
  ...extra,
});

describe('bonkOverlayProblem', () => {
  it('is happy with a fresh heartbeat connected to VTube Studio', () => {
    expect(bonkOverlayProblem(status(), NOW)).toBeNull();
    expect(bonkOverlayProblem(status({ at: NOW - BONK_OVERLAY_FRESH_MS }), NOW)).toBeNull();
  });

  it('explains a missing, stale or disconnected overlay', () => {
    expect(bonkOverlayProblem(null, NOW)).toContain('isn’t open on stream');
    // Still in Redis (30 s) but too old for a paid throw: the overlay closed or reloaded.
    expect(bonkOverlayProblem(status({ at: NOW - BONK_OVERLAY_FRESH_MS - 1 }), NOW)).toContain(
      'isn’t open on stream',
    );
    expect(BONK_OVERLAY_FRESH_MS).toBeLessThan(BONK_OVERLAY_TTL_SECONDS * 1000);
    expect(bonkOverlayProblem(status({ at: NOW - 20_000 }), NOW)).toContain('isn’t open on stream');
    expect(bonkOverlayProblem(status({ vts: 'authorizing' }), NOW)).toContain('click Allow');
    expect(bonkOverlayProblem(status({ vts: 'denied' }), NOW)).toContain('hasn’t let');
    expect(bonkOverlayProblem(status({ vts: 'offline' }), NOW)).toContain('can’t reach');
    expect(bonkOverlayProblem(status({ vts: 'connecting' }), NOW)).toContain('can’t reach');
  });

  it('refuses while the overlay is calibrating, which drops every throw', () => {
    const at = (step: TwitchBonkOverlayStatus['calibration']['step']) =>
      bonkOverlayProblem(status({ calibration: { step, message: null } }), NOW);
    for (const step of ['step1', 'step2', 'saving'] as const) {
      expect(at(step)).toBe('the streamer is calibrating the bonk overlay right now.');
    }
    for (const step of ['idle', 'done', 'failed'] as const) {
      expect(at(step)).toBeNull();
    }
  });
});

describe('bonkThrow', () => {
  it('throws one item for single, and clamps a barrage', () => {
    expect(bonkThrow('single', 20, 'command', 'A')).toEqual({
      type: 'bonk',
      kind: 'single',
      count: 1,
      source: 'command',
      by: 'A',
    });
    expect(bonkThrow('barrage', 15, 'barrage', 'A')).toMatchObject({ kind: 'barrage', count: 15 });
    expect(bonkThrow('barrage', 1, 'raid', 'A')).toMatchObject({ kind: 'single', count: 1 });
    expect(bonkThrow('barrage', 5000, 'raid', 'A').count).toBe(100);
    expect(bonkThrow('barrage', 0, 'raid', 'A').count).toBe(1);
    expect(bonkThrow('barrage', Number.NaN, 'raid', 'A').count).toBe(1);
  });
});

describe('Bonk triggers', () => {
  it('turns cheers into gems', () => {
    const config = bonk({ bits: { min: 100, perItem: 100, max: 3 } });
    expect(bonkForCheer(config, 99, 'A')).toBeNull();
    expect(bonkForCheer(config, 1250, 'A')).toEqual({
      type: 'bonk',
      kind: 'barrage',
      count: 3,
      source: 'bits',
      by: 'A',
      gems: [1000, 100, 100],
    });
    expect(bonkForCheer(config, 150, 'A')).toMatchObject({ kind: 'single', count: 1, gems: [100] });
    expect(bonkForCheer(bonk({ bits: { enabled: false } }), 5000, 'A')).toBeNull();
  });

  it('reads sub notifications', () => {
    const config = bonk({ subs: { kind: 'single', count: 9 }, giftSubs: { max: 10 } });
    expect(
      bonkForNotification(config, { notice_type: 'sub', chatter_user_name: 'S' }),
    ).toMatchObject({ kind: 'single', count: 1, source: 'sub', by: 'S' });
    expect(
      bonkForNotification(config, {
        notice_type: 'community_sub_gift',
        chatter_user_name: 'G',
        community_sub_gift: { total: 25 },
      }),
    ).toMatchObject({ kind: 'barrage', count: 10, source: 'giftsub' });
    expect(
      bonkForNotification(config, {
        notice_type: 'sub_gift',
        sub_gift: { community_gift_id: 'x' },
      }),
    ).toBeNull();
    expect(bonkForNotification(config, { notice_type: 'shared_chat_resub' })).toBeNull();
    expect(bonkForNotification(config, { notice_type: 'raid' })).toBeNull();
    expect(
      bonkForNotification(bonk({ subs: { enabled: false } }), { notice_type: 'resub' }),
    ).toBeNull();
    expect(
      bonkForNotification(bonk({ giftSubs: { enabled: false } }), {
        notice_type: 'sub_gift',
        sub_gift: {},
      }),
    ).toBeNull();
  });

  it('uses the follows trigger only when it is on', () => {
    expect(bonkForFollow(bonk(), 'F')).toBeNull();
    expect(
      bonkForFollow(bonk({ follows: { enabled: true, kind: 'barrage', count: 4 } }), 'F'),
    ).toEqual({ type: 'bonk', kind: 'barrage', count: 4, source: 'follow', by: 'F' });
  });

  it('caps raids and keeps the raider for their emotes', () => {
    const config = bonk({ raids: { minViewers: 2, max: 10 } });
    expect(bonkForRaid(config, { id: 'r', name: 'R' }, 1)).toBeNull();
    expect(bonkForRaid(config, { id: 'r', name: 'R' }, 30)).toEqual({
      type: 'bonk',
      kind: 'barrage',
      count: 10,
      source: 'raid',
      by: 'R',
      raiderId: 'r',
    });
    expect(bonkForRaid(config, { id: '', name: 'R' }, 5)).not.toHaveProperty('raiderId');
  });

  it('finds rewards by title, ignoring case, spaces and switched-off ones', () => {
    const config = bonk({
      rewards: [
        { id: 'a', title: 'Bonk', enabled: false },
        { id: 'b', title: 'Big Bonk', kind: 'barrage', count: 7 },
      ],
    });
    expect(bonkRewardFor(config, ' big bonk ')?.id).toBe('b');
    expect(bonkRewardFor(config, 'Bonk')).toBeNull();
    expect(bonkRewardFor(config, undefined)).toBeNull();
    expect(bonkRewardFor(config, '')).toBeNull();
  });
});
