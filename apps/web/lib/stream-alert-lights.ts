import {
  LIGHT_COLOR_CYCLE_MIN_MS,
  LIGHT_CONFETTI_MAX_PARTICLES,
  LIGHT_EFFECTS,
  LIGHT_MAX_OPACITY,
  LIGHT_MAX_ROTATIONS_PER_SECOND,
  STROBE_MIN_GAP_MS,
  lightPaletteColors,
  safeStrobe,
  type LightCoverage,
  type LightEffect,
  type SafeStrobe,
} from '@refx/shared';

/**
 * The Raid Party's on-screen lights, as numbers: how fast each effect moves,
 * how strong it is and when the strobe may flash. Pure (no DOM), so the
 * photosensitivity limits are unit-tested here and the renderer (lights.tsx)
 * only draws what this says.
 *
 * The limits (WCAG 2.3.1) hold whatever a config says, imported or
 * hand-edited ones included:
 * - the strobe flashes at most 3 times a second, with at least
 *   STROBE_MIN_GAP_MS between two flash onsets (StrobeGate);
 * - a colour cycle goes round no faster than LIGHT_COLOR_CYCLE_MIN_MS, and
 *   gives each palette colour at least COLOR_STEP_MIN_MS, so a light and dark
 *   palette changes brightness about once a second at most;
 * - with any colour-changing layer on, the strobe keeps to
 *   STROBE_WITH_COLOR_MAX_HZ, so strobe and colours together stay at 3
 *   flashes a second or fewer;
 * - beams and spotlights turn at most LIGHT_MAX_ROTATIONS_PER_SECOND;
 * - colour changes are linear blends, never jumps.
 */

/** The shortest time a colour cycle spends going from one palette colour to the next (ms). */
export const COLOR_STEP_MIN_MS = 500;

/** The strobe's top rate while a colour cycle, glow, beams or spotlights also change colour. */
export const STROBE_WITH_COLOR_MAX_HZ = 2;

/** The part of a party's lights this file reads (a saved or an unsaved config). */
export interface LightsInput {
  effects?: readonly string[] | null;
  palette?: 'rainbow' | readonly string[] | null;
  speed?: number | null;
  intensity?: number | null;
  coverage?: LightCoverage | string | null;
  strobe?: { enabled?: unknown; hz?: unknown; color?: unknown; intensity?: unknown } | null;
}

const clampNumber = (value: unknown, min: number, max: number, fallback: number): number => {
  const n = typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  return Math.min(max, Math.max(min, n));
};

/** Speed 1 (slow) to 10 (fast), whole steps. */
export function lightSpeed(speed: unknown): number {
  return Math.round(clampNumber(speed, 1, 10, 5));
}

/** Intensity 0 to 100 as a layer opacity: 100 % is LIGHT_MAX_OPACITY, so the stream stays visible. */
export function lightOpacity(intensity: unknown): number {
  const pct = clampNumber(intensity, 0, 100, 70);
  return Math.round((pct / 100) * LIGHT_MAX_OPACITY * 1000) / 1000;
}

/**
 * How long one trip round the palette takes: 12 s at speed 1 down to 2 s at
 * speed 10, never under LIGHT_COLOR_CYCLE_MIN_MS, and never under
 * COLOR_STEP_MIN_MS per colour (8 colours: 4 s at least), so a palette that
 * alternates light and dark can't flicker.
 */
export function colorCyclePeriodMs(speed: unknown, colorCount = 0): number {
  const s = lightSpeed(speed);
  const ms = 12_000 - ((s - 1) * (12_000 - LIGHT_COLOR_CYCLE_MIN_MS)) / 9;
  const count = Number.isFinite(colorCount) ? Math.max(0, Math.floor(colorCount)) : 0;
  return Math.max(LIGHT_COLOR_CYCLE_MIN_MS, count * COLOR_STEP_MIN_MS, Math.round(ms));
}

/** How far a disco beam sweeps from its rest angle, each way (degrees). */
export const BEAM_SWEEP_DEGREES = 35;

