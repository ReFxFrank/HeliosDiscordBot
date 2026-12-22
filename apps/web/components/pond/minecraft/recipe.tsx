'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Check } from 'lucide-react';
import { Art } from '../art';
import { pond } from '../pond';

/** Where this browser remembers which steps are ticked. */
const KEY = 'minecraft-join-steps';

export interface Step {
  title: string;
  /** What the tick says once the step is done. */
  done: string;
  art: ReactNode;
  text: ReactNode;
}

/**
 * The three steps to join, each with a tick of the visitor's own. The ticks
 * stay in this browser only; nothing is checked against the server.
 */
export function Recipe({ steps }: { steps: Step[] }) {
  const [ticked, setTicked] = useState<boolean[]>([]);
  const out = useRef<HTMLLIElement>(null);
  const count = steps.filter((_, i) => ticked[i]).length;
  const ready = count === steps.length;

  useEffect(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
      if (Array.isArray(saved)) setTicked(saved.map((v) => v === true));
    } catch {
      // No storage, or something else under the key: start with nothing ticked.
    }
  }, []);

  function tick(i: number) {
    const next = steps.map((_, k) => (k === i ? !ticked[k] : Boolean(ticked[k])));
    setTicked(next);
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      // Private browsing: the ticks simply last as long as the page.
    }
    if (next.every(Boolean)) {
      const box = out.current;
      pond.celebrate(box?.closest('section') ?? null, box, { n: 44, spread: 380, up: 420 });
      pond.hop(box?.querySelector('.art') ?? null, { h: 30 });
    }
  }

  return (
    <ol className="mc-recipe">
      {steps.map((step, i) => (
        <li key={step.title} className="mc-slot" data-in="rise">
          {step.art}
          <h3>{step.title}</h3>
          <p>{step.text}</p>
          <button
            type="button"
            className="mc-tick"
            aria-pressed={Boolean(ticked[i])}
            onClick={() => tick(i)}
          >
            <span aria-hidden>
              <Check aria-hidden className="i" size={20} />
            </span>
            {ticked[i] ? step.done : 'Tick when done'}
            <span className="sr">: {step.title}</span>
          </button>
        </li>
      ))}
      <li className="mc-arrow" aria-hidden="true">
        <svg width="40" height="44" viewBox="0 0 40 44">
          <path
            d="M3 15 H20 V4 L37 22 L20 40 V29 H3 Z"
            fill="#e0b487"
            stroke="#2b1a15"
            strokeWidth="5"
            strokeLinejoin="round"
          />
        </svg>
      </li>
      <li className="mc-out" data-ready={ready} ref={out}>
        <Art n="frog" mood="happy" />
        <span role="status">
          {ready ? 'All done. See you in there!' : `${count} of ${steps.length} done`}
        </span>
      </li>
    </ol>
  );
}
