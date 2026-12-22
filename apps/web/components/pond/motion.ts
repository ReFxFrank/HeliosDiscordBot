import gsap from 'gsap';
import { CustomEase } from 'gsap/CustomEase';
import { DrawSVGPlugin } from 'gsap/DrawSVGPlugin';
import { Flip } from 'gsap/Flip';
import { flushSync } from 'react-dom';
import { keyboard, tabs } from './motion-keys';
import { dropAt, fireflies, water } from './motion-water';

/**
 * The pond's motion layer, on GSAP. Browser only, and loaded after the page is
 * up (pond.tsx imports it), so nothing here can hold a page back: how pieces
 * arrive is plain CSS (pond.css, "Arriving"), and without this file, or with
 * reduced motion, every page is simply still and complete.
 *
 * Four moves, used everywhere:
 *   ripple  something was touched, or is live
 *   hop     something moved from one place to another
 *   float   something is resting on the water
 *   snap    the frog's tongue: caught, saved, approved
 *
 * mount() wires a whole page once (its shell does that). scene() runs one
 * component's own timeline on its element and cleans up after it.
 */

gsap.registerPlugin(CustomEase, DrawSVGPlugin, Flip);
CustomEase.create('pond', 'M0,0 C0.16,1 0.3,1 1,1');
CustomEase.create('water', 'M0,0 C0.3,0 0.2,1 1,1');

export { gsap, Flip, dropAt };

const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
const NS = 'http://www.w3.org/2000/svg';
const COCOA = '#4a2c24';
const rand = gsap.utils.random as (min: number, max: number) => number;

/** The visitor asked for less motion. */
export const still = (): boolean => reduced.matches;
/** Change the screen within this same frame, so what just left is never painted again. */
export const now = (fn: () => void): void => flushSync(fn);

export interface Spot {
  x: number;
  y: number;
  w: number;
  h: number;
}
type Mood = 'awake' | 'sleep' | 'happy' | 'wow' | 'cry' | 'angry' | 'love';
type Els = HTMLElement | SVGElement;

export interface FrogHandle {
  el: SVGElement;
  hop: (o?: HopOptions) => gsap.core.Timeline;
  snap: (target: Element | null, o?: SnapOptions) => gsap.core.Timeline;
  mood: (mood: Mood) => void;
  blink: () => void;
}

/** What a scene is given: its element, and helpers that clean up after themselves. */
export interface Scene {
  root: HTMLElement;
  /** False when the visitor asked for less motion: set things in place instead. */
  moving: boolean;
  q: <T extends Element = HTMLElement>(selector: string) => T | null;
  qa: <T extends Element = HTMLElement>(selector: string) => T[];
  /** Run this when the scene ends. */
  off: (fn: () => void) => void;
  on: <E extends Event = Event>(
    target: EventTarget | null,
    event: string,
    fn: (event: E) => void,
    options?: AddEventListenerOptions,
  ) => void;
  /** Tell fn when el comes on and goes off the screen. */
  visible: (el: Element, fn: (on: boolean) => void) => void;
  /** Call fn again and again, [min, max] seconds apart, while el can be seen. */
  every: (el: Element, range: [number, number], fn: () => void) => void;
  /** Run a repeating tween only while el can be seen. */
  loop: <T extends gsap.core.Animation>(el: Element, tween: T) => T;
  frog: (el: string | Element | null) => FrogHandle | null;
  at: (el: string | Element, fx?: number, fy?: number) => Spot;
  splash: (x: number, y: number, o?: SplashOptions) => void;
  snap: (frog: Element | null, target: Element | null, o?: SnapOptions) => gsap.core.Timeline;
  celebrate: (x: number, y: number, o?: CelebrateOptions) => void;
}

// ── Ripple ──────────────────────────────────────────────────────────────────

/** Rings spreading from a point inside el (x and y in el's own pixels). */
export function ripple(
  el: Element,
  x: number,
  y: number,
  { size = 160, rings = 2, color }: { size?: number; rings?: number; color?: string } = {},
): void {
  if (still()) return;
  for (let i = 0; i < rings; i++) {
    const ring = document.createElement('span');
    ring.className = 'pond-ring';
    ring.setAttribute('aria-hidden', 'true');
    ring.style.left = `${x}px`;
    ring.style.top = `${y}px`;
    if (color) ring.style.color = color;
    el.append(ring);
    gsap.fromTo(
      ring,
      { width: 8, height: 8, opacity: 0.75 },
      {
        width: size,
        height: size,
        opacity: 0,
        duration: 0.85,
        ease: 'pond',
        delay: i * 0.12,
        onComplete: () => ring.remove(),
      },
    );
  }
}

// ── Hop ─────────────────────────────────────────────────────────────────────

export interface HopOptions {
  x?: number;
  y?: number;
  /** How high, in pixels. */
  h?: number;
  dur?: number;
  land?: () => void;
}
const hops = new WeakMap<Element, gsap.core.Timeline>();

