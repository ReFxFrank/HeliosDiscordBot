import type { ReactNode, Ref } from 'react';
import { Art } from '../art';

/** The river seen from above, with its bank on the right: what the queue floats on. */
export function River({ children, ref }: { children: ReactNode; ref?: Ref<HTMLElement> }) {
  return (
    <section className="river" data-water-zone aria-label="Waiting for approval" ref={ref}>
      <canvas data-water="day" aria-hidden />
      <svg className="bank" viewBox="0 0 400 680" preserveAspectRatio="none" aria-hidden>
        <path
          d="M70 -6 C20 70 96 150 62 240 C30 330 92 420 54 510 C30 580 70 630 60 690 H420 V-6 Z"
          fill="#f3e6cf"
          stroke="#4a2c24"
          strokeWidth="4"
          vectorEffect="non-scaling-stroke"
        />
        <path
          d="M112 -6 C70 80 136 160 104 250 C76 330 132 420 98 510 C76 580 112 630 104 690"
          fill="none"
          stroke="#e4d3b8"
          strokeWidth="5"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <span className="weeds" aria-hidden>
        <Art n="reeds" />
      </span>
      <div className="d-wrap river-in">{children}</div>
    </section>
  );
}

/** The pad's still outline behind the card. */
export const PadOutline = () => (
  <circle
    className="gone"
    cx="300"
    cy="300"
    r="284"
    fill="#bcd6a6"
    stroke="#4a2c24"
    strokeOpacity="0.26"
    strokeWidth="5"
  />
);

/** The frog on the bank, whose tongue takes an approved message. */
export const Snapper = () => (
  <span className="snapper" aria-hidden>
    <Art n="frog" className="snap-frog" />
  </span>
);
