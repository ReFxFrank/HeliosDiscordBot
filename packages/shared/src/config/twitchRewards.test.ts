import { describe, expect, it } from 'vitest';
import {
  TWITCH_DEFAULTS,
  TWITCH_MESSAGE_MAX,
  TWITCH_REWARD_INPUT_MAX,
  TWITCH_SECTIONS,
  cleanRewardInput,
  renderRewardMessage,
  rewardByCommand,
  rewardPerks,
  bonkCommandPrice,
  rewardPrice,
  rewardsListMessage,
  twitchChatConfigProblems,
  twitchChatConfigSchema,
  twitchDefaultAvailable,
  twitchRewardRoles,
} from './twitchChat';

/** The channel point rewards being moved over from Twitch, as rewards here. */
const HER_REWARDS = [
  {
    id: 'hydrate',
    title: 'Hydrate🫗',
    command: 'hydrate',
    description: 'Make me drink water against my will!',
    cost: 250,
    cooldown: 300,
    perStream: 100,
    perUserPerStream: 100,
  },
  {
    id: 'posture',
    title: 'Posture Check🧍‍♀️',
    command: 'posture',
    description: 'I straighten up - thanks!',
    cost: 250,
    cooldown: 600,
    perStream: 100,
    perUserPerStream: 5,
  },
  {
    id: 'item',
    title: 'Choose My Item🧰',
    command: 'item',
    cost: 1000,
    input: 'required',
    inputHint: 'item',
    cooldown: 1200,
    perStream: 5,
    perUserPerStream: 1,
  },
  {
    id: 'survivor',
    title: 'Choose My Survivor!🔦',
    command: 'survivor',
    description: 'Pick who I play next match! Type the survivor’s name 👇',
    cost: 1500,
    input: 'required',
    inputHint: 'survivor’s name',
    cooldown: 1200,
    perStream: 5,
    perUserPerStream: 1,
  },
  {
    id: 'ban',
    title: 'Ban an In Game Action🚫',
    command: 'banaction',
    description:
      'Ban me from doing ONE thing for the next match. Ex. no dropping pallets, no running, no crouching etc ...',
    cost: 3000,
    input: 'required',
    inputHint: 'what to ban',
    cooldown: 1200,
    perStream: 10,
    perUserPerStream: 2,
  },
];

const reward = (title: string, command: string, extra: Record<string, unknown> = {}) => ({
  id: title.toLowerCase().replace(/[^a-z0-9-]/g, '-'),
  title,
  command,
  cost: 0,
  ...extra,
});
const problems = (config: Record<string, unknown>) => twitchChatConfigProblems(config);

