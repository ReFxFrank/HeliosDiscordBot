import { describe, expect, it } from 'vitest';
import {
  MC_PAGE_LINES,
  addLines,
  commandProblem,
  filterLines,
  isBareCommand,
  riskNotes,
  riskyWords,
  type McConsoleLine,
  type McLineKind,
} from './minecraft-console';
import { readLog } from './minecraft-console-store';
import { parseAgentSync } from './minecraft-agent';
import { mcRequestSchema, type McEvents } from './minecraft-control';
import { describeCommand, groupEvents, nextEventText, runningText } from './minecraft-control-text';

/** Events and the console (CONSOLE-EVENTS-SPEC.md): everything that needs no Redis and no database. */

const ID = '3f2b8c1e-5d4a-4b6f-9c0d-1e2f3a4b5c6d';
const BOOT = '11111111-1111-4111-8111-111111111111';
const MINUTE = 60_000;

describe('a command', () => {
  const sent = (command: unknown) => {
    const read = mcRequestSchema.safeParse({ action: 'console', id: ID, command });
    return read.success && read.data.action === 'console' ? read.data.command : null;
  };

  it('arrives exactly as typed', () => {
    for (const command of [
      'kill @e[type=minecraft:cow,limit=1]',
      '/give @a diamond 1',
      `tellraw @p {"text":"it's \\"fine\\" \\\\ \\n","color":"gold"}`,
      'say 🐸 grüße 日本語',
      'say  two  spaces',
      'x'.repeat(1000),
      '€'.repeat(433), // 1299 bytes
    ]) {
      expect(sent(command)).toBe(command);
    }
    expect(sent('  list ')).toBe('list');
  });

  it('is refused for its length, a line break, § and hidden characters only', () => {
    for (const command of [
      'x'.repeat(1001),
      `x${'€'.repeat(433)}x`, // 1301 bytes
      'say a\nsay b',
      'say a\r\nsay b',
      'list\n',
      'say\u2028a',
      'say\u2029a',
      'say §cred',
      'say \u202eabc',
      'say \u0000',
      'say \ud83d',
      '',
      '   ',
      '//',
      '/ /',
      7,
      null,
    ]) {
      expect(sent(command), JSON.stringify(command)?.slice(0, 40)).toBeNull();
    }
    expect(commandProblem('a\nb')).toBe('One command at a time.');
    expect(isBareCommand(' / ')).toBe(true);
    expect(isBareCommand('/x')).toBe(false);
  });

  it('is asked about first when it can do damage by accident', () => {
    for (const [command, words] of [
      ['op Moss', ['op']],
      ['/OP Moss', ['op']],
      ['minecraft:op Moss', ['op']],
      ['/Minecraft:Ban-IP 1', ['ban-ip']],
      ['execute as @a at @s run kill @s', ['kill']],
      ['execute run execute run /minecraft:reload', ['reload']],
      ['EXECUTE RUN DATA get entity @s', ['data']],
      ['fill 0 0 0 1 1 1 air', ['fill']],
      ['save-off', ['save-off']],
      ['say op is a word', []],
      ['list', []],
      ['opera', []],
      ['whitelisted', []],
    ] as const) {
      expect(riskyWords(command), command).toEqual(words);
    }
    expect(riskNotes(['reload'])).toEqual(['The game stands still for about 35 seconds.']);
    expect(riskNotes(['op'])).toEqual(['This person can then do everything.']);
    expect(riskNotes(['deop', 'kill'])).toEqual([]);
  });
});

describe('the values of the event actions', () => {
  const ok = (value: object) => mcRequestSchema.safeParse({ id: ID, ...value }).success;

  it('takes exactly those', () => {
    for (const minutes of [0, 1, 30]) {
      expect(ok({ action: 'event_start', event: 'xp', minutes })).toBe(true);
    }
    for (const minutes of [-1, 31, 1.5, '5', null, undefined]) {
      expect(ok({ action: 'event_start', event: 'xp', minutes }), String(minutes)).toBe(false);
    }
    expect(ok({ action: 'event_start', event: 'xp frank', minutes: 0 })).toBe(false);
    expect(ok({ action: 'event_stop', event: 'all' })).toBe(true);
    expect(ok({ action: 'event_stop', event: 'all', minutes: 1 })).toBe(false);
    expect(ok({ action: 'event_auto', on: false })).toBe(true);
    expect(ok({ action: 'event_auto', on: 'yes' })).toBe(false);
    expect(ok({ action: 'console', command: 'list', extra: 1 })).toBe(false);
  });
});

const line = (n: number, over: object = {}) => ({
  n,
  t: 1_000 + n,
  k: 'chat',
  s: `line ${n}`,
  ...over,
});
const numbers = (lines: readonly McConsoleLine[] | null) => lines?.map(({ n }) => n);

