'use client';

import { useEffect, useImperativeHandle, useRef, useState, type MouseEvent, type Ref } from 'react';
import { bonkImagePath, type TwitchBonkConfig } from '@refx/shared';
import type { BonkTest } from '../../lib/twitch-bonk';
import { Art } from '../pond/art';

export interface BonkStageHandle {
  /** Show what a test button throws. */
  play: (what: BonkTest) => void;
}

/** The overlay is 1080p; the little stage is about this much smaller. */
const SCALE = 0.5;
/** The most the preview throws at once, however big the barrage. */
const PREVIEW_MOST = 14;

/**
 * A stand-in for the stream: a frog for her model, and the items that are on.
 * Throws here follow the settings below (saved or not) and never leave the page.
 */
export function BonkStage({ bonk, ref }: { bonk: TwitchBonkConfig; ref?: Ref<BonkStageHandle> }) {
  const [picked, setPicked] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const gem = useRef<HTMLSpanElement>(null);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  const eyes = useRef<ReturnType<typeof setTimeout>>(undefined);
  const flying = useRef(0);

  const things = bonk.items.flatMap((item) => {
    const src = bonkImagePath(item.image);
    return item.enabled && src ? [{ ...item, src }] : [];
  });
  const chosen = things.find((item) => item.id === picked) ?? null;

  useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const timer of pending) clearTimeout(timer);
      clearTimeout(eyes.current);
    };
  }, []);

  const later = (ms: number, run: () => void) => {
    const timer = setTimeout(() => {
      timers.current.delete(timer);
      run();
    }, ms);
    timers.current.add(timer);
  };

  const any = () => {
    const total = things.reduce((sum, item) => sum + (item.weight || 1), 0);
    let roll = Math.random() * total;
    return things.find((item) => (roll -= item.weight || 1) <= 0) ?? things[0];
  };

  const hit = (still: boolean) => {
    const frog = host.current?.querySelector<SVGElement>('svg');
    const star = root.current?.querySelector<HTMLElement>('.pow');
    if (frog && bonk.closeEyes) {
      frog.dataset.mood = 'sleep';
      clearTimeout(eyes.current);
      eyes.current = setTimeout(() => (frog.dataset.mood = 'awake'), bonk.recoverMs);
    }
    if (still) return;
    const push = bonk.flinch / 100;
    if (push > 0) {
      host.current?.animate(
        [
          { transform: 'none' },
          {
            transform: `translateY(${18 * push}px) rotate(${9 * push}deg) scaleY(${1 - 0.18 * push})`,
            offset: 0.14,
          },
          { transform: `translateY(${-6 * push}px) rotate(${-4 * push}deg)`, offset: 0.45 },
          { transform: 'none' },
        ],
        { duration: bonk.recoverMs, easing: 'ease-out' },
      );
    }
    star?.animate(
      [
        { opacity: 0, transform: 'scale(0.3)' },
        { opacity: 1, transform: 'scale(1)', offset: 0.3 },
        { opacity: 0, transform: 'scale(1.1)' },
      ],
      { duration: 520, easing: 'cubic-bezier(0.2, 1.6, 0.4, 1)' },
    );
  };

  /** One thing through the air, from a side or from where the stage was pressed. */
  const toss = (art: Node | null, scale: number, from?: { x: number; y: number }) => {
    const stage = root.current;
    const air = layer.current;
    if (!art || !stage || !air) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      hit(true);
      return;
    }
    if (flying.current >= bonk.maxOnScreen) return;
    const { width, height } = stage.getBoundingClientRect();
    const size = Math.max(16, Math.min(150, bonk.itemSize * scale * SCALE));
    const left = bonk.side === 'left' || (bonk.side === 'both' && Math.random() < 0.5);
    const start = from ?? { x: left ? -size : width + size, y: height * 0.55 };
    const end = { x: width / 2, y: height - 140 };
    const lift = (bonk.arc / 100) * height * 0.72;
    const spin = start.x < end.x ? 1 : -1;
    const thing = document.createElement('span');
    thing.className = 'fly';
    thing.style.width = thing.style.height = `${size}px`;
    thing.append(art);
    air.append(thing);
    flying.current += 1;
    const frames = Array.from({ length: 13 }, (_, i) => {
      const t = i / 12;
      const x = start.x + (end.x - start.x) * t - size / 2;
      const y = start.y + (end.y - start.y) * t - lift * 4 * t * (1 - t) - size / 2;
      return { transform: `translate(${x}px, ${y}px) rotate(${spin * 420 * t}deg)` };
    });
    const done = () => {
      flying.current -= 1;
      thing.remove();
    };
    const flight = thing.animate(frames, { duration: bonk.throwMs, fill: 'forwards' });
    flight.onfinish = () => {
      hit(false);
      const fall = thing.animate(
        [
          { transform: frames[12]?.transform, opacity: 1 },
          {
            transform: `translate(${end.x - size / 2 - spin * 70}px, ${height}px) rotate(${spin * 200}deg)`,
            opacity: 0,
          },
        ],
        { duration: 480, easing: 'ease-in', fill: 'forwards' },
      );
      fall.onfinish = done;
    };
  };

  const throwItem = (id?: string | null, from?: { x: number; y: number }) => {
    const item = things.find((entry) => entry.id === id) ?? any();
    if (!item) return;
    const image = new Image();
    image.src = item.src;
    image.alt = '';
    toss(image, item.scale || 1, from);
  };

  const stream = (count: number, one: () => void) => {
    const n = Math.max(1, Math.min(PREVIEW_MOST, count || 1));
    for (let i = 0; i < n; i += 1) later(i * bonk.barrageGapMs, one);
  };

  useImperativeHandle(ref, () => ({
    play: (what) => {
      if (what === 'single') throwItem(chosen?.id);
      else if (what === 'bits') {
        stream(Math.min(bonk.bits.max, Math.floor(1000 / (bonk.bits.perItem || 1))), () =>
          toss(gem.current?.firstElementChild?.cloneNode(true) ?? null, 1),
        );
      } else {
        stream(what === 'raid' ? bonk.raids.max : bonk.barrageCommand.count, () =>
          throwItem(chosen?.id),
        );
      }
    },
  }));

  /** Pointer only: keyboard users throw with the shelf's buttons. */
  const press = (e: MouseEvent<HTMLDivElement>) => {
    if ((e.target as Element).closest('.shelf')) return;
    const box = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - box.left;
    // Too close to the frog to be a throw: it comes in from that side instead.
    const near = Math.abs(x - box.width / 2) < 130;
    throwItem(chosen?.id, near ? undefined : { x, y: e.clientY - box.top });
  };

  return (
    <div ref={root} className="range" onClick={press}>
      <svg
        className="wood"
        viewBox="0 0 1112 320"
        preserveAspectRatio="xMidYMax slice"
        aria-hidden="true"
      >
        <circle cx="774" cy="88" r="52" fill="#f6ecd9" />
        <circle cx="755" cy="76" r="8" fill="#e4d3b8" />
        <circle cx="791" cy="104" r="12" fill="#e4d3b8" />
        <path
          d="M-40 276 L8 132 L52 276 L104 74 L160 276 L226 148 L272 276 L330 100 L390 276 L452 158 L506 276 L566 88 L622 276 L676 140 L726 276 L796 112 L850 276 L908 146 L956 276 L1012 80 L1072 276 L1126 136 L1160 276 V320 H-40 Z"
          fill="#2b2a1d"
        />
        <path
          d="M-60 238 C90 208 220 262 400 232 C590 200 760 260 960 228 C1040 216 1110 224 1180 236 V320 H-60 Z"
          fill="#6b5348"
          opacity="0.5"
        />
        <path
          d="M-40 272 C160 248 330 262 520 268 C720 274 900 252 1160 266 V320 H-40 Z"
          fill="#221510"
        />
      </svg>
      <div ref={host} className="host" aria-hidden="true">
        <Art n="frog" wear="headphones" />
      </div>
      <span className="pow" aria-hidden="true">
        <svg viewBox="0 0 190 150">
          <path
            d="M95 6 L112 36 L146 14 L142 48 L184 52 L156 76 L182 104 L142 104 L142 138 L110 116 L92 146 L78 116 L44 136 L48 102 L8 98 L34 74 L6 46 L48 46 L46 14 L78 36 Z"
            fill="#f3c969"
            stroke="#4a2c24"
            strokeWidth="6"
            strokeLinejoin="round"
          />
        </svg>
        <b>Bonk!</b>
      </span>
      <span ref={gem} hidden>
        <Art n="gem" w={60} />
      </span>
      <div ref={layer} aria-hidden="true" />
      <p className="say">Press anywhere to try a throw. It only happens on this page.</p>
      <div className="shelf" role="group" aria-label="Try a throw with">
        <button
          type="button"
          className="thing"
          aria-pressed={chosen === null}
          aria-label="Throw any item"
          disabled={things.length === 0}
          onClick={() => {
            setPicked(null);
            throwItem(null);
          }}
        >
          <span className="any" aria-hidden="true">
            ?
          </span>
        </button>
        {things.map((item) => (
          <button
            key={item.id}
            type="button"
            className="thing"
            aria-pressed={chosen?.id === item.id}
            aria-label={`Throw ${item.name || 'this item'}`}
            title={item.name}
            onClick={() => {
              setPicked(item.id);
              throwItem(item.id);
            }}
          >
            <img src={item.src} alt="" draggable={false} />
          </button>
        ))}
      </div>
    </div>
  );
}
