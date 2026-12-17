import { describe, expect, it } from 'vitest';
import {
  LIGHT_COLOR_CYCLE_MIN_MS,
  LIGHT_CONFETTI_MAX_PARTICLES,
  LIGHT_MAX_OPACITY,
  LIGHT_MAX_ROTATIONS_PER_SECOND,
  LIGHT_PALETTES,
  STROBE_MIN_GAP_MS,
  safeStrobe,
} from '@refx/shared';
import {
  BEAM_SWEEP_DEGREES,
  COLOR_STEP_MIN_MS,
  STROBE_WITH_COLOR_MAX_HZ,
  StrobeGate,
  beamSweepMs,
  colorAt,
  colorCyclePeriodMs,
  confettiParticles,
  lightColors,
  lightOpacity,
  lightsPlan,
  minSweepMs,
  paletteKeyframes,
  strobeFlashMs,
  strobeOnsets,
  strobeTick,
} from './stream-alert-lights';

const minGap = (onsets: number[]) =>
  onsets.slice(1).reduce((min, t, i) => Math.min(min, t - onsets[i]!), Infinity);

describe('strobe flash onsets', () => {
  const configs: unknown[] = [
    { enabled: true, hz: 3 },
    { enabled: true, hz: 2.99 },
    { enabled: true, hz: 3.5 },
    { enabled: true, hz: 10 },
    { enabled: true, hz: 1000 },
    { enabled: true, hz: 0 },
    { enabled: true, hz: -4 },
    { enabled: true, hz: Number.NaN },
    { enabled: true, hz: Infinity },
    { enabled: true, hz: '30' },
    { enabled: true },
    null,
    undefined,
  ];

  it('never puts two onsets less than 334 ms apart, for any config', () => {
    for (const config of configs) {
      for (const coverage of ['edges', 'full'] as const) {
        const strobe = safeStrobe(config as never, coverage);
        expect(strobe.periodMs).toBeGreaterThanOrEqual(STROBE_MIN_GAP_MS);
        for (const tick of [1, 5, 16, 50, 333, 334]) {
          const onsets = strobeOnsets(strobe, 10_000, tick);
          expect(onsets.length).toBeGreaterThan(0);
          expect(minGap(onsets)).toBeGreaterThanOrEqual(STROBE_MIN_GAP_MS);
          // At most 3 onsets in any one-second window.
          for (const start of onsets) {
            expect(onsets.filter((t) => t >= start && t < start + 1000).length).toBeLessThanOrEqual(
              3,
            );
          }
        }
      }
    }
  });

  it('holds the gap with jittery timers and a clock that jumps back', () => {
    const strobe = safeStrobe({ enabled: true, hz: 3 });
    const jitter = (tick: number) => ((tick * 7919) % 97) - 48 - (tick % 13 === 0 ? 400 : 0);
    const onsets = strobeOnsets(strobe, 20_000, 7, jitter);
    expect(minGap(onsets)).toBeGreaterThanOrEqual(STROBE_MIN_GAP_MS);
  });

  it('a gate made with a tiny or bad period still waits 334 ms', () => {
    for (const period of [0, 1, 100, -50, Number.NaN, Infinity]) {
      const gate = new StrobeGate(period);
      expect(gate.tryFlash(1000)).toBe(true);
      expect(gate.tryFlash(1000 + STROBE_MIN_GAP_MS - 1)).toBe(false);
      expect(gate.tryFlash(500)).toBe(false);
      expect(gate.tryFlash(Number.NaN)).toBe(false);
      expect(gate.periodMs).toBeGreaterThanOrEqual(STROBE_MIN_GAP_MS);
    }
  });

  it('holds the gap when the settings change between ticks, or the strobe starts over', () => {
    // What lights.tsx does: one gate per strobe whose period follows the
    // settings, plus the page's gate that outlives restarts and remounts.
    const page = new StrobeGate(STROBE_MIN_GAP_MS);
    let gate = new StrobeGate(334);
    const onsets: number[] = [];
    for (let t = 0; t <= 20_000; t += 25) {
      // Holding an arrow key in "Flashes a second": a new period every tick.
      gate.setPeriod(t % 50 === 0 ? 334 : 2000);
      // A restarted effect or a remounted preview: a brand new gate.
      if (t % 175 === 0) gate = new StrobeGate(334);
      if (strobeTick(gate, t, page)) onsets.push(t);
    }
    expect(onsets.length).toBeGreaterThan(10);
    expect(minGap(onsets)).toBeGreaterThanOrEqual(STROBE_MIN_GAP_MS);
  });

  it('keeps the last onset when the period changes', () => {
    const gate = new StrobeGate(1000);
    expect(gate.tryFlash(0)).toBe(true);
    gate.setPeriod(10);
    expect(gate.periodMs).toBe(STROBE_MIN_GAP_MS);
    expect(gate.tryFlash(100)).toBe(false);
    expect(gate.tryFlash(STROBE_MIN_GAP_MS)).toBe(true);
  });

  it('keeps flashes short enough to stay apart', () => {
    const strobe = safeStrobe({ enabled: true, hz: 3 });
    expect(strobeFlashMs(strobe)).toBeLessThan(strobe.periodMs);
    expect(strobeFlashMs(strobe)).toBeGreaterThan(0);
  });
});