/**
 * How long one sweep of a beam takes (one way, ms). A sweep is 2 ×
 * BEAM_SWEEP_DEGREES; the slowest is 7 s, the fastest keeps the turn under
 * LIGHT_MAX_ROTATIONS_PER_SECOND (0.5 turns = 180° a second).
 */
export function beamSweepMs(speed: unknown): number {
  const s = lightSpeed(speed);
  const ms = 7_000 - ((s - 1) * (7_000 - 1_200)) / 9;
  return Math.max(minSweepMs(BEAM_SWEEP_DEGREES * 2), Math.round(ms));
}

/** The shortest a turn of `degrees` may take at LIGHT_MAX_ROTATIONS_PER_SECOND. */
export function minSweepMs(degrees: number): number {
  return Math.ceil((Math.abs(degrees) / (360 * LIGHT_MAX_ROTATIONS_PER_SECOND)) * 1000);
}

/** How long a spotlight takes for one lap of its path (it moves, never spins). */
export function spotlightLapMs(speed: unknown): number {
  const s = lightSpeed(speed);
  return Math.round(14_000 - ((s - 1) * (14_000 - 3_500)) / 9);
}

/**
 * How many confetti pieces are on screen at once: more at higher intensity,
 * fewer when the lights keep to the edges, never over LIGHT_CONFETTI_MAX_PARTICLES.
 */
export function confettiParticles(intensity: unknown, coverage: unknown = 'edges'): number {
  const pct = clampNumber(intensity, 0, 100, 70);
  const full = Math.round(80 + (pct / 100) * (LIGHT_CONFETTI_MAX_PARTICLES - 80));
  const count = coverage === 'full' ? full : Math.round(full * 0.6);
  return Math.max(0, Math.min(LIGHT_CONFETTI_MAX_PARTICLES, count));
}

/** Beams (4 to 8) and spotlights (2 to 5): more at higher intensity. */
export function beamCount(intensity: unknown): number {
  return 4 + Math.round((clampNumber(intensity, 0, 100, 70) / 100) * 4);
}
export function spotlightCount(intensity: unknown): number {
  return 2 + Math.round((clampNumber(intensity, 0, 100, 70) / 100) * 3);
}

/** The palette's colours (rainbow, or anything unusable, gives the rainbow). */
export function lightColors(palette: LightsInput['palette']): string[] {
  return lightPaletteColors(palette ?? 'rainbow');
}

