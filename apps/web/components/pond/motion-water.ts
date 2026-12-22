import gsap from 'gsap';
import type { Scene } from './motion';

/** The pond itself, drawn flat like the stickers: glints that drift, rings that spread, and fireflies at night. */

const rand = gsap.utils.random as (min: number, max: number) => number;

const COLORS = {
  day: { glint: '#f3f9e9', deep: '#a9c890', ring: '#fbfdf5' },
  night: { glint: '#1c2a21', deep: '#152019', ring: '#2f6b48' },
  stage: { glint: '#f3f9e9', deep: '#a9c890', ring: '#fbfdf5' },
};

interface Ring {
  x: number;
  y: number;
  t: number;
  size: number;
  life: number;
}

const ponds = new WeakMap<Element, (x: number, y: number, size: number) => void>();

/** Something landed on the water: rings spread on the canvas from under the middle of el. */
export function dropAt(canvas: Element | null, el: Element | null, size = 120): void {
  if (!canvas || !el) return;
  const a = canvas.getBoundingClientRect();
  const b = el.getBoundingClientRect();
  ponds.get(canvas)?.(b.left - a.left + b.width / 2, b.top - a.top + b.height / 2, size);
}

/** <canvas data-water="day | night | stage">. Moves only while it can be seen. */
export function water(canvas: HTMLCanvasElement, s: Scene): void {
  const c = COLORS[canvas.dataset.water as keyof typeof COLORS] ?? COLORS.day;
  const g = canvas.getContext('2d');
  if (!g) return;
  const rings: Ring[] = [];
  let w = 0;
  let h = 0;
  let k = 1;
  let glints: {
    x: number;
    y: number;
    d: number;
    l: number;
    v: number;
    p: number;
    dark: boolean;
  }[] = [];

  const draw = (t: number) => {
    g.setTransform(k, 0, 0, k, 0, 0);
    g.clearRect(0, 0, w, h);
    const lane = w + 160;
    for (const q of glints) {
      const len = q.l * q.d * (0.62 + 0.38 * Math.sin(t * 0.9 + q.p));
      const x = ((((q.x + t * q.v * q.d) % lane) + lane) % lane) - 80;
      const y = q.y + Math.sin(t * 0.7 + q.p) * 2.4;
      const thick = 2.6 * q.d;
      g.beginPath();
      g.moveTo(x - len / 2, y);
      g.quadraticCurveTo(x, y - thick * 1.6, x + len / 2, y);
      g.quadraticCurveTo(x, y + thick * 0.7, x - len / 2, y);
      g.fillStyle = q.dark ? c.deep : c.glint;
      g.fill();
    }
    for (let i = rings.length - 1; i >= 0; i--) {
      const r = rings[i] as Ring;
      const a = (t - r.t) / r.life;
      if (a >= 1) {
        rings.splice(i, 1);
        continue;
      }
      if (a < 0) continue;
      const e = 1 - (1 - a) ** 3;
      g.beginPath();
      g.ellipse(r.x, r.y, 5 + r.size * e, (5 + r.size * e) * 0.34, 0, 0, 6.3);
      g.lineWidth = 3.4 * (1 - a) + 0.6;
      g.strokeStyle = c.ring;
      g.globalAlpha = 1 - a;
      g.stroke();
      g.globalAlpha = 1;
    }
  };

  const size = () => {
    if (!canvas.offsetWidth || !canvas.offsetHeight) return;
    k = Math.min(1.5, window.devicePixelRatio || 1);
    w = canvas.offsetWidth;
    h = canvas.offsetHeight;
    canvas.width = Math.round(w * k);
    canvas.height = Math.round(h * k);
    let seed = 7; // the same water every time
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    glints = Array.from({ length: Math.round(gsap.utils.clamp(16, 90, (w * h) / 11000)) }, () => {
      const d = rnd();
      return {
        x: rnd() * w,
        y: h * (0.05 + d * 0.95),
        d: 0.45 + d,
        l: 26 + rnd() * 74,
        v: 4 + rnd() * 9,
        p: rnd() * 6.3,
        dark: rnd() < 0.42,
      };
    });
    draw(time);
  };
  let time = 0;
  size();
  const ro = new ResizeObserver(size);
  ro.observe(canvas);
  s.off(() => ro.disconnect());
  if (!s.moving) return;

  const drop = (x: number, y: number, big = 90) =>
    [0, 0.22, 0.44].forEach((d, i) =>
      rings.push({ x, y, t: time + d, size: big * (1 - i * 0.2), life: 1.9 }),
    );
  ponds.set(canvas, drop);
  s.off(() => ponds.delete(canvas));
  let next = 0.6;
  let owed = 0;
  let frame = 16;
  // 30 pictures a second, or 7 when the machine is struggling.
  const tick = (_: number, dt: number) => {
    owed += dt / 1000;
    frame += (Math.min(dt, 200) - frame) * 0.05;
    if (owed < (frame > 48 ? 0.14 : 0.03)) return;
    time += Math.min(owed, 0.1);
    owed = 0;
    if (time > next) {
      drop(rand(0.08, 0.92) * w, rand(0.2, 0.92) * h, rand(34, 74));
      next = time + rand(1.6, 3.8);
    }
    draw(time);
  };
  s.visible(canvas, (on) => (on ? gsap.ticker.add(tick) : gsap.ticker.remove(tick)));
  s.off(() => gsap.ticker.remove(tick));

  const zone = canvas.closest('[data-water-zone]') ?? canvas.parentElement;
  const spot = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * w, y: ((e.clientY - r.top) / r.height) * h };
  };
  let last = 0;
  s.on<PointerEvent>(
    zone,
    'pointermove',
    (e) => {
      const { x, y } = spot(e);
      if (y < 0 || y > h || e.timeStamp - last < 130) return;
      last = e.timeStamp;
      rings.push({ x, y, t: time, size: 38, life: 1.2 });
    },
    { passive: true },
  );
  s.on<PointerEvent>(zone, 'pointerdown', (e) => {
    const { x, y } = spot(e);
    if (y > 0 && y < h) drop(x, y, 120);
  });
}

/** <canvas data-fireflies="14">: small, flat, few. */
export function fireflies(canvas: HTMLCanvasElement, s: Scene): void {
  const g = canvas.getContext('2d');
  if (!s.moving || !g) return;
  let w = 1;
  let h = 1;
  const size = () => {
    w = canvas.width = canvas.offsetWidth || 1;
    h = canvas.height = canvas.offsetHeight || 1;
  };
  size();
  const ro = new ResizeObserver(size);
  ro.observe(canvas);
  const all = Array.from({ length: Number(canvas.dataset.fireflies) || 14 }, () => ({
    x: Math.random(),
    y: Math.random(),
    a: rand(0, 6.3),
    b: rand(0, 6.3),
    s: rand(1.2, 2.3),
  }));
  const tick = (t: number) => {
    g.clearRect(0, 0, w, h);
    g.fillStyle = '#c9f0a8';
    for (const f of all) {
      g.globalAlpha = Math.max(0, Math.sin(t * 0.9 + f.a * 3)) * 0.9;
      g.beginPath();
      g.arc(
        (f.x + Math.sin(t * 0.13 + f.a) * 0.07) * w,
        (f.y + Math.cos(t * 0.17 + f.b) * 0.12) * h,
        f.s,
        0,
        6.3,
      );
      g.fill();
    }
  };
  s.visible(canvas, (on) => (on ? gsap.ticker.add(tick) : gsap.ticker.remove(tick)));
  s.off(() => {
    ro.disconnect();
    gsap.ticker.remove(tick);
  });
}
