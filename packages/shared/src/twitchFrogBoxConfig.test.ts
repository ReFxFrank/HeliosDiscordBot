import { describe, expect, it } from 'vitest';
import {
  TWITCH_SECTIONS,
  frogCommandByName,
  twitchChatConfigProblems,
  twitchChatConfigSchema,
  twitchNameTaken,
} from './config';

const parse = (raw: unknown) => twitchChatConfigSchema.parse(raw);
const problems = (raw: unknown) => twitchChatConfigProblems(raw);
const custom = (name: string, extra: object = {}) => ({
  id: `c-${name}`,
  name,
  response: 'hi',
  ...extra,
});
const on = (extra: object = {}) => ({ enabled: true, ...extra });

describe('old saved settings', () => {
  it('get the frog box switched off, with its defaults', () => {
    for (const raw of [{}, { channel: 'pond', points: { enabled: true } }]) {
      expect(parse(raw).frogBox).toEqual({
        enabled: false,
        open: { command: 'frogbox', aliases: [] },
        collection: { command: 'frogs', aliases: [] },
        show: { command: 'showfrog', aliases: [] },
        cost: 150,
        cooldown: 60,
        permission: 'everyone',
        perStream: 0,
        liveOnly: true,
        odds: { common: 60, rare: 27, epic: 10, legendary: 3 },
        cardCooldown: 30,
        chatDelay: 5,
        volume: 60,
        position: 'right',
        size: 70,
      });
    }
  });

  it('still load with a custom command called !frogs', () => {
    expect(problems({ commands: [custom('frogs')] })).toEqual([]);
  });

  it('can be saved from the dashboard as a section', () => {
    expect(TWITCH_SECTIONS).toContain('frogBox');
  });
});

describe('command names', () => {
  it('clash with a custom command from both sides while the box is on', () => {
    const found = problems({ commands: [custom('frogs')], frogBox: on() });
    expect(found).toHaveLength(2);
    expect(found[0]).toContain('Command !frogs: !frogs is a frog box command');
    expect(found[1]).toContain('Frog box: !frogs is a custom command');
  });

  it('clash through aliases too', () => {
    expect(
      problems({ commands: [custom('x', { aliases: ['showfrog'] })], frogBox: on() }),
    ).toHaveLength(2);
    expect(
      problems({
        commands: [custom('pond')],
        frogBox: on({ show: { command: 'showfrog', aliases: ['pond'] } }),
      }),
    ).toHaveLength(2);
  });

  it('may be kept by a custom command that is switched off', () => {
    expect(problems({ commands: [custom('frogs', { enabled: false })], frogBox: on() })).toEqual(
      [],
    );
  });

  it('clash with a default, a reward and a model action', () => {
    const named = (command: string) => on({ open: { command } });
    expect(problems({ frogBox: named('uptime') })[0]).toContain('default command');
    const reward = { rewards: [{ id: 'r1', title: 'Hop', command: 'hop', cost: 0 }] };
    const rewardClash = problems({ rewards: reward, frogBox: named('hop') });
    expect(rewardClash.join(' ')).toContain('Reward “Hop”: !hop is a frog box command');
    expect(rewardClash.join(' ')).toContain('Frog box: !hop is the “Hop” reward’s command');
  });

  it('may not be used twice by the frog box itself', () => {
    expect(problems({ frogBox: on({ show: { command: 'frogs' } }) })).toEqual([
      'Frog box: !frogs is used twice.',
    ]);
  });

  it('only answer while the box is on', () => {
    const off = parse({});
    const live = parse({
      frogBox: on({ open: { command: '!Hopbox', aliases: ['hb'] } }),
    });
    expect(frogCommandByName(off, 'frogbox')).toBeNull();
    expect(twitchNameTaken(off, 'frogs')).toBe(false);
    expect(frogCommandByName(live, '!HB')).toBe('open');
    expect(frogCommandByName(live, 'frogbox')).toBeNull();
    expect(frogCommandByName(live, 'showfrog')).toBe('show');
    expect(twitchNameTaken(live, 'frogs')).toBe(true);
  });
});

describe('numbers', () => {
  const withOdds = (common: number, rare: number, epic: number, legendary: number) =>
    problems({ frogBox: { odds: { common, rare, epic, legendary } } });

  it('want odds of exactly 100', () => {
    expect(withOdds(60, 27, 10, 3)).toEqual([]);
    expect(withOdds(33.3, 33.3, 33.3, 0.1)).toEqual([]);
    expect(withOdds(100, 0, 0, 0)).toEqual([]);
    expect(withOdds(60, 27, 10, 2.9)).toEqual(['Frog box: The odds must add up to exactly 100%.']);
    expect(withOdds(60, 27, 10, 3.1)).toHaveLength(1);
    expect(withOdds(60.05, 27, 9.95, 3)).not.toEqual([]);
    expect(withOdds(110, -10, 0, 0)).not.toEqual([]);
  });

  it('stay in range', () => {
    for (const frogBox of [{ size: 40 }, { chatDelay: 31 }, { position: 'top' }, { cost: -1 }]) {
      expect(problems({ frogBox })).toHaveLength(1);
    }
    expect(problems({ frogBox: { enabled: true, cost: 150 }, points: { enabled: false } })).toEqual(
      [],
    );
  });
});