/** Jump by x and y, crouching first and landing with weight. */
export function hop(
  el: Element | null,
  { x = 0, y = 0, h = 70, dur = 0.56, land }: HopOptions = {},
): gsap.core.Timeline {
  if (!el || still()) {
    if (el && (x || y)) gsap.set(el, { x: `+=${x}`, y: `+=${y}` });
    land?.();
    return gsap.timeline();
  }
  if (el.classList.contains('art-peek') && !x && !y) {
    return gsap
      .timeline()
      .to(el, {
        scaleY: 0.86,
        scaleX: 1.06,
        transformOrigin: '50% 100%',
        duration: 0.12,
        ease: 'power2.out',
      })
      .to(el, { scaleY: 1.16, scaleX: 0.95, duration: 0.17, ease: 'power2.out' })
      .call(() => land?.())
      .to(el, { scaleY: 1, scaleX: 1, duration: 0.7, ease: 'elastic.out(1, 0.42)' });
  }
  const body = el.querySelector('.f-all') ?? el;
  const from = body === el ? { transformOrigin: '50% 100%' } : { svgOrigin: '120 206' };
  const feet = el.querySelector('.f-feet');
  const old = hops.get(el);
  if (old?.isActive()) {
    if (!x && !y) return old;
    old.progress(1);
  }
  const t = gsap.timeline();
  hops.set(el, t);
  const up = Math.max(h, h - y);
  t.to(body, { scaleY: 0.8, scaleX: 1.12, ...from, duration: 0.13, ease: 'power2.out' })
    .addLabel('up')
    .to(body, { scaleY: 1.13, scaleX: 0.92, duration: 0.14, ease: 'power2.out' }, 'up')
    .to(el, { x: `+=${x}`, duration: dur, ease: 'sine.inOut' }, 'up')
    .to(el, { y: `-=${up}`, duration: dur * 0.48, ease: 'power2.out' }, 'up')
    .to(el, { y: `+=${up + y}`, duration: dur * 0.52, ease: 'power2.in' }, `up+=${dur * 0.48}`);
  if (feet) {
    t.to(feet, { y: 13, scaleY: 1.3, svgOrigin: '120 190', duration: 0.15 }, 'up').to(
      feet,
      { y: 0, scaleY: 1, duration: 0.1 },
      `up+=${dur - 0.08}`,
    );
  }
  return t
    .addLabel('land')
    .to(body, { scaleY: 0.8, scaleX: 1.14, duration: 0.09, ease: 'power2.out' }, 'land')
    .call(() => land?.(), undefined, 'land')
    .to(body, { scaleY: 1, scaleX: 1, duration: 0.8, ease: 'elastic.out(1, 0.42)' });
}

/** Arrive from the side in one hop. */
export function hopIn(el: Element | null, delay = 0, from = -140): gsap.core.Timeline {
  if (!el || still()) return gsap.timeline();
  return gsap
    .timeline({ delay, defaults: { lazy: false } })
    .from(el, { x: from, duration: 0.62, ease: 'sine.inOut' }, 0)
    .fromTo(el, { y: 0 }, { y: -78, duration: 0.31, ease: 'power2.out' }, 0)
    .to(el, { y: 0, duration: 0.31, ease: 'power2.in' }, 0.31)
    .from(el, { opacity: 0, duration: 0.12, clearProps: 'opacity' }, 0)
    .fromTo(
      el,
      { scaleY: 1.1, scaleX: 0.94 },
      {
        scaleY: 0.84,
        scaleX: 1.1,
        transformOrigin: '50% 100%',
        duration: 0.1,
        immediateRender: false,
      },
      0.6,
    )
    .to(el, {
      scaleY: 1,
      scaleX: 1,
      duration: 0.75,
      ease: 'elastic.out(1, 0.45)',
      clearProps: 'transform',
    });
}

// ── Drawing over the page (tongue, splashes, confetti) ──────────────────────

function overlay(root: Element): SVGSVGElement {
  const old = root.querySelector<SVGSVGElement>(':scope > .pond-fx');
  if (old) return old;
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('class', 'pond-fx');
  s.setAttribute('aria-hidden', 'true');
  root.append(s);
  return s;
}

/** Where a point of el is, measured from root's corner. */
export function at(root: Element, el: Element, fx = 0.5, fy = 0.5): Spot {
  const a = root.getBoundingClientRect();
  const b = el.getBoundingClientRect();
  return {
    x: b.left - a.left + b.width * fx,
    y: b.top - a.top + b.height * fy,
    w: b.width,
    h: b.height,
  };
}

export interface SplashOptions {
  size?: number;
  color?: string;
  n?: number;
}
/** Rings lying flat on the water. */
export function splash(
  root: Element,
  x: number,
  y: number,
  { size = 130, color = '#eff6e4', n = 3 }: SplashOptions = {},
): void {
  if (still()) return;
  const s = overlay(root);
  for (let i = 0; i < n; i++) {
    const e = document.createElementNS(NS, 'ellipse');
    const look = { cx: x, cy: y, rx: 6, ry: 2, fill: 'none', stroke: color, 'stroke-width': 4 };
    for (const [k, v] of Object.entries(look)) e.setAttribute(k, String(v));
    s.append(e);
    gsap.fromTo(
      e,
      { attr: { rx: 6, ry: 2 }, opacity: 1 },
      {
        attr: { rx: size / 2, ry: size / 6 },
        opacity: 0,
        duration: 1.25,
        ease: 'pond',
        delay: i * 0.16,
        onComplete: () => e.remove(),
      },
    );
  }
}

// ── Snap ────────────────────────────────────────────────────────────────────

export interface SnapOptions {
  /** The target comes back with the tongue. */
  eat?: boolean;
  /** Once it is caught: change the page here. */
  done?: () => void;
}
const faces = new WeakMap<Element, { mood: string; turn: number }>();

