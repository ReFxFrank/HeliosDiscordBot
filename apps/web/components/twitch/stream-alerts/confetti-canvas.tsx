'use client';

import { useEffect, useRef } from 'react';
import { LIGHT_CONFETTI_MAX_PARTICLES } from '@refx/shared';

/**
 * Confetti on one canvas, for an alert's "Confetti" extra (one burst) and the
 * Raid Party's lights (a steady fall). Capped at LIGHT_CONFETTI_MAX_PARTICLES,
 * drawn at one device pixel per CSS pixel to keep OBS light, and the
 * animation frame loop stops as soon as the last piece has fallen.
 */

interface Piece {
  x: number;
  y: number;
  /** Pixels per second. */
  vx: number;
  vy: number;
  size: number;
  angle: number;
  /** Radians per second. */
  spin: number;
  wobble: number;
  color: string;
  round: boolean;
  /** Which of the pond's shapes it is (null: a bit of paper). */
  shape: number | null;
}

// Speeds are in canvas heights per second, so any canvas size moves alike.
// A burst pops up about 40 % of the height, then pieces flutter down at
// their falling speed (paper doesn't keep speeding up): about 4 s from top
// to bottom. Rain falls at about the same pace.
const BURST_GRAVITY = 1.2;
const RAIN_GRAVITY = 0.15;
const FALL_SPEED = 0.22;
/** How fast sideways speed dies away (per second). */
const AIR = 1.5;

/** The pond's own confetti, about 20 across: a leaf, a star and a blossom. */
const POND_SHAPES = [
  'M0 -11 C9 -5 9 6 0 11 C-9 6 -9 -5 0 -11 Z',
  'M0 -10 L2.9 -3.6 L9.9 -2.8 L4.7 2 L6.1 8.9 L0 5.4 L-6.1 8.9 L-4.7 2 L-9.9 -2.8 L-2.9 -3.6 Z',
  'M0 -11 a4.8 4.8 0 1 0 .01 0 Z M5.9 -6.72 a4.8 4.8 0 1 0 .01 0 Z M3.64 .22 a4.8 4.8 0 1 0 .01 0 Z M-3.64 .22 a4.8 4.8 0 1 0 .01 0 Z M-5.9 -6.72 a4.8 4.8 0 1 0 .01 0 Z',
];
const POND_OUTLINE = '#4A2C24';

