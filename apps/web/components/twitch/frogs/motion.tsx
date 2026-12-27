'use client';

import { createContext, useContext, type CSSProperties, type ReactNode } from 'react';

/**
 * How everything in the frog box moves: CSS keyframes, each with its own start
 * time on one shared clock, so a scene is just "this at 0.9 s, that at 4 s".
 *
 * The animation goes in the variable `--a` and one class plays it with
 * `!important`, which is what beats the site's reduced-motion rule
 * (globals.css): on the overlay the motion is for the viewers, not for the
 * streamer's own Windows setting.
 *
 * Keyframes use only transform and opacity (no `scale` or `rotate` properties,
 * no `linear()`), so OBS's older browser plays them too.
 */

export interface Move {
  name: string;
  ms: number;
  /** When it starts, in ms after the scene does. */
  at?: number;
  ease?: string;
  /** How often; Infinity loops. */
  times?: number;
  /**
   * What holds outside its own time. Several moves on one thing need 'none':
   * the last one's 'both' would hold its first frame over the earlier ones.
   */
  fill?: 'both' | 'none';
}

interface FrogClock {
  /** Frozen at this many ms into the scene (storyboards); null plays. */
  frozenAt: number | null;
  /** Nothing moves: drawings in a grid. */
  still: boolean;
}

const Clock = createContext<FrogClock>({ frozenAt: null, still: false });

export function FrogClockProvider({
  frozenAt = null,
  still = false,
  children,
}: Partial<FrogClock> & { children: ReactNode }) {
  return <Clock.Provider value={{ frozenAt, still }}>{children}</Clock.Provider>;
}

function useMoves(moves: Move | readonly Move[] | null | undefined): CSSProperties {
  const { frozenAt, still } = useContext(Clock);
  const list = moves ? ([] as Move[]).concat(moves as Move | Move[]) : [];
  const value =
    still || list.length === 0
      ? 'none'
      : list
          .map(({ name, ms, at = 0, ease = 'ease-out', times = 1, fill = 'both' }) => {
            const count = times === Infinity ? 'infinite' : times;
            return `${name} ${ms}ms ${ease} ${at - (frozenAt ?? 0)}ms ${count} ${fill}`;
          })
          .join(',');
  return { '--a': value, '--p': frozenAt === null ? 'running' : 'paused' } as CSSProperties;
}

interface MoveProps {
  moves?: Move | readonly Move[] | null;
  style?: CSSProperties;
  children?: ReactNode;
}

/** A div that moves. */
export function MoveBox({ moves, style, children }: MoveProps) {
  return (
    <div className="fb-m" style={{ ...style, ...useMoves(moves) }}>
      {children}
    </div>
  );
}

/** A part of a drawing that moves; `origin` is a point of the part's own box. */
export function MovePart({
  moves,
  origin = '50% 50%',
  children,
}: Omit<MoveProps, 'style'> & { origin?: string }) {
  return (
    <g
      className="fb-m"
      style={{ transformBox: 'fill-box', transformOrigin: origin, ...useMoves(moves) }}
    >
      {children}
    </g>
  );
}