describe('Twitch rewards settings', () => {
  it('defaults to on with no rewards, so saved settings without them still load', () => {
    expect(twitchChatConfigSchema.parse({}).rewards).toEqual({
      enabled: true,
      // The viewer site is opt in.
      viewerSite: false,
      pricing: { vipDiscount: 0, modsFree: true },
      overlay: { enabled: true, seconds: 6, volume: 60, showInput: true },
      rewards: [],
    });
    // Rewards saved before role pricing existed get it filled in.
    expect(
      twitchChatConfigSchema.parse({ rewards: { enabled: false, rewards: [] } }).rewards.pricing,
    ).toEqual({ vipDiscount: 0, modsFree: true });
    expect(TWITCH_SECTIONS).toContain('rewards');
    expect(twitchChatConfigProblems({ channel: 'chan', points: { enabled: true } })).toEqual([]);
  });

  it('fills in a reward’s defaults', () => {
    const parsed = twitchChatConfigSchema.parse({
      points: { enabled: true },
      rewards: { rewards: [{ id: 'r1', title: 'Hydrate', command: '!Hydrate' }] },
    });
    expect(parsed.rewards.rewards[0]).toEqual({
      id: 'r1',
      enabled: true,
      title: 'Hydrate',
      command: 'hydrate',
      aliases: [],
      description: '',
      cost: 100,
      discounts: true,
      input: 'none',
      inputHint: '',
      message: '$(user) redeemed $(reward)! $(input)',
      cooldown: 0,
      userCooldown: 0,
      perStream: 0,
      perUserPerStream: 0,
      whenLive: true,
      whenOffline: false,
      skipQueue: false,
      // Opt in per reward for the viewer site.
      allowWeb: false,
      // The on-screen alert's look: Twitch purple and the points icon.
      color: '#9147FF',
      icon: '',
      sound: '',
      soundVolume: 100,
    });
  });

  it('can hold every reward from her Twitch dashboard', () => {
    const config = { points: { enabled: true, name: 'Ribbits' }, rewards: { rewards: HER_REWARDS } };
    expect(problems(config)).toEqual([]);
    const parsed = twitchChatConfigSchema.parse(config).rewards.rewards;
    expect(parsed.map((r) => r.title)).toEqual([
      'Hydrate🫗',
      'Posture Check🧍‍♀️',
      'Choose My Item🧰',
      'Choose My Survivor!🔦',
      'Ban an In Game Action🚫',
    ]);
    // None skip the queue: the streamer reviews them.
    expect(parsed.every((r) => !r.skipQueue && r.whenLive && !r.whenOffline)).toBe(true);
  });

  it('keeps names, descriptions, aliases and numbers within their limits', () => {
    const bad = (extra: Record<string, unknown>) =>
      twitchChatConfigSchema.safeParse({ rewards: { rewards: [reward('r1', 'x', extra)] } })
        .success;
    expect(bad({ title: 'x'.repeat(46) })).toBe(false);
    expect(bad({ title: '  ' })).toBe(false);
    expect(bad({ description: 'x'.repeat(201) })).toBe(false);
    expect(bad({ aliases: ['a', 'b', 'c', 'd', 'e', 'f'] })).toBe(false);
    expect(bad({ cooldown: 604_801 })).toBe(false);
    expect(bad({ userCooldown: -1 })).toBe(false);
    expect(bad({ cost: 1.5 })).toBe(false);
    expect(bad({ input: 'maybe' })).toBe(false);
    expect(bad({ message: '' })).toBe(false);
    expect(bad({ message: 'x'.repeat(301) })).toBe(false);
    expect(bad({ cooldown: 604_800, perStream: 10_000 })).toBe(true);
    expect(
      twitchChatConfigSchema.safeParse({
        rewards: { rewards: Array.from({ length: 51 }, (_, i) => reward(`r${i}`, `r${i}`)) },
      }).success,
    ).toBe(false);
  });

  it('needs Points on to charge, and live, offline or both', () => {
    expect(problems({ rewards: { rewards: [reward('Hydrate', 'hydrate', { cost: 250 })] } })).toEqual(
      ['Reward “Hydrate”: Turn on Points to charge for !hydrate, or set the cost to 0.'],
    );
    expect(problems({ rewards: { rewards: [reward('Free', 'free', { cost: 0 })] } })).toEqual([]);
    expect(
      problems({ rewards: { rewards: [reward('Never', 'never', { whenLive: false })] } }),
    ).toEqual(['Reward “Never”: Let it work while live, offline or both.']);
  });

  describe('command names', () => {
    it('can’t take a default command, the check-in, !bonk, !tts or !rewards', () => {
      expect(problems({ rewards: { rewards: [reward('Up', 'uptime')] } })).toEqual([
        'Reward “Up”: !uptime is a default command (turn that off first).',
      ]);
      expect(
        problems({ checkIn: { enabled: true }, rewards: { rewards: [reward('Frog', 'ribbit')] } }),
      ).toEqual(['Reward “Frog”: !ribbit is the check-in command (Points page). Pick another name.']);
      expect(
        problems({ points: { enabled: true }, bonk: { enabled: true }, rewards: { rewards: [reward('Hit', 'bonk')] } }),
      ).toEqual(['Reward “Hit”: !bonk is a default command (turn that off first).']);
      expect(
        problems({ points: { enabled: true }, tts: { enabled: true }, rewards: { rewards: [reward('Talk', 'x', { aliases: ['tts'] })] } }),
      ).toEqual(['Reward “Talk”: !tts is a default command (turn that off first).']);
      expect(problems({ rewards: { rewards: [reward('List', 'rewards')] } })).toEqual([
        'Reward “List”: !rewards is a default command (turn that off first).',
      ]);
      // With those switched off, the names are free.
      expect(problems({ rewards: { rewards: [reward('Hit', 'bonk'), reward('Frog', 'ribbit')] } })).toEqual(
        [],
      );
      expect(
        problems({
          defaults: { uptime: { enabled: false } },
          rewards: { rewards: [reward('Up', 'uptime')] },
        }),
      ).toEqual([]);
    });

    it('clashes with a switched-on custom command, reported from both sides', () => {
      expect(
        problems({
          commands: [{ id: 'c1', name: 'hydrate', response: 'drink' }],
          rewards: { rewards: [reward('Hydrate', 'hydrate')] },
        }),
      ).toEqual([
        'Command !hydrate: !hydrate is the “Hydrate” reward’s command (Rewards page). Pick another name, or switch that reward off first.',
        'Reward “Hydrate”: !hydrate is a custom command. Switch that command off or pick another name.',
      ]);
      expect(
        problems({
          commands: [{ id: 'c1', name: 'hydrate', response: 'drink', enabled: false }],
          rewards: { rewards: [reward('Hydrate', 'hydrate')] },
        }),
      ).toEqual([]);
    });

    it('clashes with a model action’s command, reported from both sides', () => {
      const shake = {
        id: 'a1',
        label: 'Shake',
        hotkey: { name: 'Anim Shake' },
        command: { enabled: true, name: 'shake' },
      };
      expect(
        problems({
          modelActions: { enabled: true, actions: [shake] },
          rewards: { rewards: [reward('Wobble', 'wobble', { aliases: ['shake'] })] },
        }),
      ).toEqual([
        'Model action “Shake”: !shake is the “Wobble” reward’s command (Rewards page). Pick another name.',
        'Reward “Wobble”: !shake is the “Shake” model action’s command (Model page). Pick another name.',
      ]);
    });

    it('can’t be used twice, in one reward or across two', () => {
      expect(
        problems({
          rewards: { rewards: [reward('A', 'drink'), reward('B', 'water', { aliases: ['drink'] })] },
        }),
      ).toEqual(['Reward “B”: !drink is used by two rewards.']);
      expect(
        problems({ rewards: { rewards: [reward('A', 'drink', { aliases: ['sip', 'sip'] })] } }),
      ).toEqual(['Reward “A”: !sip is listed twice.']);
      expect(
        problems({ rewards: { rewards: [reward('A', 'x'), { ...reward('A', 'y'), id: 'a' }] } }),
      ).toEqual(['Reward “A”: Two rewards share an id.']);
    });

    it('doesn’t clash while the reward or the whole feature is off', () => {
      const clashing = [reward('Up', 'uptime', { enabled: false }), reward('A', 'x'), reward('B', 'x', { enabled: false })];
      expect(problems({ rewards: { rewards: clashing } })).toEqual([]);
      expect(
        problems({ rewards: { enabled: false, rewards: [reward('Up', 'uptime'), reward('B', 'uptime')] } }),
      ).toEqual([]);
    });
  });

  it('finds a reward by its command or alias, ignoring case and "!"', () => {
    const config = twitchChatConfigSchema.parse({
      rewards: {
        rewards: [
          reward('Hydrate', 'hydrate', { aliases: ['water'] }),
          reward('Off', 'off', { enabled: false }),
        ],
      },
    });
    expect(rewardByCommand(config, '!HYDRATE')?.title).toBe('Hydrate');
    expect(rewardByCommand(config, 'water')?.title).toBe('Hydrate');
    expect(rewardByCommand(config, 'off')).toBeNull();
    expect(rewardByCommand(config, '')).toBeNull();
    expect(
      rewardByCommand({ rewards: { ...config.rewards, enabled: false } }, 'hydrate'),
    ).toBeNull();
  });

  it('lists !rewards as a Points command that only answers while a reward is on', () => {
    const doc = TWITCH_DEFAULTS.find((entry) => entry.key === 'rewards');
    expect(doc).toMatchObject({ name: 'rewards', group: 'Points', permission: 'everyone' });
    const base = { points: { enabled: false }, tts: { enabled: false, command: { enabled: true } } };
    expect(twitchDefaultAvailable(doc!, { ...base, rewards: { enabled: true, rewards: [] } })).toBe(false);
    expect(
      twitchDefaultAvailable(doc!, { ...base, rewards: { enabled: true, rewards: [{ enabled: true }] } }),
    ).toBe(true);
    expect(
      twitchDefaultAvailable(doc!, { ...base, rewards: { enabled: false, rewards: [{ enabled: true }] } }),
    ).toBe(false);
    // An old custom !rewards keeps saving until the streamer adds a reward.
    const custom = [{ id: 'c1', name: 'rewards', response: 'see the panels' }];
    expect(problems({ commands: custom })).toEqual([]);
    expect(problems({ commands: custom, rewards: { rewards: [reward('A', 'a')] } })).toEqual([
      'Command !rewards: !rewards is a default command (turn that off first).',
    ]);
  });
});

