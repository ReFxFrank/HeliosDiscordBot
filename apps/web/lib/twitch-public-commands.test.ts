import { TWITCH_MODEL_ACTION_SUGGESTIONS, twitchChatConfigSchema } from '@refx/shared';
import { describe, expect, it } from 'vitest';
import { buildSections } from './twitch-public-commands';

const command = (over: Record<string, unknown>) => ({
  id: `cmd-${String(over.name)}`,
  response: 'Hello $(user)',
  ...over,
});

const config = (raw: Record<string, unknown> = {}) =>
  twitchChatConfigSchema.parse({ channel: 'somechannel', ...raw });

describe('buildSections', () => {
  it('lists the channel’s own commands first, sorted, without hidden or disabled ones', () => {
    const sections = buildSections(
      config({
        commands: [
          command({ name: 'zeta' }),
          command({ name: 'alpha', aliases: ['a'] }),
          command({ name: 'secret', hidden: true }),
          command({ name: 'off', enabled: false }),
        ],
      }),
    );
    expect(sections[0]?.id).toBe('channel');
    expect(sections[0]?.commands.map((c) => c.name)).toEqual(['alpha', 'zeta']);
    expect(sections[0]?.commands[0]).toMatchObject({
      aliases: ['a'],
      permission: null,
      staff: false,
      parts: [
        { kind: 'text', text: 'Hello ' },
        { kind: 'var', label: 'user' },
      ],
    });
  });

  it('leaves out the channel section when there are no custom commands', () => {
    const sections = buildSections(config());
    expect(sections[0]?.id).not.toBe('channel');
    expect(sections.some((s) => s.commands.some((c) => c.name === 'commands'))).toBe(true);
  });

  it('lists !minecraft only where it answers, and not over the channel’s own', () => {
    const listed = (raw: Record<string, unknown>, minecraft?: boolean) =>
      buildSections(config(raw), Date.now(), { minecraft })
        .flatMap((s) => s.commands)
        .filter((c) => c.name === 'minecraft')
        .map((c) => [c.key, c.aliases]);
    expect(listed({}, true)).toEqual([['default:minecraft', ['modpack', 'mc']]]);
    expect(listed({})).toEqual([]);
    expect(listed({ commands: [command({ name: 'minecraft' })] }, true)).toEqual([
      ['custom:cmd-minecraft', []],
    ]);
    // Only the other name is taken.
    expect(listed({ commands: [command({ name: 'mc' })] }, true)).toEqual([
      ['default:minecraft', ['modpack']],
    ]);
  });

  it('marks staff commands and notes live-only and long cooldowns', () => {
    const [channel] = buildSections(
      config({
        commands: [
          command({ name: 'modonly', permission: 'moderator' }),
          command({ name: 'subs', permission: 'subscriber', whenOffline: false, cooldown: 90 }),
          command({ name: 'quick', cooldown: 5, userCooldown: 60 }),
        ],
      }),
    );
    const byName = new Map(channel?.commands.map((c) => [c.name, c]));
    expect(byName.get('modonly')).toMatchObject({ permission: 'Moderators', staff: true });
    expect(byName.get('subs')).toMatchObject({
      permission: 'Subscribers',
      staff: false,
      notes: ['Live only', '90s cooldown'],
    });
    // Only the shared cooldown is shown; per-viewer ones are noise.
    expect(byName.get('quick')?.notes).toEqual([]);
  });

  it('only lists built-ins that are switched on and available', () => {
    const names = (raw: Record<string, unknown>) =>
      buildSections(config(raw)).flatMap((s) => s.commands.map((c) => c.name));
    expect(names({ defaults: { uptime: { enabled: false } } })).not.toContain('uptime');
    // Points commands exist only while points are on.
    expect(names({ points: { enabled: false } })).not.toContain('gamble');
    expect(names({ points: { enabled: true } })).toContain('gamble');
  });

  it('never puts a variable’s arguments on the page', () => {
    const sections = buildSections(
      config({
        commands: [command({ name: 'w', response: '$(customapi https://x.test/?key=SECRET)' })],
      }),
    );
    expect(JSON.stringify(sections)).not.toContain('SECRET');
  });
});