/** The tongue goes out to target. With eat, the target comes back with it. */
export function snap(
  root: Element | null,
  frogEl: Element | null,
  target: Element | null,
  { eat = false, done }: SnapOptions = {},
): gsap.core.Timeline {
  if (still() || !root || !(frogEl instanceof SVGElement) || !target) {
    done?.();
    return gsap.timeline();
  }
  const s = overlay(root);
  const lips = [...frogEl.querySelectorAll('.f-smile, .f-mouth')].find(
    (e) => e.getBoundingClientRect().width,
  );
  const m = lips ? at(root, lips, 0.5, 0.6) : at(root, frogEl, 0.5, 0.52);
  const t = at(root, target);
  const w = Math.max(6, Math.min(18, at(root, frogEl).w * 0.075));
  const mid = { x: (m.x + t.x) / 2, y: (m.y + t.y) / 2 - Math.min(60, Math.abs(t.x - m.x) * 0.12) };
  const d = `M${m.x} ${m.y} Q${mid.x} ${mid.y} ${t.x} ${t.y}`;
  const line = (stroke: string, width: number) => {
    const p = document.createElementNS(NS, 'path');
    const look = { d, fill: 'none', stroke, 'stroke-width': width, 'stroke-linecap': 'round' };
    for (const [k, v] of Object.entries(look)) p.setAttribute(k, String(v));
    s.append(p);
    return p;
  };
  const both = [line(COCOA, w * 1.75), line('#e8808a', w)];
  // Its face goes back to what it was before the first of several catches, unless the page has picked another.
  const was = faces.get(frogEl);
  const face = { mood: was?.mood ?? frogEl.dataset.mood ?? 'awake', turn: (was?.turn ?? 0) + 1 };
  faces.set(frogEl, face);
  const mine = () => faces.get(frogEl) === face;
  const tl = gsap.timeline({
    onComplete: () => {
      both.forEach((p) => p.remove());
      if (!mine()) return;
      if (!['wow', 'happy'].includes(frogEl.dataset.mood ?? '')) {
        faces.delete(frogEl);
        return;
      }
      frogEl.dataset.mood = 'happy';
      gsap.delayedCall(1.1, () => {
        if (!mine()) return;
        if (frogEl.dataset.mood === 'happy') frogEl.dataset.mood = face.mood;
        faces.delete(frogEl);
      });
    },
  });
  tl.call(() => void (frogEl.dataset.mood = 'wow'), undefined, 0)
    .fromTo(
      both,
      { drawSVG: '0% 0%' },
      { drawSVG: '0% 100%', duration: 0.15, ease: 'power3.out' },
      0.08,
    )
    .addLabel('hit')
    .to(target, { scale: 0.93, duration: 0.07, yoyo: true, repeat: 1 }, 'hit')
    .to(both, { drawSVG: '0% 0%', duration: 0.24, ease: 'power2.in' }, 'hit+=0.08');
  if (eat) {
    const back = {
      x: `+=${m.x - t.x}`,
      y: `+=${m.y - t.y}`,
      scale: 0.12,
      opacity: 0,
      duration: 0.24,
      ease: 'power2.in',
    };
    tl.to(target, back, 'hit+=0.08');
  }
  const cheeks = frogEl.querySelector('.f-cheeks');
  if (cheeks)
    tl.fromTo(
      cheeks,
      { scaleY: 1 },
      { scaleY: 1.5, transformOrigin: '50% 50%', duration: 0.1, yoyo: true, repeat: 1 },
    );
  // React may hand the same element to the next item, so give it back clean.
  return tl.call(
    () => {
      if (eat) gsap.set(target, { clearProps: 'transform,opacity' });
      if (done) now(done);
    },
    undefined,
    'hit+=0.34',
  );
}

// ── Pond confetti: leaves, stars, blossoms and paper ────────────────────────

const SHAPES = [
  new Path2D('M0 -11 C9 -5 9 6 0 11 C-9 6 -9 -5 0 -11 Z'),
  new Path2D(
    'M0 -10 L2.9 -3.6 L9.9 -2.8 L4.7 2 L6.1 8.9 L0 5.4 L-6.1 8.9 L-4.7 2 L-9.9 -2.8 L-2.9 -3.6 Z',
  ),
  new Path2D(
    'M0 -11 a4.8 4.8 0 1 0 .01 0 Z M5.9 -6.72 a4.8 4.8 0 1 0 .01 0 Z M3.64 .22 a4.8 4.8 0 1 0 .01 0 Z M-3.64 .22 a4.8 4.8 0 1 0 .01 0 Z M-5.9 -6.72 a4.8 4.8 0 1 0 .01 0 Z',
  ),
  new Path2D('M-5 -8 h10 v16 h-10 Z'),
];
const BLOSSOM = SHAPES[2];
const HEART = new Path2D('M0 -3.2 a3.2 3.2 0 1 0 .01 0 Z');