describe('lightsPlan', () => {
  const party = {
    effects: ['colorCycle', 'edgeGlow', 'beams', 'spotlights', 'strobe', 'confetti', 'sparkles'],
    palette: 'rainbow' as const,
    speed: 10,
    intensity: 100,
    coverage: 'full' as const,
    strobe: { enabled: true, hz: 3, color: '#FF0000', intensity: 60 },
  };

  it('plays the strobe only when allowed and motion is not reduced', () => {
    expect(lightsPlan(party).strobe).toBeNull();
    expect(lightsPlan(party, { strobeAllowed: true, reduceMotion: true }).strobe).toBeNull();
    const plan = lightsPlan(party, { strobeAllowed: true });
    expect(plan.strobe).not.toBeNull();
    expect(plan.strobe!.periodMs).toBeGreaterThanOrEqual(STROBE_MIN_GAP_MS);
    expect(plan.strobe!.intensity).toBeLessThanOrEqual(60);
    // Saturated red is toned down.
    expect(plan.strobe!.redToned).toBe(true);
    expect(plan.strobe!.color).not.toBe('#FF0000');
  });

  it('never strobes when the switch is off, even with the chip', () => {
    const plan = lightsPlan(
      { ...party, strobe: { ...party.strobe, enabled: false } },
      { strobeAllowed: true },
    );
    expect(plan.strobe).toBeNull();
  });

  it('a hand-edited 50 Hz strobe still comes out at 3 flashes a second at most', () => {
    const plan = lightsPlan(
      { ...party, strobe: { enabled: true, hz: 50, intensity: 100 } },
      { strobeAllowed: true },
    );
    expect(plan.strobe!.hz).toBeLessThanOrEqual(3);
    expect(plan.strobe!.intensity).toBeLessThanOrEqual(60);
  });

  it('keeps colour cycles at 2 s or slower for any speed', () => {
    for (const speed of [-5, 0, 1, 5, 10, 11, 100, Number.NaN, null]) {
      expect(colorCyclePeriodMs(speed)).toBeGreaterThanOrEqual(LIGHT_COLOR_CYCLE_MIN_MS);
      const plan = lightsPlan({ ...party, speed });
      expect(plan.colorCycle!.periodMs).toBeGreaterThanOrEqual(LIGHT_COLOR_CYCLE_MIN_MS);
      expect(plan.edgeGlow!.periodMs).toBeGreaterThanOrEqual(LIGHT_COLOR_CYCLE_MIN_MS);
    }
    expect(colorCyclePeriodMs(10)).toBe(LIGHT_COLOR_CYCLE_MIN_MS);
  });

  it('slows the colour cycle for long palettes, so light and dark can’t flicker', () => {
    const stripes = [
      '#FFFFFF',
      '#000000',
      '#FFFFFF',
      '#000000',
      '#FFFFFF',
      '#000000',
      '#FFFFFF',
      '#000000',
    ];
    expect(colorCyclePeriodMs(10, 8)).toBe(8 * COLOR_STEP_MIN_MS);
    const plan = lightsPlan(
      {
        effects: ['colorCycle', 'edgeGlow', 'strobe'],
        palette: stripes,
        speed: 10,
        coverage: 'edges',
        strobe: { enabled: true, hz: 3, intensity: 60 },
      },
      { strobeAllowed: true },
    );
    // Each colour gets at least 500 ms: at most 2 brightness changes (1 flash) a second.
    expect(plan.colorCycle!.periodMs / stripes.length).toBeGreaterThanOrEqual(COLOR_STEP_MIN_MS);
    expect(plan.edgeGlow!.periodMs / stripes.length).toBeGreaterThanOrEqual(COLOR_STEP_MIN_MS);
    // And the strobe slows to 2 a second: 3 flashes a second or fewer together.
    expect(plan.strobe!.hz).toBe(STROBE_WITH_COLOR_MAX_HZ);
    expect(plan.strobe!.periodMs).toBeGreaterThanOrEqual(500);
    const cycleFlashes = 1000 / ((plan.colorCycle!.periodMs / stripes.length) * 2);
    expect(plan.strobe!.hz + cycleFlashes).toBeLessThanOrEqual(3);
  });

  it('keeps the strobe at 3 a second when nothing else changes colour', () => {
    const plan = lightsPlan(
      { effects: ['strobe', 'sparkles'], strobe: { enabled: true, hz: 3 } },
      { strobeAllowed: true },
    );
    expect(plan.strobe!.hz).toBe(3);
  });

  it('keeps beams under half a turn a second', () => {
    const maxDegPerSecond = 360 * LIGHT_MAX_ROTATIONS_PER_SECOND;
    for (const speed of [1, 5, 10, 99]) {
      const sweep = beamSweepMs(speed);
      expect(((BEAM_SWEEP_DEGREES * 2) / sweep) * 1000).toBeLessThanOrEqual(maxDegPerSecond);
    }
    expect(minSweepMs(180)).toBe(1000);
  });

  it('caps layer opacity and confetti', () => {
    expect(lightOpacity(100)).toBe(LIGHT_MAX_OPACITY);
    expect(lightOpacity(1000)).toBe(LIGHT_MAX_OPACITY);
    expect(lightOpacity(-1)).toBe(0);
    expect(confettiParticles(100, 'full')).toBe(LIGHT_CONFETTI_MAX_PARTICLES);
    expect(confettiParticles(1e9, 'full')).toBeLessThanOrEqual(LIGHT_CONFETTI_MAX_PARTICLES);
    expect(confettiParticles(100, 'edges')).toBeLessThan(LIGHT_CONFETTI_MAX_PARTICLES);
  });

  it('reduced motion keeps colours but stops movement and confetti', () => {
    const plan = lightsPlan(party, { reduceMotion: true, strobeAllowed: true });
    expect(plan.confetti).toBeNull();
    expect(plan.beams!.sweepMs).toBe(0);
    expect(plan.spotlights!.lapMs).toBe(0);
    expect(plan.colorCycle!.periodMs).toBeGreaterThanOrEqual(8_000);
  });

  it('ignores unknown effects and defaults to edges', () => {
    const plan = lightsPlan({ effects: ['laser', 'edgeGlow'], coverage: 'everywhere' });
    expect(plan.coverage).toBe('edges');
    expect(plan.edgeGlow).not.toBeNull();
    expect(plan.beams).toBeNull();
  });
});

