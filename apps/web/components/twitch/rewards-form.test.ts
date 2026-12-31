import { TWITCH_REWARDS_MAX, twitchChatConfigSchema } from '@refx/shared';
import { describe, expect, it } from 'vitest';
import {
  blankReward,
  duplicateReward,
  durationLabel,
  durationUnitFor,
  fromDurationUnit,
  moveReward,
  multiplierLabel,
  parseAliases,
  prepareRewards,
  rewardIssues,
  rewardPreview,
  rewardPricePreview,
  rewardSummary,
  rewardsProblem,
  toDurationUnit,
  viewerSiteStatus,
  webRewardCount,
  type Reward,
} from './rewards-form';

const PRICING = { vipDiscount: 0, modsFree: true };
const OVERLAY = { enabled: true, seconds: 6, volume: 60, showInput: true };

const reward = (over: Partial<Reward> = {}): Reward => ({
  ...blankReward('reward-1'),
  title: 'Hydrate🫗',
  command: 'hydrate',
  cost: 250,
  ...over,
});

describe('rewards form', () => {
  it('starts a new reward with the schema’s defaults', () => {
    const parsed = twitchChatConfigSchema.parse({
      points: { enabled: true },
      rewards: { rewards: [{ id: 'reward-1', title: 'X', command: 'x' }] },
    }).rewards.rewards[0];
    expect({ ...blankReward('reward-1'), title: 'X', command: 'x' }).toEqual(parsed);
  });

  it('copies a reward with a free command and no aliases', () => {
    const first = reward({ aliases: ['water'] });
    const copy = duplicateReward(first, [first, reward({ id: 'b', command: 'hydrate2' })], 'reward-2');
    expect(copy).toMatchObject({
      id: 'reward-2',
      title: 'Hydrate🫗 (copy)',
      command: 'hydrate3',
      aliases: [],
      cost: 250,
    });
    const long = reward({ title: 'x'.repeat(45) });
    expect(Array.from(duplicateReward(long, [long], 'c').title).length).toBeLessThanOrEqual(45);
  });

  it('moves rewards up and down, and not past the ends', () => {
    expect(moveReward(['a', 'b', 'c'], 0, 1)).toEqual(['b', 'a', 'c']);
    expect(moveReward(['a', 'b', 'c'], 2, -1)).toEqual(['a', 'c', 'b']);
    expect(moveReward(['a', 'b', 'c'], 0, -1)).toEqual(['a', 'b', 'c']);
    expect(moveReward(['a', 'b', 'c'], 2, 1)).toEqual(['a', 'b', 'c']);
  });

  it('sums a reward up in one line', () => {
    expect(
      rewardSummary(
        reward({ input: 'required', cooldown: 1200, perStream: 5, perUserPerStream: 1 }),
        'Ribbits',
      ),
    ).toBe('!hydrate · 250 Ribbits · needs text · 20m cooldown · 5 per stream · 1 per viewer');
    expect(rewardSummary(reward({ cost: 0, whenLive: false, whenOffline: true }))).toBe(
      '!hydrate · free · offline only',
    );
    expect(rewardSummary(reward({ allowWeb: true }))).toBe('!hydrate · 250 points · on the website');
    expect([0, 45, 300, 330, 3600, 5400, 86_400].map(durationLabel)).toEqual([
      'none',
      '45s',
      '5m',
      '5m 30s',
      '1h',
      '1h 30m',
      '1d',
    ]);
  });

  it('lets cooldowns be typed in minutes or hours, saved as seconds', () => {
    // Her rewards' cooldowns: 5, 10 and 20 minutes.
    expect([300, 600, 1200].map(durationUnitFor)).toEqual(['m', 'm', 'm']);
    expect([0, 45, 90, 7200].map(durationUnitFor)).toEqual(['m', 's', 's', 'h']);
    expect(toDurationUnit(1200, 'm')).toBe(20);
    expect(toDurationUnit(90, 'm')).toBe(1.5);
    expect(fromDurationUnit(20, 'm')).toBe(1200);
    expect(fromDurationUnit(2, 'h')).toBe(7200);
    expect(fromDurationUnit(1.5, 'm')).toBe(90);
    expect(fromDurationUnit(45, 's')).toBe(45);
    expect(Number.isNaN(fromDurationUnit(Number.NaN, 'm'))).toBe(true);
    expect(Number.isNaN(toDurationUnit(Number.NaN, 'm'))).toBe(true);
  });

  it('previews the announcement with a made-up viewer', () => {
    expect(rewardPreview(reward(), 'Ribbits')).toBe('Viewer redeemed Hydrate🫗!');
    expect(
      rewardPreview(
        reward({ input: 'required', inputHint: 'survivor’s name', message: '$(user): $(input) ($(cost) $(currency))' }),
        'Ribbits',
      ),
    ).toBe('Viewer: <survivor’s name> (250 Ribbits)');
  });

  it('reads aliases and tidies before saving', () => {
    expect(parseAliases(' water, !Sip  drink ')).toEqual(['water', 'sip', 'drink']);
    const prepared = prepareRewards({
      enabled: true,
      viewerSite: false,
      overlay: OVERLAY,
      pricing: PRICING,
      rewards: [
        reward({
          title: ' Hydrate ',
          command: '!Hydrate',
          aliases: ['WATER', 'water', 'hydrate', ''],
          color: ' #3fae6a ',
          icon: ' /media/abcdefghijklmnopqrst.png ',
        }),
      ],
    });
    expect(prepared.rewards[0]).toMatchObject({
      title: 'Hydrate',
      command: 'hydrate',
      aliases: ['water'],
      color: '#3FAE6A',
      icon: '/media/abcdefghijklmnopqrst.png',
    });
  });

  it('puts back a cleared sound volume only when “No sound” hides the box', () => {
    const volume = (over: Partial<Reward>) =>
      prepareRewards({
        enabled: true,
        viewerSite: false,
        overlay: OVERLAY,
        pricing: PRICING,
        rewards: [reward({ soundVolume: Number.NaN, ...over })],
      }).rewards[0]?.soundVolume;
    expect(volume({ sound: 'none' })).toBe(100);
    expect(volume({ sound: 'none', soundVolume: 30 })).toBe(30);
    expect(volume({ sound: '' })).toBeNaN();
  });

  it('gives new rewards Twitch purple and the default icon', () => {
    expect(blankReward('r')).toMatchObject({ color: '#9147FF', icon: '' });
  });

  it('catches empty on-screen alert boxes', () => {
    const check = (overlay: Partial<typeof OVERLAY>) =>
      rewardsProblem({ enabled: true, viewerSite: false, overlay: { ...OVERLAY, ...overlay }, pricing: PRICING, rewards: [] });
    expect(check({})).toBeNull();
    expect(check({ seconds: Number.NaN })).toBe('On-screen alerts: use 3 to 20 seconds.');
    expect(check({ seconds: 30 })).toBe('On-screen alerts: use 3 to 20 seconds.');
    expect(check({ volume: 101 })).toBe('On-screen alerts: use a sound volume from 0 to 100 percent.');
  });

  it('catches empty boxes before the schema does', () => {
    const check = (over: Partial<Reward>) => rewardsProblem({ enabled: true, viewerSite: false, overlay: OVERLAY, pricing: PRICING, rewards: [reward(over)] });
    expect(check({})).toBeNull();
    expect(check({ title: ' ' })).toBe('Give every reward a name.');
    expect(check({ command: '' })).toBe('Hydrate🫗: give it a chat command.');
    expect(check({ cost: Number.NaN })).toBe('Hydrate🫗: the cost has to be a whole number.');
    expect(check({ soundVolume: Number.NaN })).toBe('Hydrate🫗: use a sound volume from 0 to 100 percent.');
    expect(check({ cooldown: Number.NaN })).toBe('Hydrate🫗: cooldown: use 0 to 604,800 seconds.');
    expect(check({ perStream: -1 })).toBe('Hydrate🫗: per stream: use 0 to 10,000.');
    expect(
      rewardsProblem({
        enabled: true,
        viewerSite: false,
        overlay: OVERLAY,
        pricing: PRICING,
        rewards: Array.from({ length: TWITCH_REWARDS_MAX + 1 }, (_, i) => reward({ id: `r${i}` })),
      }),
    ).toBe(`${TWITCH_REWARDS_MAX} rewards at most.`);
    const vip = (vipDiscount: number) =>
      rewardsProblem({ enabled: true, viewerSite: false, overlay: OVERLAY, pricing: { vipDiscount, modsFree: true }, rewards: [reward()] });
    expect(vip(90)).toBeNull();
    for (const bad of [Number.NaN, 91, -5, 12.5]) {
      expect(vip(bad)).toBe('VIP discount: use a whole number from 0 to 90 percent.');
    }
  });

  it('previews what VIPs and mods pay', () => {
    const preview = (over: Partial<Reward>, vipDiscount: number, modsFree: boolean) =>
      rewardPricePreview(reward(over), { vipDiscount, modsFree }, 'Ribbits');
    expect(preview({}, 20, true)).toBe('VIPs pay 200 Ribbits · Mods free');
    expect(preview({ cost: 1500 }, 0, false)).toBe('No role discount · everyone pays 1,500 Ribbits');
    expect(preview({}, 20, false)).toBe('VIPs pay 200 Ribbits · Mods pay 250 Ribbits');
    expect(preview({}, 0, true)).toBe('VIPs pay 250 Ribbits · Mods free');
    expect(preview({ discounts: false }, 20, true)).toBe('Everyone pays 250 Ribbits');
    expect(preview({ cost: 0 }, 20, true)).toBe('Free for everyone');
    expect(preview({ cost: Number.NaN }, 20, true)).toBe('Free for everyone');
  });

  it('labels the sub multiplier', () => {
    expect([1, 1.5, 2, 1.25, Number.NaN].map(multiplierLabel)).toEqual([
      '1x',
      '1.5x',
      '2x',
      '1.25x',
      '1x',
    ]);
  });

  it('shows each reward’s problems against the rest of the settings', () => {
    const config = twitchChatConfigSchema.parse({
      commands: [{ id: 'c1', name: 'hydrate', response: 'drink' }],
    });
    const issues = rewardIssues(config, {
      enabled: true,
      viewerSite: false,
      overlay: OVERLAY,
      pricing: PRICING,
      rewards: [reward(), reward({ id: 'ok', command: 'free', cost: 0 })],
    });
    expect([...issues.keys()]).toEqual([0]);
    expect(issues.get(0)).toEqual([
      '!hydrate is a custom command. Switch that command off or pick another name.',
      'Turn on Points to charge for !hydrate, or set the cost to 0.',
    ]);
  });
});

