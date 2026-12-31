import { describe, expect, it, vi } from 'vitest';
import { twitchChatConfigSchema } from './config';
import {
  REWARD_ALERT_DEFAULT_COLOR,
  REWARD_ALERT_MAX_AGE_MS,
  buildRewardAlert,
  pushRewardAlert,
  readRewardAlert,
  rewardAlertColor,
  rewardAlertOverlaySettings,
  rewardAlertText,
  rewardAlertsAfter,
  rewardAlertsKey,
  rewardAlertsSeqKey,
  rewardIconPath,
  type RewardAlertInput,
} from './twitchRewardAlerts';

const ICON = '/media/abcdefghijklmnopqrst.png';

const SOUND = '/media/abcdefghij0123456789.mp3';

const input = (over: Partial<RewardAlertInput> = {}): RewardAlertInput => ({
  id: 'r1',
  source: 'chat',
  viewer: 'FrogFan',
  reward: { title: 'Hydrate🫗', color: '#3fae6a', icon: ICON, input: 'optional' },
  cost: 250,
  currency: 'Ribbits',
  input: 'stay wet',
  showInput: true,
  ...over,
});

describe('buildRewardAlert', () => {
  it('fills in the card', () => {
    expect(buildRewardAlert(input())).toEqual({
      type: 'reward',
      id: 'r1',
      source: 'chat',
      viewer: 'FrogFan',
      reward: 'Hydrate🫗',
      cost: 250,
      currency: 'Ribbits',
      input: 'stay wet',
      color: '#3FAE6A',
      icon: ICON,
      sound: '',
      soundVolume: 100,
    });
  });

  it('cuts long text with an ellipsis, counting emoji as one character', () => {
    const alert = buildRewardAlert(
      input({
        viewer: 'x'.repeat(40),
        reward: { title: '🐸'.repeat(60) },
        input: `${'word '.repeat(80)}end`,
      }),
    );
    expect(alert.viewer).toHaveLength(25);
    expect(alert.viewer.endsWith('…')).toBe(true);
    expect(Array.from(alert.reward)).toHaveLength(45);
    expect(Array.from(alert.input ?? '').length).toBeLessThanOrEqual(200);
    expect(alert.input?.endsWith('…')).toBe(true);
  });

  it('makes text one plain line: no control or zero-width characters', () => {
    expect(rewardAlertText('a​‮b\n\n  c\u0007', 50)).toBe('a b c');
  });

  it('drops the text when it was blocked, the setting is off or the reward takes none', () => {
    expect(buildRewardAlert(input({ inputBlocked: true })).input).toBeNull();
    expect(buildRewardAlert(input({ showInput: false })).input).toBeNull();
    expect(buildRewardAlert(input({ reward: { title: 'Nap', input: 'none' } })).input).toBeNull();
    expect(buildRewardAlert(input({ input: '   ' })).input).toBeNull();
  });

  it('keeps a free redeem at 0 and never goes negative', () => {
    expect(buildRewardAlert(input({ cost: 0 })).cost).toBe(0);
    expect(buildRewardAlert(input({ cost: -5 })).cost).toBe(0);
    expect(buildRewardAlert(input({ cost: Number.NaN })).cost).toBe(0);
    expect(buildRewardAlert(input({ cost: 12.7 })).cost).toBe(12);
  });

  it('falls back to Twitch purple and the default icon for anything it can’t trust', () => {
    const alert = buildRewardAlert(
      input({
        reward: { title: 'x', color: 'red; background:url(x)', icon: 'https://evil.example/a.png' },
      }),
    );
    expect(alert.color).toBe(REWARD_ALERT_DEFAULT_COLOR);
    expect(alert.icon).toBeNull();
  });

  it('fills in names that are missing', () => {
    const alert = buildRewardAlert(input({ viewer: ' ', reward: { title: '' }, currency: '' }));
    expect(alert).toMatchObject({ viewer: 'Someone', reward: 'a reward', currency: 'points' });
  });
});