describe('the log part', () => {
  it('drops bad lines one by one, and puts the rest in order', () => {
    const lines = readLog({
      lines: [
        line(5),
        line(3),
        null,
        'x',
        line(0),
        line(1.5),
        line(-1),
        line(6, { s: 7 }),
        line(7, { s: '' }),
        line(8, { s: 'a\nb' }),
        line(9, { s: 'bell \u0007' }),
        line(10, { s: '\u202eabc' }),
        line(11, { t: 'now' }),
        line(12),
      ],
    });
    expect(numbers(lines)).toEqual([3, 5, 12]);
  });

  it('cuts at 500 characters without leaving half an emoji', () => {
    const [long, frog] = readLog({
      lines: [line(1, { s: 'x'.repeat(900) }), line(2, { s: `${'x'.repeat(499)}🐸` })],
    })!;
    expect(long?.s).toHaveLength(500);
    expect(frog?.s).toBe('x'.repeat(499));
  });

  it('calls an unknown kind info, and keeps what players write as it is', () => {
    const texts = [
      '<script>alert(1)</script>',
      '<img src=x onerror=alert(1)>',
      'javascript:alert(1)',
    ];
    const lines = readLog({
      lines: texts.map((s, i) => line(i + 1, { s, k: i ? 'chat' : 'new' })),
    });
    expect(lines?.map(({ s }) => s)).toEqual(texts);
    expect(lines?.map(({ k }) => k)).toEqual(['info', 'chat', 'chat']);
  });

  it('marks a gap on the first good line, and takes 100 lines at most', () => {
    const lines = readLog({ gap: true, more: true, lines: [null, line(4), line(5)] });
    expect(lines).toEqual([{ ...line(4), gap: true }, line(5)]);
    expect(readLog({ gap: true, lines: [] })).toEqual([]);
    const many = Array.from({ length: 130 }, (_, i) => line(130 - i));
    expect(numbers(readLog({ lines: many }))).toEqual(Array.from({ length: 100 }, (_, i) => i + 1));
  });

  it('is nothing at all when its shape is wrong', () => {
    for (const bad of [undefined, null, 'x', 7, [], {}, { lines: 'x' }, { lines: null }]) {
      expect(readLog(bad), JSON.stringify(bad)).toBeNull();
    }
  });
});

const events: McEvents = {
  auto: true,
  nextInMs: 30 * MINUTE,
  minPlayers: 2,
  running: [],
  list: [
    { id: 'xp', name: 'Double XP', kind: 'bonus', minutes: 8, about: 'Twice the experience!' },
  ],
};
const xp = { id: 'xp', name: 'Double XP', on: true, startsInMs: 0, leftMs: 240_000, by: 'Frank' };

describe('new parts beside the old ones', () => {
  const server = {
    state: 'running',
    stateSince: 1,
    tps: 20,
    mspt: 1,
    maxPlayers: 20,
    players: [],
    memoryGb: null,
    diskFreeGb: null,
    lastBackup: null,
  };
  const results = [{ id: ID, status: 'done', message: 'Done.' }];
  const parse = (over: object) =>
    parseAgentSync({
      v: 1,
      agent: { version: '1.2.0', bootId: BOOT, seq: 1 },
      capabilities: ['announce', 'event_start', 'console'],
      server,
      job: null,
      results,
      ...over,
    });

  it('stores the events with the snapshot', () => {
    const read = parse({ events: { ...events, running: [xp, { ...xp, by: undefined }] } });
    expect(read?.report?.events?.running).toEqual([xp, { ...xp, by: null }]);
    expect(read?.report?.capabilities).toEqual(['announce', 'event_start', 'console']);
    expect(read?.faults).toEqual([]);
  });

  it('takes up to 60 events in the list', () => {
    const list = Array.from({ length: 60 }, (_, i) => ({ ...events.list[0]!, id: `e${i}` }));
    const read = parse({ events: { ...events, list } });
    expect(read?.report?.events?.list).toEqual(list);
    expect(read?.faults).toEqual([]);
  });

  it('the old helper sends neither: no events, no lines, nothing to complain about', () => {
    expect(parse({})).toMatchObject({ report: { events: null }, log: null, faults: [] });
    expect(parse({ events: null })).toMatchObject({ report: { events: null }, faults: [] });
  });

  it('a bad events or log part loses neither the snapshot nor the results', () => {
    for (const bad of [
      { events: 'x' },
      { events: { ...events, auto: 'yes' } },
      { events: { ...events, nextInMs: -1 } },
      { events: { ...events, list: Array.from({ length: 61 }, () => events.list[0]) } },
      { events: { ...events, running: Array.from({ length: 11 }, () => xp) } },
      { events: { ...events, running: [{ ...xp, name: 'x'.repeat(41) }] } },
      { events: { ...events, running: [{ ...xp, by: 'a\u202eb' }] } },
      { log: 'x' },
      { log: { after: 1 } },
      { log: null },
    ]) {
      const read = parse(bad);
      expect(read?.report, JSON.stringify(bad).slice(0, 80)).toMatchObject({
        server,
        events: null,
      });
      expect(read?.results).toEqual(results);
      expect(read?.faults.length).toBeGreaterThan(0);
    }
  });
});