describe('role pricing', () => {
  const NOBODY = { broadcaster: false, moderator: false, vip: false };
  const VIP = { ...NOBODY, vip: true };
  const MOD = { ...NOBODY, moderator: true };
  const OWNER = { ...NOBODY, broadcaster: true };
  const pricing = (vipDiscount: number, modsFree: boolean) => ({ vipDiscount, modsFree });
  const paid = (cost: number, discounts = true) => ({ cost, discounts });

  it('keeps a free reward free for everyone', () => {
    for (const roles of [NOBODY, VIP, MOD, OWNER]) {
      expect(rewardPrice(paid(0), pricing(50, false), roles)).toBe(0);
    }
  });

  it('charges everyone the base cost when the reward has discounts off', () => {
    for (const roles of [NOBODY, VIP, MOD, OWNER]) {
      expect(rewardPrice(paid(250, false), pricing(50, true), roles)).toBe(250);
    }
  });

  it('lets mods and the broadcaster redeem free, only while that’s on', () => {
    expect(rewardPrice(paid(250), pricing(0, true), MOD)).toBe(0);
    expect(rewardPrice(paid(250), pricing(0, true), OWNER)).toBe(0);
    expect(rewardPrice(paid(250), pricing(50, false), MOD)).toBe(250);
    expect(rewardPrice(paid(250), pricing(50, false), OWNER)).toBe(250);
  });

  it('takes the VIP discount off, rounded up and never below 1', () => {
    expect(rewardPrice(paid(250), pricing(20, true), VIP)).toBe(200);
    expect(rewardPrice(paid(1500), pricing(33, true), VIP)).toBe(1005);
    // 999 × 0.9 = 899.1 → 900.
    expect(rewardPrice(paid(999), pricing(10, true), VIP)).toBe(900);
    expect(rewardPrice(paid(1), pricing(90, true), VIP)).toBe(1);
    expect(rewardPrice(paid(5), pricing(90, true), VIP)).toBe(1);
    // No discount set: VIPs pay the cost.
    expect(rewardPrice(paid(250), pricing(0, true), VIP)).toBe(250);
  });

  it('charges everyone else the base cost', () => {
    expect(rewardPrice(paid(250), pricing(50, true), NOBODY)).toBe(250);
  });

  it('reads the roles from the chatter’s highest badge', () => {
    expect(twitchRewardRoles('broadcaster')).toEqual(OWNER);
    expect(twitchRewardRoles('moderator')).toEqual(MOD);
    expect(twitchRewardRoles('vip')).toEqual(VIP);
    expect(twitchRewardRoles('subscriber')).toEqual(NOBODY);
    expect(twitchRewardRoles('everyone')).toEqual(NOBODY);
  });

  it('fills in the defaults and keeps the discount within 0 to 90 percent', () => {
    const parse = (rewards: Record<string, unknown>) =>
      twitchChatConfigSchema.safeParse({ points: { enabled: true }, rewards });
    expect(parse({ pricing: { vipDiscount: 25 } }).data?.rewards.pricing).toEqual({
      vipDiscount: 25,
      modsFree: true,
    });
    expect(parse({ pricing: { vipDiscount: 90 } }).success).toBe(true);
    expect(parse({ pricing: { vipDiscount: 91 } }).success).toBe(false);
    expect(parse({ pricing: { vipDiscount: -1 } }).success).toBe(false);
    expect(parse({ pricing: { vipDiscount: 12.5 } }).success).toBe(false);
  });

  it('describes the perks', () => {
    expect(rewardPerks(pricing(20, true))).toBe('VIPs 20% off, mods free');
    expect(rewardPerks(pricing(20, false))).toBe('VIPs 20% off');
    expect(rewardPerks(pricing(0, true))).toBe('Mods free');
    expect(rewardPerks(pricing(0, false))).toBe('');
  });
});

