import { describe, expect, it } from 'vitest';
import { RAID_PARTY, raidPartySchema, streamAlertDesignSchema } from '@refx/shared';
import { pickPartyTrack, streamAlertVolume } from './stream-alert-audio';
import {
  STREAM_ALERT_KEYFRAMES,
  canvasBoxStyle,
  idleAnimation,
  itemPeriodMs,
  phaseAnimation,
  phaseMs,
  raidPartyTiming,
  rainAgain,
  rainDrops,
  streamAlertTiming,
  textShadow,
} from './stream-alert-motion';

const VIDEO = '/media/abcdefghijklmnopqrstu.webm';
const SOUND = '/media/abcdefghijklmnopqrstu.mp3';

describe('rain', () => {
  const ids = Array.from({ length: 200 }, (_, i) => `item-${i.toString(36)}`);
  /** How strongly "further right" goes with "further down": 1 or -1 is a straight line. */
  const line = (drops: { x: number; start: number }[]) => {
    const mean = (pick: (d: { x: number; start: number }) => number) =>
      drops.reduce((sum, d) => sum + pick(d), 0) / drops.length;
    const mx = mean((d) => d.x);
    const my = mean((d) => d.start);
    return (
      mean((d) => (d.x - mx) * (d.start - my)) /
      Math.sqrt(mean((d) => (d.x - mx) ** 2) * mean((d) => (d.start - my) ** 2))
    );
  };

  it('starts the same way every time for one picture, and differently for another', () => {
    expect(rainDrops('abc')).toEqual(rainDrops('abc'));
    expect(rainDrops('abc')).not.toEqual(rainDrops('abd'));
  });

  it('scatters the copies instead of lining them up', () => {
    const lines = ids.map((id) => Math.abs(line(rainDrops(id))));
    // Eight random spots average about 0.3; a straight diagonal is 1.
    expect(lines.reduce((a, b) => a + b, 0) / lines.length).toBeLessThan(0.4);
  });

  it('keeps every copy on the screen, with its own pace, size and tilt', () => {
    for (const id of ids) {
      const drops = rainDrops(id);
      for (const drop of drops) {
        expect(drop.x).toBeGreaterThanOrEqual(0.03);
        expect(drop.x).toBeLessThanOrEqual(0.97);
        expect(drop.pace).toBeGreaterThanOrEqual(0.7);
        expect(drop.pace).toBeLessThanOrEqual(1.25);
      }
      expect(new Set(drops.map((d) => d.pace)).size).toBe(drops.length);
    }
  });

  it('sends a copy somewhere new when it starts over, away from the last ones', () => {
    const [drop] = rainDrops('abc');
    if (!drop) throw new Error('no drop');
    const picks = [0.5, 0.9, 0.1, 0.52, 0.48, 0.2, 0.3, 0.4];
    const next = rainAgain(drop, [0.5], () => picks.shift() ?? 0.5);
    expect(Math.abs(next.x - 0.5)).toBeGreaterThan(0.3);
    expect(next.pace).toBe(drop.pace);
    expect(next.start).toBe(drop.start);
  });
});

describe('alert phases', () => {
  it('has keyframes for every in, out and idle animation it names', () => {
    for (const name of ['fade', 'slide-up', 'pop', 'bounce', 'drop', 'spin', 'flip'] as const) {
      for (const phase of ['in', 'out'] as const) {
        const css = phaseAnimation(name, phase, 500);
        const keyframe = css?.split(' ')[0];
        expect(STREAM_ALERT_KEYFRAMES).toContain(`@keyframes ${keyframe}{`);
      }
    }
    for (const idle of ['float', 'pulse', 'wiggle', 'shake'] as const) {
      expect(STREAM_ALERT_KEYFRAMES).toContain(`@keyframes ${idleAnimation(idle)?.split(' ')[0]}{`);
    }
  });

  it('"none" and reduced motion', () => {
    expect(phaseAnimation('none', 'in', 500)).toBeNull();
    expect(phaseMs('none', 'out', 500)).toBe(0);
    expect(phaseAnimation('spin', 'in', 2000, true)).toBe('sa-in-fade 300ms ease both');
    expect(phaseMs('spin', 'in', 2000, true)).toBe(300);
    expect(idleAnimation('wiggle', true)).toBeNull();
    expect(phaseMs('pop', 'in', 99_999)).toBe(3000);
  });
});