describe('a reward’s sound', () => {
  it('carries an upload, no sound or the chime, and survives the trip through Redis', () => {
    const built = (sound?: string, soundVolume?: number) =>
      buildRewardAlert(input({ reward: { title: 'Hydrate', sound, soundVolume } }));
    expect(built(SOUND, 40)).toMatchObject({ sound: SOUND, soundVolume: 40 });
    expect(built(`https://thesleepyfroggo.com${SOUND}`).sound).toBe(SOUND);
    expect(built('none').sound).toBe('none');
    expect(built().sound).toBe('');
    expect(built('https://example.com/boo.mp3').sound).toBe('');
    expect(built(SOUND, Number.NaN).soundVolume).toBe(100);
    for (const sound of [SOUND, 'none', '']) {
      const back = readRewardAlert(
        JSON.parse(JSON.stringify({ ...built(sound, 40), seq: 1, at: 1 })),
      );
      expect(back).toMatchObject({ sound, soundVolume: 40 });
    }
  });
});

describe('rewardIconPath and rewardAlertColor', () => {
  it('only takes images uploaded to this dashboard', () => {
    expect(rewardIconPath(ICON)).toBe(ICON);
    expect(rewardIconPath(`https://thesleepyfroggo.com${ICON}`)).toBe(ICON);
    expect(rewardIconPath('builtin:frog')).toBeNull();
    expect(rewardIconPath('/media/abc.png')).toBeNull();
    expect(rewardIconPath('/media/abcdefghijklmnopqrst.svg')).toBeNull();
    expect(rewardIconPath('javascript:alert(1)')).toBeNull();
    expect(rewardIconPath('')).toBeNull();
  });

  it('takes #RRGGBB only', () => {
    expect(rewardAlertColor('#9147ff')).toBe('#9147FF');
    expect(rewardAlertColor('#fff')).toBe(REWARD_ALERT_DEFAULT_COLOR);
    expect(rewardAlertColor(42)).toBe(REWARD_ALERT_DEFAULT_COLOR);
  });
});

describe('the alert list', () => {
  const line = (over: Record<string, unknown>) =>
    JSON.stringify({ ...buildRewardAlert(input()), seq: 1, at: 1_000_000, ...over });

  it('pushes with the alerts’ own keys', async () => {
    const redis = { eval: vi.fn(async () => 7) };
    const seq = await pushRewardAlert(redis, 'g1', buildRewardAlert(input()), 1234);
    expect(seq).toBe(7);
    const [, keys, events, seqKey, body] = redis.eval.mock.calls[0] as unknown as [
      string,
      number,
      string,
      string,
      string,
    ];
    expect([keys, events, seqKey]).toEqual([2, rewardAlertsKey('g1'), rewardAlertsSeqKey('g1')]);
    expect(JSON.parse(body)).toMatchObject({ at: 1234, type: 'reward', id: 'r1' });
  });

  it('reads the fresh alerts after a number, oldest first, skipping junk', () => {
    const now = 1_000_000;
    const alerts = rewardAlertsAfter(
      [
        line({ seq: 3, id: 'c' }),
        'not json',
        JSON.stringify({ type: 'bonk', seq: 4, at: now }),
        line({ seq: 2, id: 'b' }),
        line({ seq: 1, id: 'a' }),
        line({ seq: 5, id: 'old', at: now - REWARD_ALERT_MAX_AGE_MS - 1 }),
      ],
      1,
      now,
    );
    expect(alerts.map((alert) => alert.id)).toEqual(['b', 'c']);
  });

  it('checks what it reads back again', () => {
    const alert = readRewardAlert({
      type: 'reward',
      seq: 1,
      at: 1,
      id: 'x',
      source: 'nope',
      viewer: 'v'.repeat(99),
      reward: 'r',
      cost: 5,
      currency: 'Ribbits',
      input: 'hi',
      color: 'url(x)',
      icon: '/etc/passwd',
      sound: 'https://example.com/boo.mp3',
      soundVolume: 900,
    });
    expect(alert).toMatchObject({ source: 'chat', color: REWARD_ALERT_DEFAULT_COLOR, icon: null });
    expect(alert).toMatchObject({ sound: '', soundVolume: 100 });
    expect(alert?.viewer).toHaveLength(25);
    expect(readRewardAlert({ type: 'reward', seq: 1, at: 1 })).toBeNull();
    expect(readRewardAlert(null)).toBeNull();
  });

  it('keeps a test’s own settings, in range, and drops them on real redeems', () => {
    const raw = {
      type: 'reward',
      seq: 1,
      at: 1,
      id: 'x',
      viewer: 'v',
      reward: 'r',
      cost: 5,
      currency: 'Ribbits',
      input: null,
      color: '#9147FF',
      icon: null,
      settings: { seconds: 99, volume: 30.4, showInput: false },
    };
    expect(readRewardAlert({ ...raw, source: 'test' })?.settings).toEqual({
      seconds: 20,
      volume: 30,
      showInput: false,
    });
    expect(readRewardAlert({ ...raw, source: 'chat' })?.settings).toBeUndefined();
    expect(readRewardAlert({ ...raw, source: 'test', settings: 'x' })?.settings).toBeUndefined();
    expect(rewardAlertOverlaySettings({ seconds: '9' })).toEqual({
      seconds: 6,
      volume: 60,
      showInput: true,
    });
  });
});

