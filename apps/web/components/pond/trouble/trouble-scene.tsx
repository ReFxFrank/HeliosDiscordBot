'use client';

import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { Art } from '../art';
import { BigName } from '../big-name';
import { pond, useScene } from '../pond';
import './trouble.css';

/**
 * The pond when a page can't be shown: 'busy' (it couldn't be loaded, so the
 * frogs are queued up on their pads), 'slow' (too many visits, a snail on a
 * log) and 'lost' (no such page, an empty pad). The words are the h1 and one
 * line; children are the way out. The picture is decoration.
 */

type Kind = 'busy' | 'slow' | 'lost';

const spot = (x: number, y: number, w: number) =>
  ({ '--x': `${x}px`, '--y': `${y}px`, '--w': `${w}px` }) as CSSProperties;

export function TroubleScene({
  kind,
  title,
  text,
  alert = false,
  waiting = false,
  children,
}: {
  kind: Kind;
  title: string;
  text: string;
  /** Read out as soon as it shows (it replaced a page). */
  alert?: boolean;
  /** Trying again right now: the line of frogs shuffles up. */
  waiting?: boolean;
  children?: ReactNode;
}) {
  const busy = useRef(waiting);
  const ref = useScene<HTMLElement>(
    (s, m) => {
      const water = s.q('.tr-water');
      if (!s.moving || !water) return;
      if (kind === 'busy') {
        // Somebody at the back leans on the pad in front, and the bump travels up the line.
        const line = s.qa('.boat .push').reverse();
        s.every(water, [2.6, 4.4], () => {
          if (busy.current) return;
          const bump = m.gsap.timeline();
          line.forEach((boat, i) => {
            bump
              .to(boat, { x: 16 - i * 2, duration: 0.2, ease: 'power2.out' }, i * 0.13)
              .to(boat, { x: 0, duration: 0.8, ease: 'elastic.out(1, 0.45)' }, i * 0.13 + 0.2);
          });
        });
      }
      const snail = s.q<SVGGElement>('.snail');
      if (snail) {
        s.loop(
          water,
          m.gsap
            .timeline({ repeat: -1 })
            .to(snail, { x: 150, duration: 19, ease: 'none' })
            .to(snail, { opacity: 0, duration: 0.6 })
            .set(snail, { x: -56 })
            .to(snail, { opacity: 1, duration: 0.6 })
            .to(snail, { x: 0, duration: 7, ease: 'none' }),
        );
        s.loop(
          water,
          m.gsap.to(s.q('.snail .foot'), {
            scaleX: 1.05,
            transformOrigin: '100% 100%',
            duration: 0.7,
            yoyo: true,
            repeat: -1,
            ease: 'sine.inOut',
          }),
        );
      }
    },
    [kind],
  );

  useEffect(() => {
    busy.current = waiting;
    const gsap = pond.gsap;
    if (!waiting || !gsap || pond.still()) return;
    const boats = ref.current?.querySelectorAll('.boat .push') ?? [];
    boats.forEach((boat, i) => {
      gsap
        .timeline({ delay: i * 0.1 })
        .to(boat, { x: 34, duration: 0.5, ease: 'power2.inOut' })
        .to(boat, { x: 0, duration: 0.9, ease: 'elastic.out(1, 0.5)' }, 0.6);
    });
  }, [waiting, ref]);

  return (
    <section className="tr gingham" ref={ref}>
      <svg
        className="tr-hills"
        viewBox="0 0 1440 200"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <path
          d="M0 96C180 20 360 30 560 92S960 140 1160 70 1380 60 1440 84V200H0Z"
          fill="#d3e5c1"
        />
        <path d="M0 150C200 90 380 110 620 150S1080 170 1440 118V200H0Z" fill="#bcd6a5" />
      </svg>
      <div className="tr-water" data-water-zone>
        <canvas data-water="day" aria-hidden="true" />
      </div>
      <span className="tr-reed tr-reed-l" aria-hidden="true">
        <Art n="reeds" h={270} />
      </span>
      <span className="tr-reed tr-reed-r" aria-hidden="true">
        <span>
          <Art n="reeds" h={230} />
        </span>
      </span>
      <div className="tr-say" role={alert ? 'alert' : undefined}>
        <BigName t={title} />
        <p className="d-lead">{text}</p>
        {children && <div className="tr-acts">{children}</div>}
      </div>
      <div className="tr-jam" aria-hidden="true">
        {kind === 'busy' && <Jam />}
        {kind === 'slow' && <Snail />}
        {kind === 'lost' && <Lost />}
      </div>
    </section>
  );
}