describe('streamAlertTiming', () => {
  const design = (input: object) => streamAlertDesignSchema.parse(input);

  it('fixed mode uses the seconds', () => {
    const t = streamAlertTiming(design({ duration: { seconds: 5 } }));
    expect(t).toMatchObject({ shownMs: 5000, waitForMedia: false });
  });

  it('media mode waits only when something ends', () => {
    expect(streamAlertTiming(design({ duration: { mode: 'media' } })).waitForMedia).toBe(false);
    expect(
      streamAlertTiming(design({ duration: { mode: 'media' }, sound: { url: SOUND } }))
        .waitForMedia,
    ).toBe(true);
    expect(
      streamAlertTiming(design({ duration: { mode: 'media' }, media: { url: VIDEO } }))
        .waitForMedia,
    ).toBe(true);
    expect(
      streamAlertTiming(design({ duration: { mode: 'media' }, media: { url: VIDEO, loop: true } }))
        .waitForMedia,
    ).toBe(false);
    const t = streamAlertTiming(design({ duration: { mode: 'media' }, sound: { url: SOUND } }));
    expect(t.minShownMs).toBe(2000);
    expect(t.maxShownMs).toBe(60_000);
  });
});

describe('raidPartyTiming', () => {
  it('uses the seconds, or the track with endWithTrack (capped)', () => {
    const party = raidPartySchema.parse({ durationSeconds: 45 });
    expect(raidPartyTiming(party).mainMs).toBe(45_000);
    const withTrack = raidPartySchema.parse({
      endWithTrack: true,
      music: { tracks: [{ url: SOUND }] },
    });
    expect(raidPartyTiming(withTrack).mainMs).toBe(RAID_PARTY.secondsMax * 1000);
    // No track: endWithTrack has nothing to follow.
    expect(raidPartyTiming(raidPartySchema.parse({ endWithTrack: true })).mainMs).toBe(30_000);
  });

  it('keeps fades between 0.6 s and 5 s', () => {
    const party = raidPartySchema.parse({ music: { fadeInMs: 0, fadeOutMs: 5000 } });
    const t = raidPartyTiming(party);
    expect(t.introMs).toBeGreaterThanOrEqual(600);
    expect(t.outroMs).toBe(5000);
  });
});

describe('layout helpers', () => {
  it('places a box by its centre and clamps the numbers', () => {
    expect(canvasBoxStyle({ x: 50, y: 50, width: 40, rotate: 0 })).toEqual({
      position: 'absolute',
      left: '50%',
      top: '50%',
      width: 'calc(var(--u) * 768)',
      transform: 'translate(-50%, -50%)',
    });
    const odd = canvasBoxStyle({ x: 500, y: -5, width: 0, rotate: 90 });
    expect(odd.left).toBe('100%');
    expect(odd.top).toBe('0%');
    expect(odd.transform).toContain('rotate(30deg)');
  });

  it('outlines with text-shadow', () => {
    expect(textShadow('none', '#000000', false)).toBeUndefined();
    expect(textShadow('thin', '#000000', false)?.split('#000000').length).toBe(9);
    const thick = textShadow('thick', '#000000', true) ?? '';
    expect(thick.split('#000000').length).toBe(17);
    expect(thick).toContain('rgba(0, 0, 0, 0.55)');
  });

  it('never spins a picture faster than a turn a second', () => {
    for (let speed = 1; speed <= 10; speed += 1) {
      expect(itemPeriodMs('spin', speed)).toBeGreaterThanOrEqual(1000);
      expect(itemPeriodMs('orbit', speed)).toBeGreaterThanOrEqual(1000);
    }
    expect(itemPeriodMs('spin', 99)).toBe(1000);
  });
});

describe('audio helpers', () => {
  it('multiplies master and item volume', () => {
    expect(streamAlertVolume(80, 70)).toBe(0.56);
    expect(streamAlertVolume(100, 100)).toBe(1);
    expect(streamAlertVolume(0, 100)).toBe(0);
    expect(streamAlertVolume(500, -3)).toBe(0);
    expect(streamAlertVolume(Number.NaN, 50)).toBe(0.4);
  });

  it('picks the first or a random track', () => {
    expect(pickPartyTrack([], 'first')).toBeNull();
    expect(pickPartyTrack(['a', 'b', 'c'], 'first')).toBe('a');
    expect(pickPartyTrack(['a', 'b', 'c'], 'random', () => 0.99)).toBe('c');
    expect(pickPartyTrack(['a', 'b', 'c'], 'random', () => 1)).toBe('c');
    expect(pickPartyTrack(['a', 'b', 'c'], 'random', () => 0.4)).toBe('b');
  });
});