describe('the viewer site card', () => {
  const base = twitchChatConfigSchema.parse({ channel: 'thesleepyfroggo', points: { enabled: true } });
  const section = (over: Partial<Reward> = {}, extra: Record<string, unknown> = {}) =>
    ({ ...base.rewards, viewerSite: true, rewards: [reward(over)], ...extra }) as typeof base.rewards;

  it('is open with a channel, Points on and one reward allowed on the website', () => {
    expect(viewerSiteStatus(base, section({ allowWeb: true }))).toEqual({ open: true, problem: null });
  });

  it('says what keeps it closed, first thing first', () => {
    expect(viewerSiteStatus(base, section({ allowWeb: true }, { viewerSite: false }))).toEqual({
      open: false,
      problem: null,
    });
    expect(viewerSiteStatus({ ...base, channel: null }, section({ allowWeb: true })).problem).toMatch(
      /Twitch channel/,
    );
    expect(
      viewerSiteStatus({ ...base, points: { ...base.points, enabled: false } }, section({ allowWeb: true }))
        .problem,
    ).toMatch(/points are off/);
    expect(viewerSiteStatus(base, section({ allowWeb: true }, { enabled: false })).problem).toMatch(
      /switched off/,
    );
    expect(viewerSiteStatus(base, section()).problem).toMatch(/Allow on the website/);
    // A switched-off reward doesn't count, even when allowed on the web.
    expect(viewerSiteStatus(base, section({ allowWeb: true, enabled: false })).open).toBe(false);
  });

  it('counts the switched-on rewards that are on the website', () => {
    const rewards = [
      reward({ id: 'a', allowWeb: true }),
      reward({ id: 'b' }),
      reward({ id: 'c', allowWeb: true, enabled: false }),
    ];
    expect(webRewardCount({ ...base.rewards, viewerSite: false, overlay: OVERLAY, rewards })).toEqual({ shown: 1, total: 2 });
  });
});
