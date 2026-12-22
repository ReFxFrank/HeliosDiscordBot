'use client';

import { useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Art } from '../art';
import { pond } from '../pond';
import { PlayerHead } from './player-head';

export interface Donor {
  name: string;
  uuid: string | null;
  /** "640" */
  amount: string;
  /** Which bars of the vault are theirs: from (included) to (not). */
  bars: [number, number];
}

const TONES = ['#8dbb73', '#e9a595', '#f3c969'];

/** The goal's vault, filled bar by bar, beside the facts and the people who gave. */
export function Vault({
  name,
  itemName,
  target,
  shown,
  valueText,
  bars,
  filled,
  donors,
  note,
  children,
}: {
  name: string;
  itemName: string;
  target: number;
  shown: number;
  valueText: string;
  /** How many bars the whole goal is drawn as, and how many are in. */
  bars: number;
  filled: number;
  donors: Donor[];
  /** What one bar stands for. */
  note: string;
  /** The goal's name, numbers and rewards. */
  children: ReactNode;
}) {
  const [on, setOn] = useState<number | null>(null);
  const pile = useRef<HTMLDivElement>(null);
  const chosen = on === null ? undefined : donors[on];

  function pick(i: number) {
    const next = on === i ? null : i;
    setOn(next);
    const [from, to] = donors[i]?.bars ?? [0, 0];
    const theirs = [...(pile.current?.children ?? [])].slice(from, to);
    if (next === null || !theirs.length || pond.still()) return;
    pond.gsap?.fromTo(
      theirs,
      { y: 0 },
      {
        y: -9,
        duration: 0.14,
        yoyo: true,
        repeat: 1,
        ease: 'power2.out',
        stagger: { amount: 0.3 },
        clearProps: 'transform',
      },
    );
  }

  return (
    <div className="mc-goal">
      <div>
        {children}
        {donors.length > 0 && (
          <>
            <h3 id="mc-donors">Top donors</h3>
            <ol className="mc-give" aria-labelledby="mc-donors">
              {donors.map((d, i) => (
                <li key={d.name}>
                  <button
                    type="button"
                    style={{ '--g': TONES[i % TONES.length] } as CSSProperties}
                    aria-pressed={on === i}
                    onClick={() => pick(i)}
                  >
                    <PlayerHead uuid={d.uuid} size={32} />
                    <span>{d.name}</span>
                    <span className="num">{d.amount}</span>
                  </button>
                </li>
              ))}
            </ol>
          </>
        )}
      </div>
      <div>
        <div className="mc-room">
          <span className="mc-guard" aria-hidden="true">
            <Art n="peek" wear="crown" />
          </span>
          <div
            className="mc-vault"
            role="progressbar"
            aria-label={name}
            aria-valuemin={0}
            aria-valuemax={target}
            aria-valuenow={shown}
            aria-valuetext={valueText}
          >
            <div className="mc-pile" ref={pile}>
              {Array.from({ length: bars }, (_, i) => {
                const theirs = chosen && i >= chosen.bars[0] && i < chosen.bars[1];
                const tone = i >= filled ? 'x' : theirs ? ((on ?? 0) % TONES.length) + 1 : 0;
                return (
                  <i
                    key={i}
                    data-i={tone}
                    data-in={i < filled ? 'drop' : undefined}
                    style={{ '--d': `${(0.2 + i * 0.007).toFixed(3)}s` } as CSSProperties}
                  />
                );
              })}
            </div>
          </div>
          <span className="mc-door" aria-hidden="true" data-in="grow">
            <svg viewBox="0 0 92 340" preserveAspectRatio="none">
              <path
                d="M18 6 H58 C84 40 90 100 90 170 C90 240 84 300 58 334 H18 Z"
                fill="#8b7d74"
                stroke="#2b1a15"
                strokeWidth="5"
                strokeLinejoin="round"
              />
              <ellipse
                cx="22"
                cy="170"
                rx="20"
                ry="165"
                fill="#c4b7ad"
                stroke="#2b1a15"
                strokeWidth="5"
              />
              <ellipse
                cx="22"
                cy="170"
                rx="10"
                ry="92"
                fill="#a89a90"
                stroke="#2b1a15"
                strokeWidth="4"
              />
              <path
                d="M70 96 h16 M72 170 h18 M70 244 h16"
                stroke="#2b1a15"
                strokeWidth="12"
                strokeLinecap="round"
              />
            </svg>
          </span>
        </div>
        <p className="mc-cap" role="status">
          {chosen ? `${chosen.name} gave ${chosen.amount} × ${itemName}.` : note}
        </p>
      </div>
    </div>
  );
}