describe('the config', () => {
  it('fills in the alert settings and each reward’s look for older saved settings', () => {
    const config = twitchChatConfigSchema.parse({
      points: { enabled: true },
      rewards: { rewards: [{ id: 'hydrate', title: 'Hydrate', command: 'hydrate' }] },
    });
    expect(config.rewards.overlay).toEqual({
      enabled: true,
      seconds: 6,
      volume: 60,
      showInput: true,
    });
    expect(config.rewards.rewards[0]).toMatchObject({
      color: '#9147FF',
      icon: '',
      sound: '',
      soundVolume: 100,
    });
    expect(twitchChatConfigSchema.parse({}).rewards.overlay.seconds).toBe(6);
  });

  it('keeps the settings in range', () => {
    const parse = (overlay: Record<string, unknown>) =>
      twitchChatConfigSchema.safeParse({ rewards: { overlay } }).success;
    expect(parse({ seconds: 3, volume: 0 })).toBe(true);
    expect(parse({ seconds: 20, volume: 100 })).toBe(true);
    expect(parse({ seconds: 2 })).toBe(false);
    expect(parse({ seconds: 21 })).toBe(false);
    expect(parse({ seconds: 5.5 })).toBe(false);
    expect(parse({ volume: 101 })).toBe(false);
  });

  it('takes a hex colour and an uploaded icon only', () => {
    const parse = (look: Record<string, unknown>) =>
      twitchChatConfigSchema.safeParse({
        points: { enabled: true },
        rewards: { rewards: [{ id: 'hydrate', title: 'Hydrate', command: 'hydrate', ...look }] },
      }).success;
    expect(parse({ color: '#00C8AF', icon: ICON })).toBe(true);
    expect(parse({ icon: `https://thesleepyfroggo.com${ICON}` })).toBe(true);
    expect(parse({ color: 'purple' })).toBe(false);
    expect(parse({ icon: 'https://example.com/frog.png' })).toBe(false);
    expect(parse({ icon: 'builtin:frog' })).toBe(false);
  });

  it('takes the chime, no sound or an uploaded sound only', () => {
    const parse = (look: Record<string, unknown>) =>
      twitchChatConfigSchema.safeParse({
        points: { enabled: true },
        rewards: { rewards: [{ id: 'hydrate', title: 'Hydrate', command: 'hydrate', ...look }] },
      }).success;
    for (const sound of ['', 'none', SOUND]) expect(parse({ sound })).toBe(true);
    for (const sound of ['ribbit', ICON, 'https://example.com/frog.mp3']) {
      expect(parse({ sound })).toBe(false);
    }
    expect(parse({ soundVolume: 0 })).toBe(true);
    expect(parse({ soundVolume: 101 })).toBe(false);
  });
});
