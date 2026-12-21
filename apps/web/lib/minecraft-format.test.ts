import { describe, expect, it } from 'vitest';
import { MINECRAFT_DEFAULT_RANKS } from './minecraft-feed';
import {
  formatAgo,
  formatAmount,
  freshnessLine,
  playersOnlineText,
  playtimeSpoken,
  rankLadderText,
  rankTone,
} from './minecraft-format';

describe('formatAgo', () => {
  it('rounds to friendly units', () => {
    expect(formatAgo(0)).toBe('just now');
    expect(formatAgo(-5)).toBe('just now');
    expect(formatAgo(44)).toBe('just now');
    expect(formatAgo(45)).toBe('1 min ago');
    expect(formatAgo(60)).toBe('1 min ago');
    expect(formatAgo(10 * 60)).toBe('10 min ago');
    expect(formatAgo(2 * 3600)).toBe('2 h ago');
    expect(formatAgo(26 * 3600)).toBe('1 day ago');
    expect(formatAgo(3 * 86_400)).toBe('3 days ago');
  });
});

describe('freshnessLine', () => {
  it('says how fresh the numbers are, by source', () => {
    expect(freshnessLine({ status: 'online', source: 'feed', updatedAgoSeconds: 70 })).toBe(
      'Updated 1 min ago',
    );
    expect(freshnessLine({ status: 'offline', source: 'feed', updatedAgoSeconds: 600 })).toBe(
      'Last update 10 min ago',
    );
    expect(freshnessLine({ status: 'online', source: 'ping', updatedAgoSeconds: 9999 })).toBe(
      'Player count from a live check of the server',
    );
    expect(
      freshnessLine({ status: 'offline', source: 'none', updatedAgoSeconds: null }),
    ).toBeNull();
    expect(
      freshnessLine({ status: 'offline', source: 'feed', updatedAgoSeconds: null }),
    ).toBeNull();
    expect(
      freshnessLine({ status: 'unknown', source: 'none', updatedAgoSeconds: null }),
    ).toBeNull();
  });
});

describe('playersOnlineText', () => {
  it('counts players, with the cap when known', () => {
    expect(playersOnlineText(0, 20)).toBe('Nobody online right now');
    expect(playersOnlineText(1, null)).toBe('1 player online');
    expect(playersOnlineText(6, 20)).toBe('6 of 20 players online');
    expect(playersOnlineText(6, 0)).toBe('6 players online');
  });
});

describe('playtimeSpoken', () => {
  it('spells units out', () => {
    expect(playtimeSpoken(0.75)).toBe('45 minutes');
    expect(playtimeSpoken(1)).toBe('1 hour');
    expect(playtimeSpoken(5.24)).toBe('5.2 hours');
    expect(playtimeSpoken(1234.4)).toBe('1,234 hours');
    expect(playtimeSpoken(null)).toBe('playtime unknown');
  });
});

describe('rank helpers', () => {
  it('describes the default ladder', () => {
    expect(rankLadderText(MINECRAFT_DEFAULT_RANKS)).toEqual([
      { name: 'Tadpole', range: 'under 3 h' },
      { name: 'Froglet', range: '3 h+' },
      { name: 'Frog', range: '12 h+' },
      { name: 'Bullfrog', range: '40 h+' },
    ]);
  });
  it('maps unknown ranks to the neutral tone', () => {
    expect(rankTone('frog')).toBe('frog');
    expect(rankTone('staff')).toBe('other');
    expect(rankTone(null)).toBe('other');
  });
  it('formats amounts', () => {
    expect(formatAmount(1234)).toBe('1,234');
    expect(formatAmount(2.25)).toBe('2.3');
  });
});