describe('buildSections: commands that don’t work right now', () => {
  const names = (raw: Record<string, unknown>, now?: number) =>
    buildSections(config(raw), now).flatMap((s) => s.commands.map((c) => c.name));

  it('leaves out an expired command', () => {
    const now = Date.parse('2026-11-28T12:00:00Z');
    const commands = [
      command({ name: 'old', expiresAt: '2026-11-28T11:00:00Z' }),
      command({ name: 'soon', expiresAt: '2026-11-28T13:00:00Z' }),
    ];
    expect(names({ commands }, now)).toContain('soon');
    expect(names({ commands }, now)).not.toContain('old');
  });

  it('hides song commands while song requests are off', () => {
    expect(names({ songs: { enabled: false } })).not.toContain('sr');
    expect(names({ songs: { enabled: true } })).toContain('sr');
  });

  it('lists !bonk and !barrage under Bonk only while Bonk and that command are on', () => {
    const points = { enabled: true };
    expect(names({ points })).not.toContain('bonk');
    expect(names({ points, bonk: { enabled: true } })).toEqual(
      expect.arrayContaining(['bonk', 'barrage']),
    );
    expect(names({ points, bonk: { enabled: true, barrageCommand: { enabled: false } } })).toEqual(
      expect.not.arrayContaining(['barrage']),
    );
    const section = buildSections(config({ points, bonk: { enabled: true } })).find(
      (s) => s.id === 'bonk',
    );
    expect(section?.title).toBe('Bonk');
    expect(section?.commands.map((c) => c.name)).toEqual(['bonk', 'barrage']);
  });

  it('lists model action commands under Model, after Bonk, only while they answer', () => {
    const suggested = TWITCH_MODEL_ACTION_SUGGESTIONS.map((action, i) => ({
      ...action,
      id: `act-${i}`,
    }));
    expect(
      buildSections(config({ modelActions: { actions: suggested } })).some((s) => s.id === 'model'),
    ).toBe(false);
    const sections = buildSections(
      config({
        points: { enabled: true, name: 'flies' },
        bonk: { enabled: true },
        modelActions: {
          enabled: true,
          actions: suggested.map((action) =>
            action.label === 'Shake'
              ? { ...action, command: { ...action.command, cost: 50 } }
              : action,
          ),
        },
      }),
    );
    const ids = sections.map((s) => s.id);
    expect(ids.indexOf('model')).toBe(ids.indexOf('bonk') + 1);
    const model = sections.find((s) => s.id === 'model');
    expect(model?.title).toBe('Model');
    expect(model?.commands.map((c) => c.name)).toEqual(['hairoff', 'headpat', 'shake']);
    expect(model?.commands[0]).toMatchObject({
      permission: 'Moderators',
      staff: true,
      parts: [{ kind: 'text', text: 'Plays “Hair off” on the streamer’s model.' }],
      notes: ['Live only', '30s cooldown per viewer'],
    });
    expect(model?.commands[2]?.notes).toEqual(['50 flies', 'Live only', '30s cooldown per viewer']);
  });

  it('lists the switched-on rewards after Points, with !rewards among the Points commands', () => {
    const sections = buildSections(
      config({
        points: { enabled: true, name: 'Ribbits' },
        rewards: {
          rewards: [
            {
              id: 'survivor',
              title: 'Choose My Survivor',
              command: 'survivor',
              description: 'Pick who I play next match!',
              cost: 1500,
              input: 'required',
              inputHint: 'survivor’s name',
              cooldown: 1200,
              perStream: 5,
              perUserPerStream: 1,
            },
            { id: 'nap', title: 'Nap', command: 'nap', cost: 0, enabled: false },
          ],
        },
      }),
    );
    const ids = sections.map((s) => s.id);
    expect(ids.indexOf('rewards')).toBe(ids.indexOf('points') + 1);
    expect(sections.find((s) => s.id === 'points')?.commands.map((c) => c.name)).toContain(
      'rewards',
    );
    const rewards = sections.find((s) => s.id === 'rewards');
    expect(rewards?.commands).toEqual([
      expect.objectContaining({
        name: 'survivor',
        usage: '<survivor’s name>',
        permission: null,
        parts: [{ kind: 'text', text: 'Pick who I play next match!' }],
        notes: [
          '1,500 Ribbits',
          'Live only',
          '20m cooldown',
          '5 per stream',
          '1 per viewer per stream',
        ],
      }),
    ]);
    expect(
      names({
        rewards: { enabled: false, rewards: [{ id: 'a', title: 'A', command: 'a', cost: 0 }] },
      }),
    ).not.toContain('a');
  });

  it('lists the frog box’s commands under their current names while it is on', () => {
    const frogs = (raw: Record<string, unknown>) =>
      buildSections(config({ points: { enabled: true, name: 'Ribbits' }, ...raw })).find(
        (s) => s.id === 'frogs',
      )?.commands ?? [];
    expect(frogs({})).toEqual([]);
    expect(frogs({ frogBox: { enabled: false } })).toEqual([]);
    const usual = frogs({ frogBox: { enabled: true } });
    expect(usual.map((c) => c.name)).toEqual(['frogbox', 'frogs', 'showfrog']);
    expect(usual[0]?.notes).toEqual(['150 Ribbits', 'Live only', '60s cooldown per viewer']);
    expect(usual[1]).toMatchObject({ permission: null, notes: ['30s cooldown per viewer'] });

    const renamed = frogs({
      frogBox: {
        enabled: true,
        open: { command: 'mystery', aliases: ['box'] },
        collection: { command: 'mine' },
        show: { command: 'flex' },
        cost: 0,
        cooldown: 0,
        cardCooldown: 0,
        perStream: 3,
        liveOnly: false,
        permission: 'subscriber',
      },
    });
    expect(renamed.map((c) => c.name)).toEqual(['mystery', 'mine', 'flex']);
    expect(renamed[0]).toMatchObject({
      aliases: ['box'],
      permission: 'Subscribers',
      staff: false,
      notes: ['Free', '3 per viewer per stream'],
    });
    const words = JSON.stringify(renamed);
    expect(words).toContain('Mods: !mystery clear | give | remove.');
    expect(words).toContain('!flex 7');
    expect(words).not.toContain('!frogbox');
    // Points off: a box that costs something can't be opened, a free one can.
    const off = { points: { enabled: false } };
    expect(frogs({ ...off, frogBox: { enabled: true } })[0]?.notes[0]).toBe('Closed right now');
    expect(frogs({ ...off, frogBox: { enabled: true, cost: 0 } })[0]?.notes[0]).toBe('Free');
  });

  it('lists the !ribbit check-in under Points while check-ins are on, even with points off', () => {
    expect(names({ points: { enabled: true } })).not.toContain('ribbit');
    const section = buildSections(
      config({ points: { enabled: false }, checkIn: { enabled: true } }),
    ).find((s) => s.id === 'points');
    expect(section?.commands.map((c) => c.name)).toEqual(['ribbit']);
    expect(section?.commands[0]).toMatchObject({ permission: null, notes: [] });
    expect(
      names({ checkIn: { enabled: true }, defaults: { checkin: { enabled: false } } }),
    ).not.toContain('ribbit');
  });

  it('lists the check-in by the name the channel gave it', () => {
    const section = buildSections(
      config({ checkIn: { enabled: true, command: 'daily', aliases: ['checkin'] } }),
    ).find((s) => s.id === 'points');
    expect(section?.commands).toHaveLength(1);
    expect(section?.commands[0]).toMatchObject({
      key: 'default:checkin',
      name: 'daily',
      aliases: ['checkin'],
    });
  });

  it('badges !sr with the stricter of its two permission settings', () => {
    const sr = (raw: Record<string, unknown>) =>
      buildSections(config(raw))
        .flatMap((s) => s.commands)
        .find((c) => c.name === 'sr');
    expect(sr({ songs: { enabled: true, permission: 'subscriber' } })?.permission).toBe(
      'Subscribers',
    );
    expect(
      sr({ songs: { enabled: true }, defaults: { sr: { permission: 'vip' } } })?.permission,
    ).toBe('VIPs');
  });
});
