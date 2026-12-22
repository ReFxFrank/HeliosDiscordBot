'use client';

import {
  createContext,
  useCallback,
  useContext,
  type AnimationEvent,
  type CSSProperties,
  type ReactNode,
} from 'react';

/**
 * Whether animations here must win over the dashboard's global
 * `prefers-reduced-motion` rule (globals.css squashes every animation to
 * 0.001 ms). True on the OBS overlay: the motion is for the viewers, and a
 * streamer whose Windows has animations off would otherwise get frozen,
 * colourless lights. False in previews, where the person looking chose it.
 */
export const ForceMotion = createContext(false);

/**
 * A div with a CSS animation (and transition) that, on the overlay, is set as
 * an inline `!important` so the global reduced-motion rule can't flatten it.
 * In previews it's a plain inline style.
 */
export function Motion({
  animation,
  transition,
  style,
  children,
  onAnimationEnd,
  onAnimationIteration,
}: {
  animation?: string | null;
  transition?: string | null;
  style?: CSSProperties;
  children?: ReactNode;
  onAnimationEnd?: (event: AnimationEvent<HTMLDivElement>) => void;
  /** Each time a repeating animation starts over. */
  onAnimationIteration?: (event: AnimationEvent<HTMLDivElement>) => void;
}) {
  const force = useContext(ForceMotion);
  const ref = useCallback(
    (el: HTMLDivElement | null) => {
      if (!el || !force) return;
      if (animation) el.style.setProperty('animation', animation, 'important');
      else el.style.removeProperty('animation');
      if (transition) el.style.setProperty('transition', transition, 'important');
      else el.style.removeProperty('transition');
    },
    [force, animation, transition],
  );
  const own: CSSProperties = force
    ? {}
    : { animation: animation ?? undefined, transition: transition ?? undefined };
  return (
    <div
      ref={ref}
      style={{ ...style, ...own }}
      onAnimationEnd={onAnimationEnd}
      onAnimationIteration={onAnimationIteration}
    >
      {children}
    </div>
  );
}