export interface CelebrateOptions {
  n?: number;
  spread?: number;
  up?: number;
  scale?: number;
  colors?: string[];
}
/** A burst of pond confetti from a point of root. */
export function celebrate(
  root: HTMLElement | null,
  x: number,
  y: number,
  {
    n = 70,
    spread = 520,
    up = 620,
    scale = 1,
    colors = ['#8dbb73', '#e9a595', '#fffaf0', '#f3c969', '#5fcf86'],
  }: CelebrateOptions = {},
): void {
  if (still() || !root) return;
  const c = document.createElement('canvas');
  const g = c.getContext('2d');
  if (!g) return;
  const w = root.getBoundingClientRect().width;
  const h = Math.min(root.scrollHeight, 2400);
  c.width = w;
  c.height = h;
  c.style.cssText = `position:absolute;left:0;top:0;width:${w}px;height:${h}px;pointer-events:none;z-index:85`;
  c.setAttribute('aria-hidden', 'true');
  root.append(c);
  const pick = <T>(list: T[]): T => list[Math.floor(Math.random() * list.length)] as T;
  const bits = Array.from({ length: n }, () => {
    const a = rand(-Math.PI, 0);
    const v = rand(0.35, 1);
    return {
      x,
      y,
      vx: Math.cos(a) * spread * v,
      vy: Math.sin(a) * up * v - up * 0.25,
      r: rand(0, 6.3),
      vr: rand(-7, 7),
      s: rand(0.7, 1.5) * scale,
      f: rand(1, 4),
      p: rand(0, 6),
      shape: pick(SHAPES),
      color: pick(colors),
      life: rand(1.7, 3),
    };
  });
  let last = performance.now();
  let age = 0;
  const tick = (time: number) => {
    const dt = Math.min(0.04, (time - last) / 1000);
    last = time;
    age += dt;
    g.clearRect(0, 0, c.width, c.height);
    let alive = 0;
    for (const b of bits) {
      if (age > b.life) continue;
      alive++;
      b.vy = (b.vy + 980 * dt) * 0.985;
      b.vx *= 0.985;
      b.x += b.vx * dt + Math.sin(age * b.f + b.p) * 0.9;
      b.y += b.vy * dt;
      b.r += b.vr * dt;
      g.save();
      g.globalAlpha = Math.min(1, (b.life - age) * 2.4);
      g.translate(b.x, b.y);
      g.rotate(b.r);
      g.scale(b.s * Math.cos(age * b.f + b.p), b.s);
      g.lineWidth = 3;
      g.lineJoin = 'round';
      g.strokeStyle = COCOA;
      g.stroke(b.shape);
      g.fillStyle = b.color;
      g.fill(b.shape);
      if (b.shape === BLOSSOM) {
        g.fillStyle = b.color === '#f3c969' ? '#fffaf0' : '#f3c969';
        g.fill(HEART);
      }
      g.restore();
    }
    if (alive) requestAnimationFrame(tick);
    else c.remove();
  };
  requestAnimationFrame(tick);
}

// ── The frog: breathing, blinking, and eyes that follow the pointer ─────────

const frogs = new WeakMap<Element, FrogHandle>();
function frog(svg: SVGElement, s: Scene): FrogHandle {
  const known = frogs.get(svg);
  if (known) return known;
  const eyes = [...svg.querySelectorAll<SVGElement>('.f-eye')];
  const me: FrogHandle = {
    el: svg,
    hop: (o) => hop(svg, o),
    snap: (target, o) => snap(s.root, svg, target, o),
    mood: (mood) => void (svg.dataset.mood = mood),
    blink() {
      if (svg.dataset.mood !== 'awake') return;
      eyes.forEach((e, i) =>
        gsap
          .timeline()
          .to(e, {
            scaleY: 0.08,
            svgOrigin: i ? '164 66' : '76 66',
            duration: 0.07,
            ease: 'power2.in',
          })
          .to(e, { scaleY: 1, duration: 0.13, ease: 'power2.out' }),
      );
    },
  };
  frogs.set(svg, me);
  s.off(() => frogs.delete(svg));
  if (!s.moving) return me;
  const asleep = svg.dataset.mood === 'sleep';
  const base = svg.classList.contains('art-peek') ? 124 : 206;
  s.loop(
    svg,
    gsap.to(svg.querySelector('.f-body'), {
      scaleY: asleep ? 0.965 : 1.02,
      scaleX: asleep ? 1.02 : 0.994,
      svgOrigin: `120 ${base}`,
      duration: asleep ? 2.3 : 1.6,
      ease: 'sine.inOut',
      yoyo: true,
      repeat: -1,
    }),
  );
  if (!eyes.length || svg.dataset.still !== undefined) return me;
  s.every(svg, [1.8, 5.4], () => {
    me.blink();
    if (Math.random() < 0.22) gsap.delayedCall(0.26, me.blink);
  });
  const look = eyes.map(
    (e) =>
      [
        gsap.quickTo(e, 'x', { duration: 0.5, ease: 'power3' }),
        gsap.quickTo(e, 'y', { duration: 0.5, ease: 'power3' }),
      ] as const,
  );
  const follow = (e: PointerEvent) => {
    // React took this frog off the page: it has nothing left to look at.
    if (!svg.isConnected) return window.removeEventListener('pointermove', follow);
    const r = svg.getBoundingClientRect();
    const dx = e.clientX - (r.left + r.width / 2);
    const dy = e.clientY - (r.top + r.height * 0.35);
    const d = Math.hypot(dx, dy) || 1;
    const near = Math.min(1, d / 90);
    look.forEach(([x, y]) => {
      x((dx / d) * 7 * near);
      y((dy / d) * 5.5 * near);
    });
  };
  s.on<PointerEvent>(window, 'pointermove', follow, { passive: true });
  return me;
}

// ── Markers: the thing that slides to whatever is selected ──────────────────

const ON =
  '[aria-selected="true"],[aria-pressed="true"],[aria-current="page"],[aria-current="true"],[aria-checked="true"]';
const SIDES = ['x', 'y', 'width', 'height'] as const;

