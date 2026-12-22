'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { LIGHT_MAX_OPACITY, type RaidPartyPhase } from '@refx/shared';
import {
  BEAM_SWEEP_DEGREES,
  StrobeGate,
  lightsPlan,
  paletteKey,
  paletteKeyframes,
  rgba,
  strobeTick,
  type LightsInput,
} from '../../../lib/stream-alert-lights';
import { seeded, u } from '../../../lib/stream-alert-motion';
import { ConfettiCanvas } from './confetti-canvas';
import { Motion } from './motion-layer';

/**
 * The Raid Party's on-screen lights: colour wash, edge glow, disco beams,
 * spotlights, sparkles, confetti and the strobe, drawn as CSS layers plus
 * one confetti canvas inside a StreamAlertStage. Every speed, strength and
 * flash comes from lightsPlan, which holds the photosensitivity limits; the
 * strobe's flashes also pass its own StrobeGate (kept across new settings)
 * and the page's shared one (kept across restarts and remounts), so no two
 * onsets are ever less than 334 ms apart whatever the timers or props do.
 *
 * Colours blend through the palette with CSS keyframes (linear, no jumps).
 * Nothing runs once the component is gone, and it only exists while a party
 * plays.
 */

/** The vignette that keeps "edges" lights off the middle of the screen (the face cam). */
const EDGE_MASK = 'radial-gradient(ellipse 62% 58% at 50% 50%, transparent 55%, #000 100%)';

const layer: CSSProperties = { position: 'absolute', inset: 0, pointerEvents: 'none' };