describe('reward input', () => {
  it('trims, joins spaces and drops control and invisible characters', () => {
    expect(cleanRewardInput('  Meg \n\t Thomas  ')).toBe('Meg Thomas');
    expect(cleanRewardInput(`a${String.fromCharCode(0x200b)}b${String.fromCharCode(7)}c`)).toBe('a b c');
    expect(cleanRewardInput('   ')).toBe('');
  });

  it('can’t start with a chat command', () => {
    expect(cleanRewardInput('/ban someone')).toBe('ban someone');
    expect(cleanRewardInput(' ./. /timeout x')).toBe('timeout x');
    expect(cleanRewardInput('\\me hi')).toBe('me hi');
    expect(cleanRewardInput('no /ban here')).toBe('no /ban here');
  });

  it('is cut to the limit', () => {
    expect(cleanRewardInput('x'.repeat(500))).toHaveLength(TWITCH_REWARD_INPUT_MAX);
    // By characters, not UTF-16 units, so an emoji isn't split.
    expect(Array.from(cleanRewardInput('🔦'.repeat(300)))).toHaveLength(TWITCH_REWARD_INPUT_MAX);
  });
});

describe('reward announcements', () => {
  const values = { user: 'Froggo', reward: 'Hydrate🫗', cost: 1500, currency: 'Ribbits', input: '' };

  it('fills in the variables and tidies an empty input', () => {
    expect(renderRewardMessage('$(user) redeemed $(reward)! $(input)', values)).toBe(
      'Froggo redeemed Hydrate🫗!',
    );
    expect(
      renderRewardMessage('$(USER) paid $(cost) $(currency) for $(reward): $(input)', {
        ...values,
        input: 'Meg',
      }),
    ).toBe('Froggo paid 1,500 Ribbits for Hydrate🫗: Meg');
    // Other variables are left as written.
    expect(renderRewardMessage('$(points) $(user)', values)).toBe('$(points) Froggo');
  });

  it('never reads what the viewer typed as a variable', () => {
    expect(
      renderRewardMessage('$(input) from $(user)', { ...values, input: '$(user) $(customapi x)' }),
    ).toBe('$(user) $(customapi x) from Froggo');
  });

  it('can’t become a chat command and fits in one message', () => {
    expect(renderRewardMessage('$(input)', { ...values, input: '/ban x' })).toBe('ban x');
    expect(renderRewardMessage('/me $(user)', values)).toBe('me Froggo');
    // The viewer's text can't start another bot's command…
    expect(renderRewardMessage('$(input) - $(user)', { ...values, input: '!so someone' })).toBe(
      'so someone - Froggo',
    );
    expect(renderRewardMessage('$(input)', { ...values, input: '! !timer 5' })).toBe('timer 5');
    // …but a template that starts with "!" on purpose keeps it.
    expect(renderRewardMessage('!so $(input)', { ...values, input: 'friend' })).toBe('!so friend');
    const long = renderRewardMessage('$(input) $(input) $(input)', { ...values, input: 'x'.repeat(200) });
    expect(Array.from(long)).toHaveLength(TWITCH_MESSAGE_MAX);
    expect(long.endsWith('…')).toBe(true);
  });
});