/** "#RRGGBB" to [r, g, b]; anything else is white. */
export function hexRgb(color: string): [number, number, number] {
  if (!/^#[0-9a-fA-F]{6}$/.test(color)) return [255, 255, 255];
  return [
    parseInt(color.slice(1, 3), 16),
    parseInt(color.slice(3, 5), 16),
    parseInt(color.slice(5, 7), 16),
  ];
}

/** "#RRGGBB" with an alpha, as rgba(). */
export function rgba(color: string, alpha: number): string {
  const [r, g, b] = hexRgb(color);
  const a = Math.round(Math.min(1, Math.max(0, alpha)) * 1000) / 1000;
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

/**
 * The colour at `t` (0 to 1) of a cycle through `colors` and back to the
 * first, blended linearly (no jumps, so a colour cycle never flashes).
 */
export function colorAt(colors: readonly string[], t: number): string {
  if (colors.length === 0) return '#FFFFFF';
  if (colors.length === 1) return colors[0]!.toUpperCase();
  const pos = ((((t % 1) + 1) % 1) * colors.length) % colors.length;
  const index = Math.floor(pos);
  const mix = pos - index;
  const a = hexRgb(colors[index]!);
  const b = hexRgb(colors[(index + 1) % colors.length]!);
  const hex = (n: number) => Math.round(n).toString(16).padStart(2, '0');
  return `#${hex(a[0] + (b[0] - a[0]) * mix)}${hex(a[1] + (b[1] - a[1]) * mix)}${hex(
    a[2] + (b[2] - a[2]) * mix,
  )}`.toUpperCase();
}

/**
 * CSS keyframes that walk a property through the palette and back to the
 * first colour. CSS blends between keyframes linearly, so this never jumps.
 * `render` turns a colour into the property's value.
 */
export function paletteKeyframes(
  name: string,
  colors: readonly string[],
  render: (color: string) => string,
): string {
  const list = colors.length > 0 ? colors : ['#FFFFFF'];
  const stops = [...list, list[0]!];
  const body = stops
    .map((color, i) => {
      const pct = Math.round((i / (stops.length - 1)) * 10_000) / 100;
      return `${pct}%{${render(color)}}`;
    })
    .join('');
  return `@keyframes ${name}{${body}}`;
}

/** A short, CSS-safe name for one palette (keyframes are per palette). */
export function paletteKey(colors: readonly string[]): string {
  return colors.map((color) => color.replace('#', '').toLowerCase()).join('');
}

// ── Strobe ──────────────────────────────────────────────────────────────────

/** How long one flash stays lit (ms): short, and always well under the gap. */
export function strobeFlashMs(strobe: Pick<SafeStrobe, 'periodMs'>): number {
  return Math.max(40, Math.min(90, Math.floor(gapMs(strobe.periodMs) / 4)));
}

function gapMs(periodMs: number): number {
  return Math.max(STROBE_MIN_GAP_MS, Number.isFinite(periodMs) ? periodMs : STROBE_MIN_GAP_MS);
}

/**
 * The strobe's flash scheduler. `tryFlash(now)` says whether a flash may
 * start at `now`: only when at least the strobe's period, and never less than
 * STROBE_MIN_GAP_MS, has passed since the last flash onset. A timer that
 * fires early, a clock that jumps back, two timers racing: none of them can
 * make two onsets closer than STROBE_MIN_GAP_MS. Changing the period keeps
 * the last onset, so new settings never let a flash through early.
 */
export class StrobeGate {
  private last = Number.NEGATIVE_INFINITY;
  private period: number;

  constructor(periodMs: number) {
    this.period = gapMs(periodMs);
  }

  get periodMs(): number {
    return this.period;
  }

  /** A new period (never under STROBE_MIN_GAP_MS); the last onset stays. */
  setPeriod(periodMs: number): void {
    this.period = gapMs(periodMs);
  }

  /** When the next flash may start. */
  nextAt(): number {
    return this.last + this.period;
  }

  /** Whether a flash may start at `now`, without taking it. */
  canFlash(now: number): boolean {
    if (!Number.isFinite(now)) return false;
    // A clock that went backwards waits until it is past the last onset again.
    if (now < this.last) return false;
    return now - this.last >= this.period;
  }

  tryFlash(now: number): boolean {
    if (!this.canFlash(now)) return false;
    this.last = now;
    return true;
  }

  reset(): void {
    this.last = Number.NEGATIVE_INFINITY;
  }
}

/**
 * One gate for every strobe on the page. A strobe that restarts (new
 * settings) or mounts again (a new preview) starts with a fresh gate of its
 * own, but this one remembers the page's last flash, so no two onsets
 * anywhere on the page are ever closer than STROBE_MIN_GAP_MS.
 */
export const pageStrobeGate = new StrobeGate(STROBE_MIN_GAP_MS);

/** A strobe's timer tick: flash only when both its own gate and the page's allow it. */
export function strobeTick(
  gate: StrobeGate,
  now: number,
  page: StrobeGate = pageStrobeGate,
): boolean {
  if (!gate.canFlash(now) || !page.canFlash(now)) return false;
  gate.tryFlash(now);
  page.tryFlash(now);
  return true;
}

/**
 * The flash onsets a strobe makes over `durationMs` when its timer ticks
 * every `tickMs` (with optional jitter per tick), through StrobeGate. Used by
 * the tests and the dev preview to show the gap always holds.
 */
export function strobeOnsets(
  strobe: Pick<SafeStrobe, 'periodMs'>,
  durationMs: number,
  tickMs = 16,
  jitter: (tick: number) => number = () => 0,
): number[] {
  const gate = new StrobeGate(strobe.periodMs);
  const onsets: number[] = [];
  const step = Math.max(1, tickMs);
  for (let tick = 0, t = 0; t <= durationMs; tick += 1, t = tick * step) {
    const now = t + jitter(tick);
    if (gate.tryFlash(now)) onsets.push(now);
  }
  return onsets;
}

// ── The plan the renderer draws ─────────────────────────────────────────────

export interface LightsPlan {
  coverage: LightCoverage;
  colors: string[];
  /** Base opacity of every light layer (0 to LIGHT_MAX_OPACITY). */
  opacity: number;
  colorCycle: { periodMs: number } | null;
  edgeGlow: { periodMs: number } | null;
  beams: { count: number; sweepMs: number; periodMs: number } | null;
  spotlights: { count: number; lapMs: number; periodMs: number } | null;
  /** Null unless it's switched on, allowed here, and motion isn't reduced. */
  strobe: (SafeStrobe & { flashMs: number }) | null;
  confetti: { particles: number } | null;
  sparkles: { count: number; twinkleMs: number } | null;
}

export interface LightsPlanOptions {
  /** The dashboard preview passes false until the streamer confirms. */
  strobeAllowed?: boolean;
  /** "Reduce motion in preview": no strobe, nothing moves, colours still blend slowly. */
  reduceMotion?: boolean;
}

function isLightEffect(value: unknown): value is LightEffect {
  return (LIGHT_EFFECTS as readonly unknown[]).includes(value);
}

/**
 * What the lights draw for a party's settings. Every speed and strength
 * passes through the limits above, and the strobe through safeStrobe and a
 * StrobeGate period of at least STROBE_MIN_GAP_MS.
 */
export function lightsPlan(lights: LightsInput, options: LightsPlanOptions = {}): LightsPlan {
  const effects = new Set((lights.effects ?? []).filter(isLightEffect));
  const coverage: LightCoverage = lights.coverage === 'full' ? 'full' : 'edges';
  const speed = lightSpeed(lights.speed);
  const reduce = options.reduceMotion === true;
  const colors = lightColors(lights.palette);
  const cycle = colorCyclePeriodMs(speed, colors.length);
  // Reduced motion: colours still change, but slowly.
  const calmCycle = reduce ? Math.max(cycle, 8_000) : cycle;
  const safe = safeStrobe(lights.strobe, coverage);
  const strobeOn =
    effects.has('strobe') && safe.enabled && options.strobeAllowed === true && !reduce;
  // Colours changing too: the strobe slows so the two together stay at 3 a second or fewer.
  const colorChanging =
    effects.has('colorCycle') ||
    effects.has('edgeGlow') ||
    effects.has('beams') ||
    effects.has('spotlights');
  const strobe =
    colorChanging && safe.hz > STROBE_WITH_COLOR_MAX_HZ
      ? {
          ...safe,
          hz: STROBE_WITH_COLOR_MAX_HZ,
          periodMs: Math.max(safe.periodMs, Math.ceil(1000 / STROBE_WITH_COLOR_MAX_HZ)),
        }
      : safe;
  return {
    coverage,
    colors,
    opacity: lightOpacity(lights.intensity),
    colorCycle: effects.has('colorCycle') ? { periodMs: calmCycle } : null,
    edgeGlow: effects.has('edgeGlow') ? { periodMs: calmCycle } : null,
    beams: effects.has('beams')
      ? {
          count: beamCount(lights.intensity),
          sweepMs: reduce ? 0 : beamSweepMs(speed),
          periodMs: calmCycle,
        }
      : null,
    spotlights: effects.has('spotlights')
      ? {
          count: spotlightCount(lights.intensity),
          lapMs: reduce ? 0 : spotlightLapMs(speed),
          periodMs: calmCycle,
        }
      : null,
    strobe: strobeOn ? { ...strobe, flashMs: strobeFlashMs(strobe) } : null,
    confetti:
      effects.has('confetti') && !reduce
        ? { particles: confettiParticles(lights.intensity, coverage) }
        : null,
    sparkles: effects.has('sparkles')
      ? {
          count: coverage === 'full' ? 48 : 32,
          twinkleMs: reduce ? 0 : Math.round(3_200 - ((speed - 1) * 1_600) / 9),
        }
      : null,
  };
}