function marker(m: HTMLElement, s: Scene): void {
  const box = m.parentElement;
  if (!box) return;
  const spin = Number(m.dataset.spin ?? 120);
  const chosen = m.dataset.at || ON;
  let over: HTMLElement | null = null;
  let last: HTMLElement | null = null;
  let spot: Record<(typeof SIDES)[number], number> | null = null;
  let settle: ReturnType<typeof setTimeout> | undefined;
  const place = (glide: boolean) => {
    const t = over ?? box.querySelector<HTMLElement>(chosen);
    if (!t) {
      gsap.set(m, { opacity: 0 });
      last = spot = null;
      return;
    }
    const a = box.getBoundingClientRect();
    const b = t.getBoundingClientRect();
    const to = {
      x: b.left - a.left - box.clientLeft + box.scrollLeft,
      y: b.top - a.top - box.clientTop + box.scrollTop,
      width: b.width,
      height: b.height,
    };
    // Moving, or inside something that is: add up the plain layout instead.
    if (glide && t.offsetParent && box.contains(t.offsetParent)) {
      let x = 0;
      let y = 0;
      let e: HTMLElement | null = t;
      for (; e && e !== box && box.contains(e); e = e.offsetParent as HTMLElement | null) {
        x += e.offsetLeft + (e === t ? 0 : e.clientLeft);
        y += e.offsetTop + (e === t ? 0 : e.clientTop);
      }
      if (e === box && (Math.abs(x - to.x) > 1.5 || Math.abs(y - to.y) > 1.5)) {
        Object.assign(to, { x, y, width: t.offsetWidth, height: t.offsetHeight });
      }
    }
    const old = spot;
    if (glide && last === t && old && SIDES.every((k) => Math.abs(old[k] - to[k]) < 0.6)) return;
    spot = to;
    if (!glide || !s.moving || !last) {
      gsap.killTweensOf(m);
      gsap.set(m, { ...to, opacity: 1 });
    } else {
      gsap.to(m, { ...to, opacity: 1, duration: 0.5, ease: 'back.out(1.25)', overwrite: 'auto' });
      const inner = m.firstElementChild;
      if (inner && last !== t) {
        gsap
          .timeline()
          .to(inner, {
            y: -13,
            rotation: `+=${spin}`,
            duration: 0.17,
            ease: 'power2.out',
            overwrite: 'auto',
          })
          .to(inner, { y: 0, duration: 0.2, ease: 'power2.in' })
          .fromTo(
            inner,
            { scaleY: 0.72, scaleX: 1.2 },
            {
              scaleY: 1,
              scaleX: 1,
              duration: 0.5,
              ease: 'elastic.out(1, 0.45)',
              immediateRender: false,
            },
          );
      }
    }
    last = t;
  };
  // On a phone the row slides. The chosen one comes to the middle, so part of the next one always shows.
  let shown: HTMLElement | null = null;
  const middle = (glide: boolean) => {
    const on = box.querySelector<HTMLElement>(chosen);
    if (!on || on === shown || box.scrollWidth <= box.clientWidth + 2) return;
    shown = on;
    box.scrollTo({
      left: on.offsetLeft - (box.clientWidth - on.offsetWidth) / 2,
      behavior: glide && s.moving ? 'smooth' : 'auto',
    });
  };
  const reset = () => {
    place(false);
    shown = null;
    middle(false);
  };
  box.classList.add('has-marker');
  reset();
  const mo = new MutationObserver((list) => {
    if (list.every((r) => m.contains(r.target))) return;
    box.classList.add('has-marker');
    place(true);
    middle(true);
    clearTimeout(settle);
    settle = setTimeout(() => place(true), 720);
  });
  mo.observe(box, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['aria-selected', 'aria-pressed', 'aria-current', 'aria-checked'],
  });
  const ro = new ResizeObserver(reset);
  ro.observe(box);
  void document.fonts?.ready.then(reset);
  s.off(() => {
    mo.disconnect();
    ro.disconnect();
    clearTimeout(settle);
    box.classList.remove('has-marker');
  });
  if (m.dataset.marker !== 'follow') return;
  const lean = (t: HTMLElement | null) => {
    if (t === over) return;
    over = t;
    place(true);
  };
  const link = (e: Event) => (e.target as Element).closest<HTMLElement>('a,button');
  s.on(box, 'pointerover', (e) => link(e) && lean(link(e)));
  s.on(box, 'pointerleave', () => lean(null));
  s.on(box, 'focusin', (e) => lean(link(e)));
  s.on(box, 'focusout', () => lean(null));
}

// ── The big lettering stretches up toward the pointer ───────────────────────

function lettering(name: HTMLElement, s: Scene): void {
  const layers = [...name.querySelectorAll(':scope > [aria-hidden]')].map((l) => [
    ...l.querySelectorAll<HTMLElement>('.ch'),
  ]);
  const top = layers[2];
  if (!s.moving || !top?.length) return;
  const lift = top.map((_, i) =>
    layers.map((l) =>
      gsap.quickTo(l[i] as HTMLElement, 'y', { duration: 0.45, ease: 'back.out(2)' }),
    ),
  );
  s.on<PointerEvent>(name, 'pointermove', (e) => {
    const size = parseFloat(getComputedStyle(name).fontSize);
    top.forEach((c, i) => {
      const r = c.getBoundingClientRect();
      const d = Math.abs(e.clientX - r.left - r.width / 2);
      const y = -size * 0.19 * Math.exp(-((d / (size * 0.58)) ** 2));
      lift[i]?.forEach((f) => f(y));
    });
  });
  s.on(name, 'pointerleave', () => lift.flat().forEach((f) => f(0)));
}

// ── Numbers that count up ───────────────────────────────────────────────────