const KEYFRAMES = `
.fb-m{animation:var(--a)!important;animation-play-state:var(--p)!important}
@keyframes fb-drop{0%{transform:translateY(-130%) rotate(-5deg);opacity:0}25%{opacity:1}58%{transform:translateY(0) scale(1.12,.84)}74%{transform:translateY(-9%) scale(.96,1.05)}88%{transform:none}94%{transform:scale(1.03,.97)}100%{transform:none;opacity:1}}
@keyframes fb-rattle{0%,100%{transform:none}14%{transform:rotate(-5deg) translateX(-2%)}30%{transform:rotate(5deg) translateX(2%)}46%{transform:rotate(-4deg)}62%{transform:rotate(3.5deg) translateY(-3%)}80%{transform:rotate(-1.5deg)}}
@keyframes fb-squash{0%{transform:none}60%{transform:scale(1.1,.82)}100%{transform:scale(1.13,.78)}}
@keyframes fb-lid-peek{0%,100%{transform:none}25%,78%{transform:translateY(-15%) rotate(-3deg)}}
@keyframes fb-lid-off{0%{transform:none;opacity:1}40%{transform:translate(30%,-190%) rotate(48deg);opacity:1}100%{transform:translate(105%,-120%) rotate(170deg);opacity:0}}
@keyframes fb-eyes{0%,100%{transform:translateY(24%)}25%,78%{transform:none}}
@keyframes fb-box-gone{0%{transform:none;opacity:1}35%{transform:scale(.9,1.16)}75%{opacity:1}100%{transform:scale(.2,.1);opacity:0}}
@keyframes fb-leap{0%{transform:translateY(10%) scale(.25,.3);opacity:0;animation-timing-function:cubic-bezier(.2,.7,.4,1)}8%{opacity:1}45%{transform:translateY(-34%) scale(.92,1.1);animation-timing-function:cubic-bezier(.6,0,.8,.4)}72%{transform:translateY(0) scale(1.14,.82)}86%{transform:translateY(-4%) scale(.97,1.05)}100%{transform:none;opacity:1}}
@keyframes fb-pop{0%{transform:scale(0) rotate(-14deg);opacity:0}55%{transform:scale(1.1) rotate(3deg);opacity:1}78%{transform:scale(.97)}100%{transform:none;opacity:1}}
@keyframes fb-rise{0%{transform:translateY(60%) scale(.8);opacity:0}60%{transform:translateY(-5%) scale(1.03);opacity:1}100%{transform:none;opacity:1}}
@keyframes fb-stamp{0%{transform:scale(2.2) rotate(-24deg);opacity:0}60%{transform:scale(.92) rotate(-7deg);opacity:1}100%{transform:rotate(-8deg);opacity:1}}
@keyframes fb-leave{0%{transform:none;opacity:1}30%{transform:translateY(-2%) scale(1.02);opacity:1}100%{transform:translateY(16%) scale(.82);opacity:0}}
@keyframes fb-hide{from{opacity:1}to{opacity:0}}
@keyframes fb-show{from{opacity:0}to{opacity:1}}
@keyframes fb-turn{from{transform:rotate(0)}to{transform:rotate(360deg)}}
@keyframes fb-ring{0%{transform:scale(.55);opacity:0}20%{opacity:.9}100%{transform:scale(1.25);opacity:0}}
@keyframes fb-fly{0%{transform:translate(0,0) scale(.4);opacity:0}8%{opacity:1}45%{transform:translate(var(--x),var(--y)) rotate(var(--r)) scale(1);opacity:1}100%{transform:translate(var(--x2),var(--y2)) rotate(var(--r2)) scale(.8);opacity:0}}
@keyframes fb-copy-in{0%{transform:translate(var(--x),40%) scale(.5);opacity:0}30%{opacity:1}55%{transform:translate(0,-26%) scale(1,1.06)}82%{transform:scale(1.08,.9)}100%{transform:none;opacity:1}}
@keyframes fb-copy-join{0%{transform:none;opacity:1}40%{transform:translate(0,-22%) scale(.95)}90%{opacity:1}100%{transform:translate(var(--j),-10%) scale(.35) rotate(var(--r));opacity:0}}
@keyframes fb-flash{0%{transform:scale(0);opacity:0}45%{transform:scale(1);opacity:1}100%{transform:scale(1.18);opacity:0}}
@keyframes fb-twinkle{0%,100%{transform:scale(0) rotate(-20deg);opacity:0}45%,60%{transform:scale(1);opacity:1}}
@keyframes fb-gleam{0%,55%{transform:translateX(-160%)}90%,100%{transform:translateX(160%)}}
@keyframes fb-blink{0%,93%,100%{transform:none}96.5%{transform:scaleY(.08)}}
@keyframes fb-breathe{0%,100%{transform:none}50%{transform:scale(1.015,1.03)}}
@keyframes fb-bob{0%,100%{transform:none}50%{transform:translateY(-5%)}}
@keyframes fb-sway{0%,100%{transform:rotate(-3deg)}50%{transform:rotate(3deg)}}
@keyframes fb-wave{0%,60%,100%{transform:none}70%,90%{transform:rotate(-16deg)}80%{transform:rotate(8deg)}}
@keyframes fb-bubble{0%,100%{transform:scale(.35)}55%{transform:scale(1)}}
@keyframes fb-drip{0%,70%,100%{transform:none}78%{transform:scale(1.2,.75)}88%{transform:translateY(-45%) scale(.9,1.15)}}
@keyframes fb-cell{0%{transform:scale(.4);opacity:0}65%{transform:scale(1.06);opacity:1}100%{transform:none;opacity:1}}
`;

/** The keyframes, once per page. */
export function FrogBoxStyles() {
  return <style>{KEYFRAMES}</style>;
}
