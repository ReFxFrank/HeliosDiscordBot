'use client';

import type { CSSProperties } from 'react';
import { Art } from '../art';
import { useScene } from '../pond';

/** Messages at which the flag reaches the top of its pole. */
const FULL_POLE = 3;

/**
 * The watchtower over the pond. Its flag goes up with the messages waiting for
 * a mod and the bell rings once while there are any. `waiting` is null for
 * anyone who isn't told (no flag at all). Decoration: the card beside it says
 * the number in words.
 */
export function Tower({ waiting }: { waiting: number | null }) {
  const ref = useScene(
    (s, m) => {
      const bell = s.q('.bell');
      if (!s.moving || !bell || !waiting) return;
      const ring = m.gsap
        .timeline({ delay: 1.2 })
        .to(bell, { rotation: 20, svgOrigin: '108 178', duration: 0.12, ease: 'power2.out' })
        .to(bell, { rotation: 0, duration: 1.5, ease: 'elastic.out(1, 0.16)' });
      return () => void ring.kill();
    },
    [waiting],
  );

  return (
    <div className="tower" ref={ref} aria-hidden>
      <svg viewBox="0 0 390 700">
        <g stroke="#4a2c24" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <path d="M110 372 L78 676 M250 372 L282 676" strokeWidth="30" />
          <path d="M100 460 L272 590 M260 460 L88 590" strokeWidth="21" />
          <path d="M110 372 L78 676 M250 372 L282 676" stroke="#b5735c" strokeWidth="18" />
          <path d="M100 460 L272 590 M260 460 L88 590" stroke="#a0624d" strokeWidth="10" />
          <path d="M161 392 V664 M201 392 V664" strokeWidth="16" />
          <path
            d="M161 420 H201 M161 460 H201 M161 500 H201 M161 540 H201 M161 580 H201 M161 620 H201"
            strokeWidth="15"
          />
          <path d="M161 392 V664 M201 392 V664" stroke="#d9a583" strokeWidth="7" />
          <path
            d="M161 420 H201 M161 460 H201 M161 500 H201 M161 540 H201 M161 580 H201 M161 620 H201"
            stroke="#d9a583"
            strokeWidth="6"
          />
          <path d="M322 24 V404" strokeWidth="16" />
          <path d="M322 24 V404" stroke="#d9a583" strokeWidth="7" />
          <circle cx="322" cy="18" r="11" fill="#f3c969" strokeWidth="5" />
          <g stroke="#eff6e4" strokeWidth="4">
            <ellipse cx="78" cy="678" rx="40" ry="11" />
            <ellipse cx="282" cy="678" rx="40" ry="11" />
            <ellipse cx="181" cy="666" rx="36" ry="9" />
          </g>
        </g>
        <path d="M72 180 H288 V350 H72 Z" fill="#7c4a3a" />
        <g stroke="#4a2c24" strokeWidth="6" strokeLinejoin="round">
          <rect x="64" y="158" width="20" height="200" fill="#d9a583" />
          <rect x="276" y="158" width="20" height="200" fill="#d9a583" />
        </g>
      </svg>
      <span className="lookout" data-in="rise" style={{ '--d': '0.2s' } as CSSProperties}>
        <Art n="frog" wear="glasses" mood={waiting === 0 ? 'sleep' : 'awake'} />
      </span>
      <svg viewBox="0 0 390 700">
        <g stroke="#4a2c24" strokeWidth="6" strokeLinejoin="round" strokeLinecap="round">
          <path
            d="M28 172 L166 66 Q180 56 194 66 L332 172 Q300 190 276 172 Q252 190 228 172 Q204 190 180 172 Q156 190 132 172 Q108 190 84 172 Q58 190 28 172 Z"
            fill="#e9a595"
          />
          <path d="M96 140 L168 86" stroke="#f9e3dc" fill="none" />
          <g className="bell">
            <path d="M108 178 V190" fill="none" />
            <path d="M92 216 Q94 190 108 190 Q122 190 124 216 L130 224 H86 Z" fill="#f3c969" />
            <circle cx="108" cy="229" r="5" fill="#d9a63f" />
          </g>
          <rect x="50" y="306" width="260" height="18" rx="9" fill="#d9a583" />
          <path
            d="M92 324 V356 M136 324 V356 M180 324 V356 M224 324 V356 M268 324 V356"
            strokeWidth="16"
          />
          <path
            d="M92 324 V356 M136 324 V356 M180 324 V356 M224 324 V356 M268 324 V356"
            stroke="#d9a583"
            strokeWidth="7"
          />
          <rect x="34" y="354" width="304" height="26" rx="10" fill="#b5735c" />
        </g>
      </svg>
      {waiting !== null && (
        <span
          className="flag"
          style={{ '--up': Math.min(1, waiting / FULL_POLE) } as CSSProperties}
          data-none={waiting === 0}
        >
          <span className="num">{waiting > 99 ? '99+' : waiting}</span>
          <small>waiting</small>
        </span>
      )}
    </div>
  );
}
