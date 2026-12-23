import { describe, expect, it } from 'vitest';
import {
  MC_STATUSES,
  cancellable,
  cleanByName,
  gameTextProblem,
  mcRequestSchema,
  type McSnapshot,
} from './minecraft-control';
import {
  clockText,
  commandNote,
  describeCommand,
  minutesText,
  sentText,
} from './minecraft-control-text';
import { isLegacyHost } from './legacy-hosts';

/** What the page may send (section 4 of the server control spec), and the words around it. */

const ID = '3f2b8c1e-5d4a-4b6f-9c0d-1e2f3a4b5c6d';
const UUID = '069a79f4-44e9-4726-a5be-fca90e38aaf5';
const ok = (value: unknown) => mcRequestSchema.safeParse(value).success;

describe('the values of an action', () => {
  it('takes every action with exactly its own values', () => {
    const power = { delayMinutes: 5, playersOk: false, stateSince: 1_798_000_000_000 };
    for (const request of [
      { action: 'announce', id: ID, text: 'Hello pond' },
      { action: 'kick', id: ID, uuid: UUID, reason: '' },
      { action: 'mute', id: ID, uuid: UUID, minutes: 1440 },
      { action: 'unmute', id: ID, uuid: UUID },
      { action: 'backup', id: ID },
      { action: 'ban', id: ID, uuid: UUID, reason: 'Griefing' },
      { action: 'unban', id: ID, name: 'Some_Player1' },
      { action: 'restart', id: ID, ...power },
      { action: 'stop', id: ID, ...power },
      { action: 'cancel', id: ID, commandId: ID },
      { action: 'start', id: ID },
    ]) {
      expect(ok(request), request.action).toBe(true);
      expect(ok({ ...request, extra: 1 }), `${request.action} with an extra value`).toBe(false);
      expect(ok({ ...request, id: 'nope' }), `${request.action} with a bad id`).toBe(false);
    }
  });

  it('refuses text Minecraft would read as something else', () => {
    const text = (value: unknown) => ok({ action: 'announce', id: ID, text: value });
    expect(text('x'.repeat(200))).toBe(true);
    expect(text('x'.repeat(201))).toBe(false);
    expect(text('   ')).toBe(false);
    for (const bad of [
      'two\nlines',
      'two\r\nlines',
      'gold §6text',
      'hi @a',
      'hi @P now',
      'mail@example.com',
      'line\u2028separator',
      'para\u2029graph',
      'nul\u0000',
      'bidi\u202eabc',
      'half an emoji \ud83d',
    ]) {
      expect(text(bad), JSON.stringify(bad)).toBe(false);
    }
    expect(text('5 @ 3, see you 🐸')).toBe(true);
    expect(gameTextProblem('hi @a')).toContain('@');
  });

  it('trims text before it is measured and stored', () => {
    const parsed = mcRequestSchema.parse({
      action: 'announce',
      id: ID.toUpperCase(),
      text: `  ${'x'.repeat(200)}  `,
    });
    expect(parsed).toEqual({ action: 'announce', id: ID, text: 'x'.repeat(200) });
  });

  it('holds reasons, names, minutes and delays to their lists', () => {
    const kick = (reason: unknown) => ok({ action: 'kick', id: ID, uuid: UUID, reason });
    expect(kick('x'.repeat(120))).toBe(true);
    expect(kick('x'.repeat(121))).toBe(false);
    expect(ok({ action: 'kick', id: ID, uuid: UUID })).toBe(false);
    expect(ok({ action: 'ban', id: ID, uuid: UUID, reason: '  ' })).toBe(false);
    for (const name of ['with space', 'seventeen_letters', '', 'dash-ed', '@a', 'a\n']) {
      expect(ok({ action: 'unban', id: ID, name }), JSON.stringify(name)).toBe(false);
    }
    expect(ok({ action: 'mute', id: ID, uuid: UUID, minutes: 7 })).toBe(false);
    expect(ok({ action: 'mute', id: ID, uuid: 'Notch', minutes: 5 })).toBe(false);
    const restart = (over: object) =>
      ok({ action: 'restart', id: ID, delayMinutes: 0, playersOk: true, stateSince: 5, ...over });
    expect(restart({})).toBe(true);
    expect(restart({ delayMinutes: 2 })).toBe(false);
    expect(restart({ delayMinutes: '5' })).toBe(false);
    expect(restart({ playersOk: undefined })).toBe(false);
    expect(restart({ playersOk: 'true' })).toBe(false);
    expect(restart({ stateSince: undefined })).toBe(false);
    expect(ok({ action: 'console', id: ID, text: 'op me' })).toBe(false);
  });
});

