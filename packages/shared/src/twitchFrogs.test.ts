import { describe, expect, it } from 'vitest';
import {
  FROG_EVENT_MAX_AGE_MS,
  frogEventsAfter,
  frogOverlaySettings,
  frogRedisCall,
  readFrogEvent,
  type FrogEventBody,
} from './twitchFrogs';

const NOW = 1_800_000_000_000;
const box = (over: object = {}): FrogEventBody => ({
  type: 'box',
  id: 'row1',
  source: 'chat',
  viewer: 'Lily',
  frog: { id: 18, name: 'Stargazer', rarity: 'epic' },
  isNew: true,
  copies: 1,
  shinies: 0,
  merged: false,
  owned: 12,
  total: 24,
  ...over,
});
const line = (seq: number, body: object = box(), at = NOW) => JSON.stringify({ seq, at, ...body });

describe('reading events back', () => {
  it('returns what was pushed', () => {
    expect(readFrogEvent(JSON.parse(line(3)))).toEqual({ ...box(), seq: 3, at: NOW });
  });

  it.each([
    ['nothing', null],
    ['no number', { ...box(), at: NOW }],
    ['no id', { ...box({ id: '' }), seq: 1, at: NOW }],
    ['an unknown kind', { ...box({ type: 'trade' }), seq: 1, at: NOW }],
    [
      'an unknown rarity',
      { ...box({ frog: { id: 1, name: 'x', rarity: 'mythic' } }), seq: 1, at: NOW },
    ],
    ['an empty card', { type: 'collection', id: 'a', viewer: 'x', frogs: [], seq: 1, at: NOW }],
  ])('ignores %s', (_what, value) => expect(readFrogEvent(value)).toBeNull());

  it('cleans names and numbers', () => {
    const event = readFrogEvent({
      ...box({ viewer: '\u202eLily\n', copies: -3, shinies: 1.7, owned: 'x' }),
      seq: 1,
      at: NOW,
    });
    expect(event).toMatchObject({ viewer: 'Lily', copies: 0, shinies: 1, owned: 0 });
  });

  it('lets only a test bring its own settings', () => {
    const settings = { volume: 500, position: 'left', size: 10 };
    const read = (source: string) =>
      readFrogEvent({ ...box({ source }), settings, seq: 1, at: NOW }) as { settings?: object };
    expect(read('chat').settings).toBeUndefined();
    expect(read('test').settings).toEqual({ volume: 100, position: 'left', size: 50 });
  });

  it('gives the new, fresh ones in order', () => {
    const raw = [
      line(9),
      line(8),
      line(7),
      line(10, box(), NOW - FROG_EVENT_MAX_AGE_MS - 1),
      '{broken',
    ];
    expect(frogEventsAfter(raw, 7, NOW).map((event) => event.seq)).toEqual([8, 9]);
  });
});

it('falls back to safe overlay settings', () => {
  expect(frogOverlaySettings(null)).toEqual({ volume: 60, position: 'right', size: 70 });
  expect(frogOverlaySettings({ volume: Number.NaN, position: 'up', size: 85 })).toEqual({
    volume: 60,
    position: 'right',
    size: 85,
  });
});

it('gives up on a Redis call that hangs', async () => {
  await expect(frogRedisCall(new Promise(() => undefined), 10)).rejects.toThrow('in time');
  await expect(frogRedisCall(Promise.resolve(4), 10)).resolves.toBe(4);
});
