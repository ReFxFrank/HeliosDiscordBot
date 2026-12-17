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

export function ConfettiCanvas({
  colors,
  particles,
  mode,
  active = true,
  playKey,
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
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeRef = useRef(active);
  activeRef.current = active;
  const palette = colors.length > 0 ? colors.join(',') : '#FFFFFF';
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
    const make = (burst: boolean): Piece => {
      const s = scale();
      const color = colorList[Math.floor(Math.random() * colorList.length)] ?? '#FFFFFF';
      if (burst) {
        const angle = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 0.9;
        const speed = (0.7 + Math.random() * 0.6) * height;
        return {
          x: width / 2 + (Math.random() - 0.5) * width * 0.1,
          y: height * 0.55,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          size: (8 + Math.random() * 10) * s,
          angle: Math.random() * Math.PI,
          spin: (Math.random() - 0.5) * 12,
          wobble: Math.random() * Math.PI * 2,
          color,
          round: Math.random() < 0.3,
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
        if (p.round) {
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
    frame = requestAnimationFrame(step);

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
      if (frame) cancelAnimationFrame(frame);
      if (restart) clearInterval(restart);
      observer?.disconnect();
    };
  }, [count, mode, palette, playKey]);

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
