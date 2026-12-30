import { describe, expect, it } from 'vitest';
import {
  BOSS_TIERS,
  BOSS_ZONE,
  MINECRAFT_BLOOD_MOON,
  MINECRAFT_BOSSES,
  MINECRAFT_EVENT_GROUPS,
  bigBossClock,
  currentEvents,
  inWords,
  leftWords,
  minecraftEvent,
  nextBossTimes,
  type PublicRunningEvent,
} from './minecraft-events';
import { formatClock } from './stream-schedule';

const at = (iso: string) => Date.parse(iso);
const eastern = (times: number[]) => times.map((time) => formatClock(time, BOSS_ZONE));
const MINUTE = 60_000;

describe('the catalogue', () => {
  it('has every event once, and a boss for every size', () => {
    const ids = [
      ...MINECRAFT_BOSSES,
      ...MINECRAFT_EVENT_GROUPS.flatMap((group) => group.events),
      MINECRAFT_BLOOD_MOON,
    ].map((event) => event.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toHaveLength(30);
    for (const id of ids) expect(minecraftEvent(id)?.name).toBeTruthy();
    for (const tier of BOSS_TIERS) {
      expect(MINECRAFT_BOSSES.some((boss) => boss.tier === tier)).toBe(true);
    }
    expect(minecraftEvent('constructor')).toBeNull();
  });
});

describe('nextBossTimes', () => {
  it('has a small boss every full hour, except when a bigger one takes its place', () => {
    // 5:10 PM Eastern in winter.
    const now = at('2026-12-30T22:10:00Z');
    expect(eastern(nextBossTimes('small', now, 5))).toEqual([
      '6:00 PM',
      '8:00 PM',
      '10:00 PM',
      '11:00 PM',
      '12:00 AM',
    ]);
    expect(eastern(nextBossTimes('medium', now, 3))).toEqual(['7:00 PM', '7:00 AM', '7:00 PM']);
    expect(nextBossTimes('super', now)).toEqual([at('2026-12-31T02:00:00Z')]);
  });

  it('is always after now, also at the full hour itself', () => {
    const nine = at('2026-12-31T02:00:00Z');
    expect(nextBossTimes('super', nine - 1)).toEqual([nine]);
    expect(nextBossTimes('super', nine)).toEqual([nine + 24 * 60 * MINUTE]);
  });

  it('keeps to the Eastern clock when it changes', () => {
    // Clocks go forward on 14 March 2027 and back on 7 November 2027.
    expect(nextBossTimes('super', at('2027-03-14T03:00:00Z'))).toEqual([
      at('2027-03-15T01:00:00Z'),
    ]);
    expect(nextBossTimes('super', at('2027-11-07T01:00:00Z'))).toEqual([
      at('2027-11-08T02:00:00Z'),
    ]);
  });
});

describe('bigBossClock', () => {
  it('names the times of day in the same order whatever the time is', () => {
    for (const now of ['2026-12-30T11:00:00Z', '2026-12-30T17:00:00Z', '2026-12-31T04:00:00Z']) {
      expect(eastern(bigBossClock('medium', at(now)))).toEqual(['7:00 AM', '7:00 PM']);
      expect(eastern(bigBossClock('super', at(now)))).toEqual(['9:00 PM']);
    }
  });
});

describe('words', () => {
  it('says how long until and how long left', () => {
    expect(inWords(0)).toBe('in a minute');
    expect(inWords(23.2 * MINUTE)).toBe('in 24 min');
    expect(inWords(59.5 * MINUTE)).toBe('in 1 h');
    expect(inWords(310 * MINUTE)).toBe('in 5 h 10 min');
    expect(leftWords(59_000)).toBe('less than a minute left');
    expect(leftWords(3.2 * MINUTE)).toBe('about 3 min left');
  });
});

describe('currentEvents', () => {
  const run = (
    id: string,
    fight: boolean,
    startsAt: number,
    endsAt: number,
  ): PublicRunningEvent => ({
    id,
    name: id,
    about: '',
    fight,
    on: false,
    startsAt,
    endsAt,
  });

  it('puts the fight first, knows what was only announced, and drops what is over', () => {
    const events = {
      auto: true,
      running: [run('xp', false, 0, 900), run('over', true, 0, 100), run('frost', true, 200, 500)],
    };
    expect(currentEvents(events, 100).map(({ id, on }) => [id, on])).toEqual([
      ['frost', false],
      ['xp', true],
    ]);
    expect(currentEvents(events, 200)[0]?.on).toBe(true);
    expect(currentEvents(null, 100)).toEqual([]);
  });

  it('never calls a running one announced, however far a clock is behind the report', () => {
    const running = [{ ...run('frost', true, 200, 500), on: true }];
    expect(currentEvents({ auto: true, running }, 100)[0]?.on).toBe(true);
  });
});
