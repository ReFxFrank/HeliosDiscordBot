import { describe, expect, it } from 'vitest';
import {
  REWARD_ALERT_QUEUE_MAX,
  parseRewardAlertsPoll,
  queueRewardAlerts,
  rememberRewardAlert,
  rewardAlertCostLabel,
  rewardAlertInk,
  rewardAlertsReply,
  rewardAlertsSettings,
  sampleRewardAlert,
  settingsForRewardAlert,
} from './reward-alerts';

const ids = (list: { id: string }[]) => list.map((item) => item.id);
const a = (id: string) => ({ id });

describe('the overlay poll', () => {
  it('reads {after}', () => {
    expect(parseRewardAlertsPoll({ after: 12 })).toEqual({ after: 12 });
    expect(parseRewardAlertsPoll({ after: null })).toEqual({ after: null });
    expect(parseRewardAlertsPoll({})).toEqual({ after: null });
    expect(parseRewardAlertsPoll({ after: -1 })).toBeNull();
    expect(parseRewardAlertsPoll({ after: 1.5 })).toBeNull();
    expect(parseRewardAlertsPoll({ after: '3' })).toBeNull();
    expect(parseRewardAlertsPoll(null)).toBeNull();
    expect(parseRewardAlertsPoll([1])).toBeNull();
  });

  it('keeps the settings in range whatever was saved', () => {
    expect(rewardAlertsSettings({ seconds: 99, volume: -4, showInput: false })).toEqual({
      seconds: 20,
      volume: 0,
      showInput: false,
    });
    expect(rewardAlertsSettings(null)).toEqual({ seconds: 6, volume: 60, showInput: true });
  });
});

describe('the overlay reply', () => {
  const NOW = 1_000_000;
  const saved = { seconds: 6, volume: 60, showInput: true };
  const line = (seq: number, source: string, extra: Record<string, unknown> = {}) =>
    JSON.stringify({
      type: 'reward',
      seq,
      at: NOW - 1_000,
      id: `a${seq}`,
      source,
      viewer: 'FrogFan',
      reward: 'Hydrate',
      cost: 250,
      currency: 'Ribbits',
      input: 'stay wet',
      color: '#9147FF',
      icon: null,
      ...extra,
    });
  const lines = [line(1, 'chat'), line(2, 'web'), line(3, 'test')];

  it('gives the alerts after `after` and the newest number', () => {
    const reply = rewardAlertsReply({
      after: 1,
      rawSeq: '3',
      lines,
      on: true,
      settings: saved,
      now: NOW,
    });
    expect(reply.seq).toBe(3);
    expect(reply.alerts.map((alert) => alert.seq)).toEqual([2, 3]);
    expect(reply.settings).toEqual(saved);
  });

  it('gives no alerts when just opened, only the number', () => {
    const reply = rewardAlertsReply({
      after: null,
      rawSeq: '3',
      lines,
      on: true,
      settings: saved,
      now: NOW,
    });
    expect(reply).toMatchObject({ seq: 3, alerts: [] });
  });

  it('lets only tests through while switched off', () => {
    const reply = rewardAlertsReply({
      after: 0,
      rawSeq: 3,
      lines,
      on: false,
      settings: saved,
      now: NOW,
    });
    expect(reply.alerts.map((alert) => alert.source)).toEqual(['test']);
  });

  it('drops the text when "Show what viewers typed" is off, unless a test says otherwise', () => {
    const off = { ...saved, showInput: false };
    const withSettings = [
      line(1, 'chat'),
      line(2, 'test', { settings: { seconds: 9, volume: 10, showInput: true } }),
    ];
    const reply = rewardAlertsReply({
      after: 0,
      rawSeq: 2,
      lines: withSettings,
      on: true,
      settings: off,
      now: NOW,
    });
    expect(reply.alerts.map((alert) => alert.input)).toEqual([null, 'stay wet']);
    expect(settingsForRewardAlert(reply.alerts[1] ?? {}, off)).toEqual({
      seconds: 9,
      volume: 10,
      showInput: true,
    });
    expect(settingsForRewardAlert(reply.alerts[0] ?? {}, off)).toEqual(off);
  });
});

describe('the overlay queue', () => {
  it('adds new alerts in order and skips ones already shown or waiting', () => {
    const seen = new Set(['shown']);
    const queue = queueRewardAlerts(
      [a('waiting')],
      [a('shown'), a('waiting'), a('new'), a('new')],
      seen,
    );
    expect(ids(queue)).toEqual(['waiting', 'new']);
  });

  it('drops the oldest waiting ones past the limit', () => {
    const flood = Array.from({ length: REWARD_ALERT_QUEUE_MAX + 5 }, (_, i) => a(`r${i}`));
    const queue = queueRewardAlerts([], flood, new Set());
    expect(queue).toHaveLength(REWARD_ALERT_QUEUE_MAX);
    expect(queue[0]?.id).toBe('r5');
  });

  it('remembers the newest shown ids only', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 5; i += 1) rememberRewardAlert(seen, `r${i}`, 3);
    expect([...seen]).toEqual(['r2', 'r3', 'r4']);
  });
});

describe('the card', () => {
  it('says what it cost, or Free', () => {
    expect(rewardAlertCostLabel(250, 'Ribbits')).toBe('250 Ribbits');
    expect(rewardAlertCostLabel(1500, 'Ribbits')).toBe('1,500 Ribbits');
    expect(rewardAlertCostLabel(0, 'Ribbits')).toBe('Free');
  });

  it('picks dark ink on light colours and white on dark ones', () => {
    expect(rewardAlertInk('#9147FF')).toBe('#FFFFFF');
    expect(rewardAlertInk('#FFD000')).toBe('#0E0E10');
    expect(rewardAlertInk('nonsense')).toBe('#FFFFFF');
  });

  it('previews a reward as edited, with sample text only when it takes some', () => {
    const reward = {
      title: ' Pick my survivor ',
      color: '#ff6905',
      icon: '',
      input: 'required' as const,
      inputHint: 'survivor’s name',
      cost: 1500,
    };
    expect(sampleRewardAlert(reward, 'Ribbits')).toMatchObject({
      viewer: 'FrogFan',
      reward: 'Pick my survivor',
      cost: 1500,
      color: '#FF6905',
      icon: null,
      input: 'This is where their survivor’s name goes',
    });
    expect(
      sampleRewardAlert({ ...reward, sound: 'none', soundVolume: 30 }, 'Ribbits'),
    ).toMatchObject({ sound: 'none', soundVolume: 30 });
    expect(sampleRewardAlert({ ...reward, input: 'none' }, 'Ribbits').input).toBeNull();
    expect(sampleRewardAlert(reward, 'Ribbits', { showInput: false }).input).toBeNull();
  });
});
