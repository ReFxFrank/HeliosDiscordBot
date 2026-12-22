'use client';

import { useEffect, useRef, type ComponentProps, type MouseEvent, type RefObject } from 'react';
import type { CelebrateOptions, HopOptions, Scene, SnapOptions, SplashOptions } from './motion';

/**
 * The pond in React. <Pond> goes around a page once (its shell does that) and
 * switches on everything markup asks for with attributes: ripples on buttons,
 * data-float, data-water, .marker, frogs that blink, dialogs that hold the
 * focus. A component with a timeline of its own uses useScene.
 *
 * The motion layer (GSAP) is loaded after the page is up, so pages never wait
 * for it, and everything works without it.
 */

type Motion = typeof import('./motion');
let motion: Motion | null = null;
const load = (): Promise<Motion> =>
  motion ? Promise.resolve(motion) : import('./motion').then((m) => (motion = m));

/** Start something from the motion layer on an element, and stop it when the element goes. */
function useMotion<T extends HTMLElement>(
  ref: RefObject<T | null>,
  start: (m: Motion, el: T) => () => void,
  deps: unknown[],
) {
  useEffect(() => {
    let stop: (() => void) | undefined;
    let gone = false;
    load()
      .then((m) => {
        if (!gone && ref.current) stop = start(m, ref.current);
      })
      .catch(() => undefined); // the file didn't arrive: the page is simply still
    return () => {
      gone = true;
      stop?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- callers list what the scene depends on
  }, deps);
}

/** The root of a page: <Pond className="day"> or <Pond className="night n-app">. */
export function Pond(props: ComponentProps<'div'>) {
  const ref = useRef<HTMLDivElement>(null);
  useMotion(ref, (m, el) => m.mount(el), []);
  return <div {...props} ref={ref} />;
}

/**
 * A component's own motion: put the ref it returns on the element it works in.
 * `run` is called once the motion layer is there, again whenever `deps`
 * change, and what it returns is called when it ends.
 */
export function useScene<T extends HTMLElement = HTMLDivElement>(
  run: (scene: Scene, motion: Motion) => void | (() => void),
  deps: unknown[] = [],
): RefObject<T | null> {
  const ref = useRef<T>(null);
  useMotion(ref, (m, el) => m.scene(el, (s) => run(s, m)), deps);
  return ref;
}

/**
 * The moves, for event handlers. Each one is safe to call at any time: until
 * the motion layer is there, or with reduced motion, what the move leads to
 * (`done`, `then`, `change`) simply happens at once.
 */
export const pond = {
  /** GSAP itself, once it is there. */
  get gsap() {
    return motion?.gsap ?? null;
  },
  still: () => motion?.still() ?? true,
  hop: (el: Element | null, o?: HopOptions) => {
    if (motion) motion.hop(el, o);
    else o?.land?.();
  },
  hopIn: (el: Element | null, delay?: number, from?: number) => void motion?.hopIn(el, delay, from),
  /** The frog's tongue goes out to target; `done` is where the page changes. */
  snap: (root: Element | null, frog: Element | null, target: Element | null, o?: SnapOptions) => {
    if (motion) motion.snap(root, frog, target, o);
    else o?.done?.();
  },
  splash: (root: Element | null, x: number, y: number, o?: SplashOptions) => {
    if (root) motion?.splash(root, x, y, o);
  },
  /** Rings on a data-water canvas, from under the middle of `el`. */
  dropAt: (canvas: Element | null, el: Element | null, size?: number) =>
    void motion?.dropAt(canvas, el, size),
  /** Confetti from the middle of `from`. */
  celebrate: (root: HTMLElement | null, from: Element | null, o?: CelebrateOptions) => {
    if (!motion || !root || !from) return;
    const p = motion.at(root, from);
    motion.celebrate(root, p.x, p.y, o);
  },
  /** Change a list; its rows (with data-flip-id) glide to their new places. */
  resort: (root: Element | null, selector: string, change: () => void) => {
    if (motion) motion.resort(root, selector, change);
    else change();
  },
  /** Something leaves, then `then` takes it out of the state. */
  leave: (
    el: Element | null,
    then: () => void,
    o?: { kind?: 'pop' | 'drop' | 'left' | 'right' },
  ) => {
    if (motion) motion.leave(el, then, o);
    else then();
  },
};

/** The first stop for a keyboard: straight past the menus to the page. */
export function SkipLink() {
  const skip = (event: MouseEvent) => {
    const main = document.querySelector<HTMLElement>('main');
    if (!main) return;
    event.preventDefault();
    main.tabIndex = -1;
    main.style.outline = 'none';
    main.focus({ preventScroll: true });
    main.scrollIntoView({ block: 'start' });
  };
  return (
    <a className="to-page" href="#main" onClick={skip}>
      Skip to the page
    </a>
  );
}