function count(el: HTMLElement): void {
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let n = w.nextNode();
  while (n && !/\d/.test(n.nodeValue ?? '')) n = w.nextNode();
  const text = n?.nodeValue;
  const found = text && /[\d,]+(\.\d+)?/.exec(text);
  if (!n || !found) return;
  const node = n;
  const end = Number(found[0].replace(/,/g, ''));
  if (!end) return;
  const digits = found[1] ? found[1].length - 1 : 0;
  const o = { v: Number(el.dataset.from ?? 0) };
  let shown = text;
  const show = (value: string) => {
    // React wrote a newer number meanwhile: leave that one alone.
    if (node.nodeValue !== shown) return tween.kill();
    node.nodeValue = shown = value;
  };
  const say = () =>
    show(
      text.replace(
        found[0],
        o.v.toLocaleString('en-US', {
          minimumFractionDigits: digits,
          maximumFractionDigits: digits,
        }),
      ),
    );
  const tween = gsap.to(o, {
    v: end,
    duration: 0.9,
    ease: 'pond',
    onUpdate: say,
    onComplete: () => void show(text),
  });
  say();
}

// ── Scenes ──────────────────────────────────────────────────────────────────

let opening: ReturnType<typeof setTimeout> | undefined;
/**
 * While a page opens, GSAP evens out the stutter. After that it keeps real
 * time, so on a busy machine a slow frame skips ahead instead of dragging.
 */
function pace(): void {
  gsap.ticker.lagSmoothing(500, 33);
  clearTimeout(opening);
  opening = setTimeout(() => gsap.ticker.lagSmoothing(0), 1200);
}

type Custom = (scene: Scene) => void | (() => void);

/** Run a component's own timeline on its element. Returns what stops it and puts everything back. */
export function scene(root: HTMLElement | null, custom: Custom): () => void {
  if (!root) return () => undefined;
  let stop: (() => void) | null = null;
  const start = () => {
    const undo: (() => void)[] = [];
    const find = (el: string | Element) => (typeof el === 'string' ? root.querySelector(el) : el);
    const s: Scene = {
      root,
      moving: !still(),
      q: (selector) => root.querySelector(selector),
      qa: (selector) => [...root.querySelectorAll(selector)] as never,
      off: (fn) => void undo.push(fn),
      on(target, event, fn, options) {
        target?.addEventListener(event, fn as EventListener, options);
        undo.push(() => target?.removeEventListener(event, fn as EventListener, options));
      },
      visible(el, fn) {
        let on: boolean | null = null;
        let inView = false;
        const set = () => {
          const v = inView && !document.hidden;
          if (v === on) return;
          on = v;
          fn(v);
        };
        const io = new IntersectionObserver((es) => {
          inView = es[es.length - 1]?.isIntersecting ?? false;
          set();
          if (el.isConnected) return;
          // Taken off the page for good.
          io.disconnect();
          document.removeEventListener('visibilitychange', set);
        });
        io.observe(el);
        document.addEventListener('visibilitychange', set);
        undo.push(() => {
          io.disconnect();
          document.removeEventListener('visibilitychange', set);
        });
      },
      every(el, [min, max], fn) {
        let c: gsap.core.Tween | undefined;
        const next = () => {
          c = gsap.delayedCall(rand(min, max), () => {
            fn();
            next();
          });
        };
        s.visible(el, (on) => {
          c?.kill();
          if (on && s.moving) next();
        });
        undo.push(() => c?.kill());
      },
      loop(el, tween) {
        tween.pause();
        s.visible(el, (on) => void (on ? tween.play() : tween.pause()));
        undo.push(() => tween.kill());
        return tween;
      },
      frog: (el) => {
        const f = el && find(el);
        return f instanceof SVGElement ? frog(f, s) : null;
      },
      at: (el, fx, fy) => at(root, find(el) ?? root, fx, fy),
      splash: (x, y, o) => splash(root, x, y, o),
      snap: (f, t, o) => snap(root, f, t, o),
      celebrate: (x, y, o) => celebrate(root, x, y, o),
    };
    let extra: void | (() => void);
    const ctx = gsap.context(() => {
      extra = custom(s);
    }, root);
    stop = () => {
      extra?.();
      undo.reverse().forEach((f) => f());
      ctx.revert();
      root.querySelector(':scope > .pond-fx')?.remove();
    };
  };
  start();
  const again = () => {
    stop?.();
    start();
  };
  reduced.addEventListener('change', again);
  return () => {
    reduced.removeEventListener('change', again);
    stop?.();
  };
}

// ── A whole page ────────────────────────────────────────────────────────────

/** Which elements already have which behaviour, so a page inside a page is never wired twice. */
const wired = new WeakMap<Element, Set<string>>();
/** Entrances that would play a second time inside a tab that is itself sliding in. */
const CALM = /^pond-(fade|rise|drop|left|right|pop|sheet)$/;
const PASSING = '.n-toast,.d-toast,.n-save';
const OWN = '.pond-ring,.pond-fx,.pond-ghost,.pond-live';