describe('palettes', () => {
  it('falls back to the rainbow', () => {
    const rainbow = [...LIGHT_PALETTES.rainbow.colors];
    expect(lightColors('rainbow')).toEqual(rainbow);
    expect(lightColors(null)).toEqual(rainbow);
    expect(lightColors(['#123456'])).toEqual(rainbow);
    expect(lightColors(['red', 'blue'])).toEqual(rainbow);
    expect(lightColors(['#5fcf86', '#a6f28b'])).toEqual(['#5FCF86', '#A6F28B']);
  });

  it('blends colours linearly and loops back to the first', () => {
    expect(colorAt(['#000000', '#FFFFFF'], 0)).toBe('#000000');
    expect(colorAt(['#000000', '#FFFFFF'], 0.25)).toBe('#808080');
    expect(colorAt(['#000000', '#FFFFFF'], 0.5)).toBe('#FFFFFF');
    expect(colorAt(['#000000', '#FFFFFF'], 1)).toBe('#000000');
    expect(colorAt([], 0.3)).toBe('#FFFFFF');
  });

  it('keyframes end on the first colour, so the loop has no jump', () => {
    const css = paletteKeyframes('x', ['#111111', '#222222'], (c) => `color:${c}`);
    expect(css).toBe('@keyframes x{0%{color:#111111}50%{color:#222222}100%{color:#111111}}');
  });
});