describe('the name the game server gets', () => {
  it('takes out what the text rules refuse', () => {
    expect(cleanByName('Frank')).toBe('Frank');
    expect(cleanByName('§6@all\n Frank\u202e')).toBe('6all Frank');
    expect(cleanByName('@@admin')).toBe('admin');
    expect(cleanByName('@\u2028a')).toBe('a');
    expect(cleanByName('🐸 Froggo')).toBe('🐸 Froggo');
    for (const empty of [null, undefined, '', ' ', '§', '\u0007']) {
      expect(cleanByName(empty)).toBe('an admin');
    }
  });

  it('cuts at 32 without leaving half an emoji', () => {
    expect(cleanByName('x'.repeat(40))).toHaveLength(32);
    const cut = cleanByName(`${'x'.repeat(31)}🐸`);
    expect(cut).toBe('x'.repeat(31));
    expect(gameTextProblem(cut)).toBeNull();
  });
});

describe('the words on the page', () => {
  it('says what was asked for', () => {
    expect(describeCommand('kick', { name: 'Moss', reason: '' })).toBe('Kick Moss');
    expect(describeCommand('ban', { name: 'Moss', reason: 'Spam' })).toBe('Ban Moss: “Spam”');
    expect(describeCommand('restart', { delayMinutes: 0 })).toBe('Restart right away');
    expect(describeCommand('stop', { delayMinutes: 1 })).toBe('Stop in 1 minute');
    expect(describeCommand('mute', { name: 'Moss', minutes: 1440 })).toBe('Mute Moss for 1 day');
    expect(minutesText(60)).toBe('1 hour');
  });

  it('never claims to know when it doesn’t', () => {
    expect(commandNote({ status: 'unknown', message: null })).toBe(
      'We don’t know if this happened. Check the server.',
    );
    expect(commandNote({ status: 'expired', message: null })).toContain('didn’t happen');
    expect(commandNote({ status: 'done', message: null })).toBeNull();
  });

  it('says "sent" of a repeated press only when that is what happened', () => {
    const sent = MC_STATUSES.filter((status) => sentText(status).text.startsWith('Sent'));
    expect(sent).toEqual(['queued', 'sent', 'running']);
    expect(MC_STATUSES.filter((status) => sentText(status).ok)).toEqual([...sent, 'done']);
  });

  it('counts down', () => {
    expect(clockText(222_000)).toBe('3:42');
    expect(clockText(400)).toBe('0:01');
    expect(clockText(-5)).toBe('0:00');
    expect(clockText(3_661_000)).toBe('1:01:01');
  });
});

it('offers Cancel only for a countdown that started here', () => {
  const snapshot = (job: McSnapshot['job']) => ({ job }) as McSnapshot;
  const job = { commandId: ID, action: 'restart', step: 'countdown', endsInMs: 5 } as const;
  expect(cancellable(snapshot(job))).toBe(ID);
  expect(cancellable(snapshot({ ...job, step: 'saving' }))).toBeNull();
  expect(cancellable(snapshot({ ...job, commandId: null }))).toBeNull();
  expect(cancellable(snapshot(null))).toBeNull();
});

it('knows the old overlay-only addresses', () => {
  const env = { LEGACY_OVERLAY_HOSTS: ' Hopps.refx.gg , ' };
  expect(isLegacyHost('hopps.refx.gg:443', env)).toBe(true);
  expect(isLegacyHost('thesleepyfroggo.com', env)).toBe(false);
  expect(isLegacyHost(null, env)).toBe(false);
  expect(isLegacyHost('', {})).toBe(false);
});