/** Wire everything a page asks for with attributes, now and as React adds to it. */
export function mount(root: HTMLElement | null): () => void {
  pace();
  return scene(root, (s) => {
    const page = s.root;
    page.dataset.pond = 'on';
    s.off(() => delete page.dataset.pond);
    const find = (node: Element, selector: string) => [
      ...(node.matches(selector) ? [node] : []),
      ...node.querySelectorAll(selector),
    ];
    const once = <T extends Element>(node: Element, selector: string, fn: (el: T) => void) => {
      for (const e of find(node, selector)) {
        const has = wired.get(e) ?? new Set<string>();
        if (has.has(selector)) continue;
        has.add(selector);
        wired.set(e, has);
        s.off(() => has.delete(selector));
        fn(e as T);
      }
    };

    // Pieces further down wait out of sight until they are scrolled to. Those on the first screen
    // have arrived already (CSS), before this file was even loaded.
    const waiting = new Set<HTMLElement>();
    const reveal = (e: HTMLElement, i = 0) => {
      if (!waiting.delete(e)) return;
      if (i) e.style.setProperty('--i', String(Math.min(i, 6)));
      e.removeAttribute('data-wait');
      if (e.dataset.count !== undefined) count(e);
      if (e.dataset.in === 'hop') hopIn(e);
      if (e.dataset.in === 'draw') draw(e);
    };
    const draw = (e: Element) =>
      gsap.from(e.querySelectorAll('path,line,polyline,circle'), {
        drawSVG: 0,
        duration: 0.8,
        ease: 'power2.inOut',
        stagger: 0.04,
        lazy: false,
      });
    const seen = new IntersectionObserver((es) => {
      let i = 0;
      for (const e of es) {
        if (!e.isIntersecting) continue;
        seen.unobserve(e.target);
        near.unobserve(e.target);
        reveal(e.target as HTMLElement, i++);
      }
    });
    const near = new IntersectionObserver(
      (es) => {
        for (const e of es) {
          if (!e.isIntersecting) continue;
          near.unobserve(e.target);
          if (e.boundingClientRect.top < window.innerHeight) continue;
          waiting.add(e.target as HTMLElement);
          e.target.setAttribute('data-wait', '');
        }
      },
      { rootMargin: '0px 0px 45% 0px' },
    );
    const everything = () => [...waiting].forEach((e) => reveal(e));
    s.on(window, 'beforeprint', everything);
    s.on(page, 'focusin', (e) =>
      [...waiting].forEach((w) => w.contains(e.target as Node) && reveal(w)),
    );
    s.off(() => {
      seen.disconnect();
      near.disconnect();
      everything();
    });

    const wire = (node: Element, added: boolean) => {
      once<SVGElement>(node, '.art-frog', (e) => frog(e, s));
      once<HTMLElement>(node, '.marker', (e) => marker(e, s));
      once<HTMLElement>(node, '[role="tablist"]', (e) => tabs(e, s));
      once<HTMLCanvasElement>(node, '[data-water]', (e) => water(e, s));
      once<HTMLCanvasElement>(node, '[data-fireflies]', (e) => fireflies(e, s));
      once<HTMLElement>(node, '.d-name', (e) => lettering(e, s));
      if (!s.moving) return;
      once<HTMLElement>(node, '[data-in],[data-count]', (e) => {
        if (!added) {
          seen.observe(e);
          near.observe(e);
          return;
        }
        if (e.dataset.count !== undefined) count(e);
        if (e.dataset.in === 'hop') hopIn(e);
        if (e.dataset.in === 'draw') draw(e);
      });
      once<Els>(node, '[data-float]', (e) => {
        const y = Number(e.dataset.float) || 6;
        const sway = Number(e.dataset.sway ?? 1.2);
        s.loop(
          e,
          gsap.fromTo(
            e,
            { y: -y / 2, rotation: -sway },
            {
              y: y / 2,
              rotation: sway,
              duration: rand(2.2, 3.4),
              ease: 'sine.inOut',
              yoyo: true,
              repeat: -1,
              delay: -rand(0, 3),
            },
          ),
        );
      });
      const swing = { ease: 'sine.inOut', yoyo: true, repeat: -1 };
      once<SVGElement>(node, '.w-back', (e) =>
        s.loop(
          e.ownerSVGElement ?? e,
          gsap.to(e, {
            scaleY: 0.55,
            transformOrigin: '50% 100%',
            duration: 0.09,
            yoyo: true,
            repeat: -1,
          }),
        ),
      );
      once<SVGElement>(node, '.art-zzz path', (e) => {
        const i = [...(e.parentNode?.children ?? [])].indexOf(e);
        s.loop(
          e.ownerSVGElement ?? e,
          gsap.fromTo(
            e,
            { y: 8, opacity: 0 },
            { y: -8, opacity: 1, duration: 1.3, ...swing, delay: i * 0.5, repeatDelay: 0.5 },
          ),
        );
      });
      once<SVGElement>(node, '.art-forest', (e) => {
        s.loop(
          e,
          gsap.fromTo(e.querySelector('.fog'), { x: -40 }, { x: 40, duration: 7, ...swing }),
        );
        e.querySelectorAll('.flame').forEach((f, i) =>
          s.loop(
            e,
            gsap.to(f, {
              scaleY: 1.18,
              scaleX: 0.9,
              svgOrigin: '194 306',
              duration: 0.24 + i * 0.07,
              ...swing,
            }),
          ),
        );
        const eyes = e.querySelector('.spook');
        s.loop(
          e,
          gsap
            .timeline({ repeat: -1, repeatDelay: 3.4 })
            .fromTo(eyes, { opacity: 0 }, { opacity: 1, duration: 0.5 })
            .to(
              eyes,
              { scaleY: 0.1, svgOrigin: '364 196', duration: 0.08, yoyo: true, repeat: 1 },
              '+=1',
            )
            .to(eyes, { opacity: 0, duration: 0.6 }, '+=1.1'),
        );
      });
      once<SVGElement>(node, '.art-reeds', (e) =>
        ['.r-a', '.r-b', '.r-c'].forEach((r, i) =>
          s.loop(
            e,
            gsap.fromTo(
              e.querySelector(r),
              { rotation: -1.3 },
              { rotation: 1.9 - i * 0.5, svgOrigin: '70 258', duration: 2.4 + i * 0.5, ...swing },
            ),
          ),
        ),
      );
    };
    wire(page, false);
    keyboard(page, s);

    /** Which way did somebody go? The tab that was open, and the one that is. */
    const turned = (list: MutationRecord[]) => {
      let a: Element | undefined;
      let b: Element | undefined;
      for (const r of list) {
        if (
          r.type !== 'attributes' ||
          !(r.target instanceof Element) ||
          r.target.getAttribute('role') !== 'tab'
        )
          continue;
        if (r.target.getAttribute('aria-selected') === 'true') b = r.target;
        else if (r.oldValue === 'true') a = r.target;
      }
      const strip = a && b && b.closest('[role="tablist"]');
      if (!a || !b || !strip?.contains(a) || !strip.parentElement) return null;
      const forward = b.compareDocumentPosition(a) & Node.DOCUMENT_POSITION_PRECEDING;
      return { strip, home: strip.parentElement, dir: forward ? 1 : -1 };
    };
    /** What a tab opens comes in from the side the marker is travelling to. */
    const slide = (n: HTMLElement, dir: number, k: number) => {
      for (const a of n.getAnimations({ subtree: true })) {
        if (a instanceof CSSAnimation && CALM.test(a.animationName)) a.finish();
      }
      gsap
        .timeline({ delay: Math.min(k, 3) * 0.03 })
        .from(
          n,
          { x: 30 * dir, duration: 0.36, ease: 'pond', clearProps: 'transform', lazy: false },
          0,
        )
        .from(
          n,
          { opacity: 0.35, duration: 0.14, ease: 'none', clearProps: 'opacity', lazy: false },
          0,
        );
    };
    /** Toasts and save bars that are taken away sink out of sight instead of vanishing. */
    const goodbye = (n: Node, box: Node) => {
      if (!s.moving || !(n instanceof HTMLElement) || !(box instanceof Element) || !box.isConnected)
        return;
      if (n.classList.contains('pond-ghost') || !n.matches(PASSING)) return;
      const ghost = n.cloneNode(true) as HTMLElement;
      ghost.classList.add('pond-ghost');
      ghost.inert = true;
      ghost.setAttribute('aria-hidden', 'true');
      for (const k of ['role', 'data-in', 'id']) ghost.removeAttribute(k);
      ghost.querySelectorAll('[id]').forEach((e) => e.removeAttribute('id'));
      box.append(ghost);
      gsap.to(ghost, {
        y: 40,
        opacity: 0,
        duration: 0.22,
        ease: 'power2.in',
        onComplete: () => ghost.remove(),
      });
    };
    const mo = new MutationObserver((list) => {
      const turn = s.moving ? turned(list) : null;
      let k = 0;
      for (const r of list) {
        r.removedNodes.forEach((n) => goodbye(n, r.target));
        r.addedNodes.forEach((n) => {
          if (!(n instanceof Element) || !n.isConnected || n.matches(OWN)) return;
          const opened =
            turn &&
            turn.home.contains(n) &&
            !turn.strip.contains(n) &&
            !n.matches(`${PASSING},.veil,[role="dialog"]`);
          if (opened && n instanceof HTMLElement) slide(n, turn.dir, k++);
          wire(n, true);
        });
      }
    });
    mo.observe(page, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeOldValue: true,
      attributeFilter: ['aria-selected'],
    });
    s.off(() => mo.disconnect());

    s.on<PointerEvent>(page, 'pointerdown', (e) => {
      const b = (e.target as Element).closest<HTMLElement>('.d-btn,.n-btn,[data-press]');
      if (!b || b.matches(':disabled,[aria-disabled="true"]')) return;
      const r = b.getBoundingClientRect();
      ripple(b, e.clientX - r.left - b.clientLeft, e.clientY - r.top - b.clientTop, {
        size: Math.max(r.width, r.height) * 1.6,
      });
    });
  });
}