export function ConfettiCanvas({
  colors,
  particles,
  mode,
  active = true,
  playKey,
  shapes = 'paper',
  origin,
  delayMs = 0,
}: {
  colors: readonly string[];
  /** Pieces at once (burst: in total). */
  particles: number;
  /** "burst": one pop from the middle. "rain": a steady fall from the top while active. */
  mode: 'burst' | 'rain';
  /** Rain stops adding pieces when false (the ones in the air still fall). */
  active?: boolean;
  /** A new value starts a new burst. */
  playKey?: string | number;
  /** Bits of paper, or the pond's outlined leaves, stars and blossoms. */
  shapes?: 'paper' | 'pond';
  /** Where a burst pops, 0 to 1 across and down (just under the middle if left out). */
  origin?: { x: number; y: number };
  /** Wait this long before a burst. */
  delayMs?: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeRef = useRef(active);
  activeRef.current = active;
  const palette = colors.length > 0 ? colors.join(',') : '#FFFFFF';
  const popX = origin?.x ?? 0.5;
  const popY = origin?.y ?? 0.55;
  const count = Math.max(0, Math.min(LIGHT_CONFETTI_MAX_PARTICLES, Math.round(particles)));

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || count === 0) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const colorList = palette.split(',');
    let width = 0;
    let height = 0;
    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      width = Math.max(1, Math.round(rect.width));
      height = Math.max(1, Math.round(rect.height));
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
    };
    resize();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(resize);
    observer?.observe(canvas);

    const scale = () => height / 1080;
    const pond = shapes === 'pond' ? POND_SHAPES.map((path) => new Path2D(path)) : [];
    const shapeOf = () => (pond.length > 0 ? Math.floor(Math.random() * pond.length) : null);
    const make = (burst: boolean): Piece => {
      const s = scale();
      const color = colorList[Math.floor(Math.random() * colorList.length)] ?? '#FFFFFF';
      if (burst) {
        const angle = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 0.9;
        const speed = (0.7 + Math.random() * 0.6) * height;
        return {
          x: width * popX + (Math.random() - 0.5) * width * 0.1,
          y: height * popY,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          size: (8 + Math.random() * 10) * s,
          angle: Math.random() * Math.PI,
          spin: (Math.random() - 0.5) * 12,
          wobble: Math.random() * Math.PI * 2,
          color,
          round: Math.random() < 0.3,
          shape: shapeOf(),
        };
      }
      return {
        x: Math.random() * width,
        y: -20 * s - Math.random() * height * 0.2,
        vx: (Math.random() - 0.5) * height * 0.08,
        vy: (0.1 + Math.random() * 0.1) * height,
        size: (8 + Math.random() * 10) * s,
        angle: Math.random() * Math.PI,
        spin: (Math.random() - 0.5) * 8,
        wobble: Math.random() * Math.PI * 2,
        color,
        round: Math.random() < 0.3,
        shape: shapeOf(),
      };
    };

    let pieces: Piece[] = [];
    if (mode === 'burst') pieces = Array.from({ length: count }, () => make(true));
    let frame = 0;
    let last = performance.now();
    let spawnDebt = 0;

    const step = (now: number) => {
      const dt = Math.min(50, now - last);
      last = now;
      if (mode === 'rain' && activeRef.current) {
        // About a screen's worth of pieces every 5 s, never over the cap.
        spawnDebt += (count / 5000) * dt;
        while (spawnDebt >= 1 && pieces.length < count) {
          pieces.push(make(false));
          spawnDebt -= 1;
        }
        if (pieces.length >= count) spawnDebt = 0;
      }
      ctx.clearRect(0, 0, width, height);
      const sec = dt / 1000;
      const g = (mode === 'rain' ? RAIN_GRAVITY : BURST_GRAVITY) * height;
      const fall = FALL_SPEED * height;
      const air = Math.exp(-AIR * sec);
      const kept: Piece[] = [];
      for (const p of pieces) {
        p.vx *= air;
        p.vy = Math.min(fall, p.vy + g * sec);
        p.wobble += sec * 6;
        p.x += (p.vx + Math.sin(p.wobble) * height * 0.04) * sec;
        p.y += p.vy * sec;
        p.angle += p.spin * sec;
        if (p.y - p.size > height) continue;
        kept.push(p);
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.angle);
        ctx.fillStyle = p.color;
        const shape = p.shape === null ? undefined : pond[p.shape];
        if (shape) {
          // A leaf turning over as it falls, with the same outline as every sticker.
          const size = p.size / 8;
          const turn = Math.cos(p.wobble * 0.5);
          ctx.scale(size * (turn < 0 ? -1 : 1) * Math.max(0.25, Math.abs(turn)), size);
          ctx.lineWidth = 3.2;
          ctx.lineJoin = 'round';
          ctx.strokeStyle = POND_OUTLINE;
          ctx.stroke(shape);
          ctx.fill(shape);
        } else if (p.round) {
          ctx.beginPath();
          ctx.arc(0, 0, p.size * 0.4, 0, Math.PI * 2);
          ctx.fill();
        } else {
          // Flat paper turning over: the height swings with the wobble.
          ctx.fillRect(
            -p.size / 2,
            (-p.size * 0.3 * Math.cos(p.wobble)) / 2,
            p.size,
            p.size * 0.3 * Math.abs(Math.cos(p.wobble)) + 1,
          );
        }
        ctx.restore();
      }
      pieces = kept;
      if (pieces.length > 0 || (mode === 'rain' && activeRef.current)) {
        frame = requestAnimationFrame(step);
      } else {
        ctx.clearRect(0, 0, width, height);
        frame = 0;
      }
    };
    const begin = () => {
      last = performance.now();
      frame = requestAnimationFrame(step);
    };
    const wait = delayMs > 0 ? setTimeout(begin, delayMs) : null;
    if (wait === null) begin();

    // Rain switched back on after it stopped: start the loop again.
    const restart =
      mode === 'rain'
        ? setInterval(() => {
            if (frame === 0 && activeRef.current) {
              last = performance.now();
              frame = requestAnimationFrame(step);
            }
          }, 500)
        : null;

    return () => {
      if (wait !== null) clearTimeout(wait);
      if (frame) cancelAnimationFrame(frame);
      if (restart) clearInterval(restart);
      observer?.disconnect();
    };
  }, [count, mode, palette, playKey, shapes, popX, popY, delayMs]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden
      style={{
        position: 'absolute',
        inset: 0,
        width: '100%',
        height: '100%',
        pointerEvents: 'none',
      }}
    />
  );
}
