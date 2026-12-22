import { describe, expect, it } from 'vitest';
import { clipLength, greeting, nameLength, untilParts } from './words';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

describe('greeting', () => {
  it('lifts the greeting out of the About text', () => {
    expect(greeting('Hey tadpoles! 🐸 I’m Alex, a frog.')).toEqual({
      title: 'Hey tadpoles! 🐸',
      text: 'I’m Alex, a frog.',
    });
    expect(greeting('Hi! I stream cozy games.')).toEqual({
      title: 'Hi!',
      text: 'I stream cozy games.',
    });
  });

  it('leaves any other text whole', () => {
    for (const about of [
      'I stream cozy games. Come by!',
      'Welcome to the longest greeting anybody has ever written on a page! Hello.',
      'Only a greeting!',
      '',
    ]) {
      expect(greeting(about)).toEqual({ title: 'About me', text: about });
    }
  });
});

describe('untilParts', () => {
  it('says the two biggest units that matter', () => {
    expect(untilParts(2 * 24 * HOUR + 4 * HOUR + 5 * MINUTE)).toEqual([
      { n: 2, unit: 'days' },
      { n: 4, unit: 'hours' },
    ]);
    expect(untilParts(23 * HOUR + 26 * MINUTE)).toEqual([
      { n: 23, unit: 'hours' },
      { n: 26, unit: 'minutes' },
    ]);
    expect(untilParts(MINUTE)).toEqual([{ n: 1, unit: 'minute' }]);
  });

  it('never goes below zero', () => {
    expect(untilParts(-5)).toEqual([{ n: 0, unit: 'minutes' }]);
  });
});

describe('small words', () => {
  it('formats a clip’s length', () => {
    expect(clipLength(28)).toBe('0:28');
    expect(clipLength(60)).toBe('1:00');
  });

  it('gives wide letters more room', () => {
    expect(nameLength('thesleepyfroggo')).toBe(15);
    expect(nameLength('TheSleepyFroggo')).toBeGreaterThan(15);
    expect(nameLength('frog')).toBe(8);
  });
});