// ── Lists ───────────────────────────────────────────────────────────────────

/**
 * Change a list and let its rows glide to their new places; new ones drop in.
 * Rows carry data-flip-id. `change` is where the state is set.
 */
export function resort(root: Element | null, selector: string, change: () => void): void {
  if (still() || !root) return change();
  const before = Flip.getState(root.querySelectorAll(selector));
  now(change);
  Flip.from(before, {
    targets: root.querySelectorAll(selector),
    duration: 0.55,
    ease: 'back.out(1.1)',
    stagger: 0.015,
    onEnter: (els) =>
      gsap.fromTo(
        els,
        { y: -30, opacity: 0, scale: 0.96 },
        {
          y: 0,
          opacity: 1,
          scale: 1,
          duration: 0.55,
          ease: 'back.out(1.7)',
          stagger: 0.05,
          clearProps: 'transform,opacity',
        },
      ),
  });
}

const LEAVING = {
  pop: { scale: 0.7, opacity: 0, duration: 0.2, ease: 'back.in(2)' },
  drop: { y: 60, opacity: 0, duration: 0.24, ease: 'power2.in' },
  right: { x: 90, opacity: 0, duration: 0.26, ease: 'power2.in' },
  left: { x: -90, opacity: 0, duration: 0.26, ease: 'power2.in' },
};

/** Something leaving: animate it, then change the state that removes it. */
export function leave(
  el: Element | null,
  then: () => void,
  { kind = 'pop' }: { kind?: keyof typeof LEAVING } = {},
): void {
  if (still() || !el) return then();
  gsap.to(el, {
    ...LEAVING[kind],
    onComplete: () => {
      gsap.set(el, { clearProps: 'transform,opacity' });
      now(then);
    },
  });
}