/** Everybody waits their turn on the way to the far bank. */
function Jam() {
  return (
    <>
      <span className="boat" style={spot(1010, 104, 218)}>
        <span className="push">
          <span className="bob" data-float="7" data-sway="1.4">
            <Art n="pad" />
            <span className="rider">
              <Art n="frog" mood="awake" />
            </span>
          </span>
        </span>
      </span>
      <span className="boat" style={spot(800, 62, 206)}>
        <span className="push">
          <span className="bob" data-float="6" data-sway="1.2">
            <Art n="pad" />
            <span className="rider">
              <Art n="frog" mood="sleep" />
            </span>
            <span className="zz">
              <Art n="zzz" />
            </span>
          </span>
        </span>
      </span>
      <span className="boat" style={spot(612, 132, 236)}>
        <span className="push">
          <span className="bob" data-float="8" data-sway="1.6">
            <Art n="pad" />
            <span className="rider">
              <Art n="frog" mood="wow" />
            </span>
          </span>
        </span>
      </span>
      <span className="boat" style={spot(402, 70, 206)}>
        <span className="push">
          <span className="bob" data-float="6" data-sway="1.3">
            <Art n="pad" />
            <span className="rider">
              <Art n="frog" mood="happy" wear="crown" />
            </span>
          </span>
        </span>
      </span>
      <span className="boat" style={spot(196, 128, 222)}>
        <span className="push">
          <span className="bob" data-float="7" data-sway="1.4">
            <Art n="pad" />
            <span className="rider">
              <Art n="frog" mood="awake" wear="headphones" />
            </span>
          </span>
        </span>
      </span>
    </>
  );
}

function Snail() {
  return (
    <>
      <span className="tr-snail" data-float="5" data-sway="0.6">
        <svg viewBox="0 0 520 210">
          <g stroke="#4a2c24" strokeWidth="6" strokeLinejoin="round" strokeLinecap="round">
            <path
              d="M34 124 H472 C500 124 508 142 508 158 C508 178 494 194 472 194 H40 C16 194 8 176 8 158 C8 140 16 124 34 124 Z"
              fill="#a8674a"
            />
            <path d="M472 124 C452 132 452 186 472 194" fill="none" />
            <ellipse cx="478" cy="159" rx="14" ry="22" fill="#e8c9a4" />
            <path
              d="M60 146 H180 M230 168 H380 M120 176 H176"
              fill="none"
              stroke="#7a4a35"
              strokeWidth="5"
            />
          </g>
          <g className="snail">
            <g stroke="#4a2c24" strokeWidth="6" strokeLinejoin="round" strokeLinecap="round">
              <path
                className="foot"
                d="M96 124 C96 104 126 102 150 104 L236 104 C258 104 262 86 262 66 C262 48 296 46 298 70 C300 104 284 124 254 124 Z"
                fill="#f3d9c0"
              />
              <path d="M268 54 L262 28 M290 54 L298 28" fill="none" />
              <circle cx="261" cy="24" r="6" fill="#4a2c24" />
              <circle cx="299" cy="24" r="6" fill="#4a2c24" />
              <path d="M112 104 C104 52 146 22 188 30 C230 38 246 76 228 106 Z" fill="#e9a595" />
              <path
                d="M212 98 C222 72 200 48 176 54 C152 60 146 90 168 96 C186 100 194 78 178 74"
                fill="none"
              />
            </g>
            <path
              d="M128 74 C132 58 144 48 156 44"
              fill="none"
              stroke="#fadcd5"
              strokeWidth="6"
              strokeLinecap="round"
            />
            <path
              d="M276 82 C281 87 288 87 292 82"
              fill="none"
              stroke="#4a2c24"
              strokeWidth="4"
              strokeLinecap="round"
            />
          </g>
        </svg>
      </span>
      <span className="boat watcher" style={spot(1010, 112, 230)}>
        <span className="push">
          <span className="bob" data-float="7" data-sway="1.2">
            <Art n="pad" />
            <span className="rider">
              <Art n="frog" mood="awake" wear="nightcap" />
            </span>
          </span>
        </span>
      </span>
    </>
  );
}

function Lost() {
  return (
    <>
      <span className="tr-lost" data-float="9" data-sway="1.6">
        <Art n="pad" />
        <svg className="post" viewBox="0 0 168 150">
          <g stroke="#4a2c24" strokeWidth="6" strokeLinejoin="round">
            <path d="M76 60 H94 V144 H76 Z" fill="#a8674a" />
            <path d="M12 12 H156 V78 H12 Z" fill="#fffaf0" />
          </g>
          <path
            d="M38 44 q8 -14 16 0 t16 0 t16 0 t16 0 t16 0"
            fill="none"
            stroke="#e9a595"
            strokeWidth="7"
            strokeLinecap="round"
          />
        </svg>
      </span>
      <span className="tr-peek">
        <Art n="peek" mood="wow" />
        <svg
          className="tr-rings"
          viewBox="0 0 200 34"
          fill="none"
          stroke="#fffaf0"
          strokeWidth="3.5"
        >
          <ellipse cx="100" cy="17" rx="72" ry="10" />
          <ellipse cx="100" cy="17" rx="97" ry="15" opacity="0.6" />
        </svg>
      </span>
    </>
  );
}