/** The strobe: a flat colour layer whose flashes are timed in JS through a StrobeGate. */
function Strobe({
  color,
  intensity,
  periodMs,
  flashMs,
  running,
  mask,
}: {
  color: string;
  intensity: number;
  periodMs: number;
  flashMs: number;
  running: boolean;
  mask?: string;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  // One gate for this strobe's life: new settings change its period but keep
  // its last onset, so a held-down number box can't set off quick flashes.
  const gate = useRef<StrobeGate | null>(null);
  const settings = useRef({ intensity, flashMs });
  useEffect(() => {
    settings.current = { intensity, flashMs };
    if (gate.current) gate.current.setPeriod(periodMs);
    else gate.current = new StrobeGate(periodMs);
  }, [intensity, flashMs, periodMs]);
  useEffect(() => {
    const el = ref.current;
    if (!el || !running) return;
    let off: ReturnType<typeof setTimeout> | null = null;
    const tick = setInterval(() => {
      const own = gate.current;
      if (!own || !strobeTick(own, performance.now())) return;
      const { intensity: strength, flashMs: lit } = settings.current;
      el.style.opacity = String(Math.min(0.6, Math.max(0, strength / 100)));
      if (off) clearTimeout(off);
      off = setTimeout(() => {
        el.style.opacity = '0';
      }, lit);
    }, 25);
    return () => {
      clearInterval(tick);
      if (off) clearTimeout(off);
      el.style.opacity = '0';
    };
  }, [running]);
  return (
    <div
      ref={ref}
      style={{
        ...layer,
        background: color,
        opacity: 0,
        ...(mask ? { WebkitMaskImage: mask, maskImage: mask } : {}),
      }}
    />
  );
}

export function RaidPartyLights({
  lights,
  phase,
  introMs,
  outroMs,
  strobeAllowed = false,
  reduceMotion = false,
  playKey,
  pondConfetti = false,
}: {
  lights: LightsInput;
  phase: RaidPartyPhase;
  /** How long the lights take to fade in and out. */
  introMs: number;
  outroMs: number;
  /** The overlay passes true; the dashboard preview only after the streamer confirms. */
  strobeAllowed?: boolean;
  reduceMotion?: boolean;
  playKey?: string | number;
  /** Confetti as leaves, stars and blossoms instead of paper (the palette's colours stay). */
  pondConfetti?: boolean;
}) {
  const plan = lightsPlan(lights, { strobeAllowed, reduceMotion });
  const key = paletteKey(plan.colors);
  const edges = plan.coverage === 'edges';
  const mask = edges ? EDGE_MASK : undefined;
  const maskStyle: CSSProperties = mask ? { WebkitMaskImage: mask, maskImage: mask } : {};

  // Fade in after the first paint, so the transition runs.
  const [lit, setLit] = useState(false);
  useEffect(() => {
    setLit(false);
    const frame = requestAnimationFrame(() => setLit(true));
    return () => cancelAnimationFrame(frame);
  }, [playKey]);
  const visible = lit && phase !== 'outro';
  const fadeMs = phase === 'outro' ? outroMs : introMs;

  // Colours walk the palette; with reduced motion each layer keeps one colour.
  const colorAnim = (periodMs: number, delayFraction = 0) =>
    reduceMotion
      ? null
      : `sa-lc-${key} ${periodMs}ms linear ${-Math.round(delayFraction * periodMs)}ms infinite`;
  const still = (index: number) => plan.colors[index % plan.colors.length] ?? '#FFFFFF';
  const join = (...parts: (string | null)[]) => parts.filter(Boolean).join(', ') || null;

  const keyframes =
    paletteKeyframes(`sa-lc-${key}`, plan.colors, (c) => `color:${c}`) +
    paletteKeyframes(`sa-lb-${key}`, plan.colors, (c) => `background-color:${c}`);

  const seed = String(playKey ?? 'party');

  return (
    <Motion
      transition={`opacity ${Math.max(0, Math.round(fadeMs))}ms linear`}
      style={{ ...layer, opacity: visible ? 1 : 0 }}
    >
      <style>{keyframes}</style>

      {plan.colorCycle && (
        <Motion
          animation={
            reduceMotion ? null : `sa-lb-${key} ${plan.colorCycle.periodMs}ms linear infinite`
          }
          style={{
            ...layer,
            ...maskStyle,
            mixBlendMode: 'screen',
            opacity: plan.opacity * 0.55,
            backgroundColor: still(0),
          }}
        />
      )}

      {plan.edgeGlow && (
        <Motion
          animation={colorAnim(plan.edgeGlow.periodMs)}
          style={{
            ...layer,
            opacity: plan.opacity,
            color: still(0),
            boxShadow: `inset 0 0 ${u(150)} ${u(36)} currentColor`,
          }}
        />
      )}

      {plan.spotlights && (
        <div style={{ ...layer, ...maskStyle, mixBlendMode: 'screen', opacity: plan.opacity }}>
          {Array.from({ length: plan.spotlights.count }, (_, i) => {
            const count = plan.spotlights!.count;
            const lap = plan.spotlights!.lapMs;
            return (
              <Motion
                key={i}
                animation={join(
                  lap > 0
                    ? `sa-spot ${lap}ms ease-in-out ${-Math.round((i / count) * lap)}ms infinite`
                    : null,
                  colorAnim(plan.spotlights!.periodMs, i / count),
                )}
                style={
                  {
                    position: 'absolute',
                    left: `${12 + seeded(seed, i) * 76}%`,
                    top: `${18 + seeded(seed, i + 20) * 64}%`,
                    width: u(560),
                    height: u(560),
                    marginLeft: u(-280),
                    marginTop: u(-280),
                    borderRadius: '50%',
                    color: still(i),
                    background: 'radial-gradient(circle, currentColor 0%, transparent 68%)',
                    '--sa-spot-x': u(260 + seeded(seed, i + 40) * 200),
                    '--sa-spot-y': u(140 + seeded(seed, i + 60) * 120),
                  } as CSSProperties
                }
              />
            );
          })}
        </div>
      )}

      {plan.beams && (
        <div style={{ ...layer, ...maskStyle, mixBlendMode: 'screen', opacity: plan.opacity }}>
          {Array.from({ length: plan.beams.count }, (_, i) => {
            const total = plan.beams!.count;
            // Spread along the top edge, each resting at its own angle, sweeping out of step.
            const left = total === 1 ? 50 : 4 + (i / (total - 1)) * 92;
            const rest = (left - 50) * -0.9 + (seeded(seed, i + 100) - 0.5) * 20;
            const sweep = plan.beams!.sweepMs;
            return (
              <Motion
                key={i}
                animation={join(
                  sweep > 0
                    ? `sa-beam ${sweep}ms ease-in-out ${-Math.round(seeded(seed, i + 140) * sweep * 2)}ms infinite alternate`
                    : null,
                  colorAnim(plan.beams!.periodMs, i / total),
                )}
                style={
                  {
                    position: 'absolute',
                    left: `${left}%`,
                    top: u(-30),
                    width: u(260),
                    height: u(1500),
                    marginLeft: u(-130),
                    transformOrigin: '50% 0',
                    transform: `rotate(${rest}deg)`,
                    clipPath: 'polygon(46% 0, 54% 0, 100% 100%, 0 100%)',
                    color: still(i),
                    background: 'linear-gradient(to bottom, currentColor 0%, transparent 85%)',
                    '--sa-beam-from': `${rest - BEAM_SWEEP_DEGREES}deg`,
                    '--sa-beam-to': `${rest + BEAM_SWEEP_DEGREES}deg`,
                  } as CSSProperties
                }
              />
            );
          })}
        </div>
      )}

      {plan.sparkles && (
        <div
          style={{
            ...layer,
            ...maskStyle,
            // Small dots, not a layer over the stream: full strength at 100 % intensity.
            opacity: Math.min(1, plan.opacity / LIGHT_MAX_OPACITY),
          }}
        >
          {Array.from({ length: plan.sparkles.count }, (_, i) => {
            const size = 6 + seeded(seed, i + 200) * 10;
            const twinkle = plan.sparkles!.twinkleMs;
            return (
              <Motion
                key={i}
                animation={
                  twinkle > 0
                    ? `sa-twinkle ${twinkle}ms ease-in-out ${-Math.round(seeded(seed, i + 320) * twinkle)}ms infinite`
                    : null
                }
                style={{
                  position: 'absolute',
                  left: `${seeded(seed, i + 240) * 100}%`,
                  top: `${seeded(seed, i + 280) * 100}%`,
                  width: u(size),
                  height: u(size),
                  borderRadius: '50%',
                  background: '#FFFFFF',
                  boxShadow: `0 0 ${u(size * 1.6)} ${u(size * 0.4)} ${rgba(still(i), 0.9)}`,
                  opacity: twinkle > 0 ? undefined : 0.7,
                }}
              />
            );
          })}
        </div>
      )}

      {plan.confetti && (
        <div style={layer}>
          <ConfettiCanvas
            colors={plan.colors}
            particles={plan.confetti.particles}
            mode="rain"
            active={phase !== 'outro'}
            playKey={playKey}
            shapes={pondConfetti ? 'pond' : 'paper'}
          />
        </div>
      )}

      {plan.strobe && (
        <Strobe
          color={plan.strobe.color}
          intensity={plan.strobe.intensity}
          periodMs={plan.strobe.periodMs}
          flashMs={plan.strobe.flashMs}
          // Only in the main part: never while the lights fade in or out.
          running={phase === 'main'}
          mask={mask}
        />
      )}
    </Motion>
  );
}