describe('the words around events', () => {
  it('when the next one comes', () => {
    expect(nextEventText(events, 0)).toBe('Next automatic event in about 30 minutes');
    expect(nextEventText(events, 29.6 * MINUTE)).toBe('Next automatic event in about 1 minute');
    expect(nextEventText(events, 30 * MINUTE)).toBe('Next automatic event: waits for 2 players');
    expect(nextEventText({ ...events, nextInMs: 0 }, 0)).toBe(
      'Next automatic event: waits for 2 players',
    );
    expect(nextEventText({ ...events, nextInMs: 0, running: [xp] }, 0)).toBe(
      'Next automatic event: after this one',
    );
    expect(nextEventText({ ...events, auto: false, nextInMs: null }, 0)).toContain('somebody');
  });

  it('what runs, counted down from when the report arrived', () => {
    expect(runningText(xp, 1_000)).toBe('3:59 left, started by Frank');
    expect(runningText(xp, 999_000)).toBe('0:00 left, started by Frank');
    const soon = { ...xp, on: false, startsInMs: 30_000, leftMs: 8 * MINUTE, by: null };
    expect(runningText(soon, 10_000)).toBe('Starts in 0:20 and takes 8 minutes, started by itself');
  });

  it('groups them in a fixed order, unknown kinds last', () => {
    const list = ['new', 'fight', 'game', 'bonus', 'silly', 'weather', 'bonus'].map((kind, i) => ({
      ...events.list[0]!,
      id: `e${i}`,
      kind,
    }));
    expect(groupEvents(list).map(({ title, events: some }) => [title, some.length])).toEqual([
      ['Bonus time', 2],
      ['Silly', 1],
      ['Weather', 1],
      ['Games', 1],
      ['Danger', 1],
      ['Other', 1],
    ]);
  });

  it('in the history: names for events, and never a word of a console command', () => {
    const name = (id: string) => (id === 'xp' ? 'Double XP' : id);
    const say = (
      action: Parameters<typeof describeCommand>[0],
      args: Record<string, never> | object,
    ) => describeCommand(action, args as Record<string, string>, name);
    expect(say('event_start', { event: 'xp', minutes: 5 })).toBe(
      'Start the event Double XP for 5 minutes',
    );
    expect(say('event_start', { event: 'random', minutes: 0 })).toBe('Start a surprise event');
    expect(say('event_stop', { event: 'all' })).toBe('Stop all events');
    expect(say('event_stop', { event: 'gone' })).toBe('Stop the event gone');
    expect(say('event_auto', { on: false })).toBe('Turn automatic events off');
    expect(say('console', { command: 'op Moss' })).toBe('Console command');
  });
});

describe('the lines in the page', () => {
  const many = (from: number, count: number, k: McLineKind = 'chat'): McConsoleLine[] =>
    Array.from({ length: count }, (_, i) => ({ n: from + i, t: 1, k, s: 'x' }));

  it('adds only newer ones, marks a gap, and keeps 1000', () => {
    const first = addLines([], { lines: many(1, 3), gap: false });
    expect(addLines(first, { lines: many(1, 3), gap: false })).toBe(first);
    const next = addLines(first, { lines: many(2, 4), gap: true });
    expect(numbers(next)).toEqual([1, 2, 3, 4, 5]);
    expect(next.map((entry) => entry.gap ?? false)).toEqual([false, false, false, true, false]);
    const full = addLines(many(1, 800), { lines: many(801, 500), gap: false });
    expect(full).toHaveLength(MC_PAGE_LINES);
    expect(full[0]?.n).toBe(301);
  });

  it('filters by kind, and a gap stays visible when its own line is left out', () => {
    const lines: McConsoleLine[] = [
      ...many(1, 1, 'chat'),
      { ...many(2, 1, 'warn')[0]!, gap: true },
      ...many(3, 1, 'typed'),
      ...many(4, 1, 'answer'),
      ...many(5, 1, 'join'),
    ];
    expect(filterLines(lines, 'all')).toBe(lines);
    expect(numbers(filterLines(lines, 'problems'))).toEqual([2]);
    expect(numbers(filterLines(lines, 'chat'))).toEqual([1, 5]);
    const commands = filterLines(lines, 'commands');
    expect(commands.map((entry) => [entry.n, entry.gap ?? false])).toEqual([
      [3, true],
      [4, false],
    ]);
  });
});