describe('!rewards', () => {
  it('lists each reward with its cost', () => {
    expect(
      rewardsListMessage(
        [
          { command: 'hydrate', cost: 250, title: 'Hydrate' },
          { command: 'survivor', cost: 1500, title: 'Survivor' },
          { command: 'hi', cost: 0, title: 'Hi' },
        ],
        'Ribbits',
      ),
    ).toBe('Rewards (Ribbits): !hydrate (250) · !survivor (1,500) · !hi (free)');
    expect(rewardsListMessage([], 'Ribbits')).toBe('There are no rewards to redeem right now.');
  });

  it('adds the role perks after the base costs when they fit', () => {
    const list = [
      { command: 'hydrate', cost: 250, title: 'Hydrate' },
      { command: 'hi', cost: 0, title: 'Hi' },
    ];
    const pricing = { vipDiscount: 20, modsFree: true };
    expect(rewardsListMessage(list, 'Ribbits', 480, pricing)).toBe(
      'Rewards (Ribbits): !hydrate (250) · !hi (free). VIPs 20% off, mods free.',
    );
    // Nothing to discount: no perks.
    expect(
      rewardsListMessage([{ ...list[0]!, discounts: false }, list[1]!], 'Ribbits', 480, pricing),
    ).toBe('Rewards (Ribbits): !hydrate (250) · !hi (free)');
    expect(rewardsListMessage(list, 'Ribbits', 480, { vipDiscount: 0, modsFree: false })).toBe(
      'Rewards (Ribbits): !hydrate (250) · !hi (free)',
    );
    // Too long with them: left off.
    expect(rewardsListMessage(list, 'Ribbits', 50, pricing)).toBe(
      'Rewards (Ribbits): !hydrate (250) · !hi (free)',
    );
  });

  it('ends with "and N more" when they don’t fit', () => {
    const many = Array.from({ length: 60 }, (_, i) => ({
      command: `reward${i}`,
      cost: 1000 + i,
      title: `R${i}`,
    }));
    const message = rewardsListMessage(many, 'Ribbits');
    expect(message.length).toBeLessThanOrEqual(480);
    expect(message).toMatch(/^Rewards \(Ribbits\): !reward0 \(1,000\) · .* and \d+ more$/);
    const shown = message.match(/!reward\d+/g)?.length ?? 0;
    expect(message.endsWith(` and ${60 - shown} more`)).toBe(true);
  });
});

describe('bonkCommandPrice', () => {
  const NOBODY = { broadcaster: false, moderator: false, vip: false };
  const on = { modsFree: true };
  const off = { modsFree: false };

  it('is free for mods and the broadcaster only while Mods free is on', () => {
    expect(bonkCommandPrice(100, on, { ...NOBODY, moderator: true })).toBe(0);
    expect(bonkCommandPrice(100, on, { ...NOBODY, broadcaster: true })).toBe(0);
    expect(bonkCommandPrice(100, off, { ...NOBODY, moderator: true })).toBe(100);
    expect(bonkCommandPrice(100, off, { ...NOBODY, broadcaster: true })).toBe(100);
  });

  it('charges VIPs and viewers the full cost (no VIP discount)', () => {
    expect(bonkCommandPrice(100, on, { ...NOBODY, vip: true })).toBe(100);
    expect(bonkCommandPrice(100, on, NOBODY)).toBe(100);
  });

  it('cleans up odd costs', () => {
    expect(bonkCommandPrice(-5, off, NOBODY)).toBe(0);
    expect(bonkCommandPrice(Number.NaN, off, NOBODY)).toBe(0);
  });
});
