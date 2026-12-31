import { describe, expect, it } from 'vitest';
import { twitchChatConfigSchema } from '@refx/shared';
import {
  checkInNames,
  checkInProblem,
  checkInShownName,
  checkInTakenProblem,
  prepareCheckIn,
} from './check-in-form';

const checkIn = (over: Record<string, unknown> = {}) => ({
  ...twitchChatConfigSchema.parse({}).checkIn,
  ...over,
});

describe('check-in form', () => {
  it('tidies the names before saving', () => {
    const edited = checkIn({ command: ' !Daily', aliases: ['daily', 'CheckIn', '!checkin', ''] });
    expect(prepareCheckIn(edited)).toMatchObject({ command: 'daily', aliases: ['checkin'] });
    expect(checkInNames(edited)).toEqual(['daily', 'checkin']);
  });

  it('shows !ribbit while the box is empty', () => {
    expect(checkInShownName(checkIn({ command: '' }))).toBe('ribbit');
    expect(checkInShownName(checkIn({ command: '!Daily' }))).toBe('daily');
  });

  it('says what’s wrong with the names and the numbers', () => {
    expect(checkInProblem(checkIn())).toBeNull();
    expect(checkInProblem(checkIn({ command: ' ! ' }))).not.toBeNull();
    expect(checkInProblem(checkIn({ command: '' }))).toBe('Give the check-in a chat command.');
    expect(checkInProblem(checkIn({ command: 'check-in' }))).toContain('“check-in” can’t be used');
    expect(checkInProblem(checkIn({ aliases: ['a', 'b', 'c', 'd', 'e', 'f'] }))).toContain('five');
    expect(checkInProblem(checkIn({ reward: Number.NaN }))).toBe(
      'Check-in reward: enter a whole number.',
    );
  });

  it('says when something else has the name, and leaves custom commands to the card', () => {
    const base = twitchChatConfigSchema.parse({ points: { enabled: true } });
    const on = { ...base, checkIn: checkIn({ enabled: true }) };
    expect(checkInTakenProblem(on)).toBeNull();
    expect(checkInTakenProblem({ ...on, checkIn: { ...on.checkIn, command: 'points' } })).toContain(
      '!points is one of the bot’s own commands',
    );
    const reward = twitchChatConfigSchema.parse({
      points: { enabled: true },
      rewards: { rewards: [{ id: 'r', title: 'Hydrate', command: 'hydrate', cost: 0 }] },
    });
    expect(
      checkInTakenProblem({ ...reward, checkIn: checkIn({ enabled: true, command: 'hydrate' }) }),
    ).toBe(
      '!hydrate is already used by the reward “Hydrate”, so the check-in command needs another name.',
    );
    const custom = twitchChatConfigSchema.parse({
      commands: [{ id: 'c', name: 'daily', response: 'hi' }],
    });
    expect(
      checkInTakenProblem({ ...custom, checkIn: checkIn({ enabled: true, command: 'daily' }) }),
    ).toBeNull();
  });
});
