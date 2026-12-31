'use client';

import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as KeyDown,
  type PointerEvent as PointerDown,
  type ReactNode,
} from 'react';
import { RotateCw } from 'lucide-react';
import { canPlace, isOn, placeOf, seenAt, spotOf, type Spot } from '../../lib/editor/draw';
import { driftAt, drifted, undrifted } from '../../lib/editor/effects';
import { docEnd, MIN_WIDTH, newId, SIZE, type Clip } from '../../lib/editor/model';
import { setPlace } from '../../lib/editor/ops';
import { follow } from './drag';
import { useEditor } from './use-editor';

/** Within this many pixels of the screen it lines up with the middle. */
const PULL = 8;
/** Within this many degrees it lines up with an eighth of a turn. */
const PULL_TURN = 3;

const CORNERS = [
  [-1, -1],
  [1, -1],
  [1, 1],
  [-1, 1],
] as const;
const CURSORS = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'] as const;

const rad = (degrees: number) => (degrees * Math.PI) / 180;
const within = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

/**
 * Over the preview: stickers and alerts can be picked up and moved, and the
 * selected one has corners to resize it and a round handle to turn it. The
 * picture itself is drawn by drawFrame; this only shows what can be grabbed.
 * `children` lie under them: the boxes of the layout.
 */
export function Hands({ children }: { children?: ReactNode }) {
  const { session, state } = useEditor();
  const doc = state.history.now;
  const box = SIZE[doc.shape];
  const layer = useRef<HTMLDivElement>(null);
  const grip = useRef<HTMLDivElement>(null);
  /** Which of them show at the playhead, and how far they have moved. Text, so it only redraws when that changes. */
  const [shown, setShown] = useState('');
  const [guides, setGuides] = useState({ x: false, y: false });
  /** Which side the turning handle is on. It stays there during a drag. */
  const [side, setSide] = useState<number | null>(null);

  /** The tick whose picture is drawn. */
  const drawn = (tick: number) => Math.min(tick, Math.max(0, docEnd(session.doc) - 1));
  const seen = (tick: number): Clip[] =>
    seenAt(session.doc, drawn(tick)).filter(
      (clip) => canPlace(clip) && (state.assets.get(clip.asset)?.meta.width ?? 0) > 0,
    );
  /** How far its effects have taken it by now. Not a shake: nobody could grab that. */
  const drift = (clip: Clip) => driftAt(clip, drawn(session.tick), session.doc.shape);
  const seenNow = useRef(seen);
  seenNow.current = seen;
  const driftNow = useRef(drift);
  driftNow.current = drift;
  useEffect(
    () =>
      session.onTick((tick) =>
        setShown(
          seenNow
            .current(tick)
            .map((clip) => `${clip.id} ${Object.values(driftNow.current(clip)).join(' ')}`)
            .join(),
        ),
      ),
    [session, doc, state.assets],
  );

  const spot = (clip: Clip): Spot =>
    drifted(spotOf(clip, state.assets.get(clip.asset)!.meta, session.doc.shape), drift(clip));
  /** How a spot is written down: where it would be without its effects. */
  const placed = (clip: Clip, to: Spot) => placeOf(undrifted(to, drift(clip)), session.doc.shape);
  /** Where on the picture the mouse is, in the sizes of SIZE. */
  const point = (event: { clientX: number; clientY: number }) => {
    const at = layer.current!.getBoundingClientRect();
    return {
      x: ((event.clientX - at.left) / at.width) * box.w,
      y: ((event.clientY - at.top) / at.height) * box.h,
      /** Sizes of SIZE in a pixel of the screen. */
      each: box.w / at.width,
    };
  };

  /** Changes the clip's spot with every move of the mouse: one step to undo. */
  const drag = (
    clip: Clip,
    change: (at: { x: number; y: number; each: number }) => Spot,
    event: PointerDown,
  ) => {
    session.pause();
    const base = session.doc;
    const key = `place:${newId()}`;
    const from = { x: event.clientX, y: event.clientY };
    let moving = false;
    follow(
      (at) => {
        if (!moving) {
          if (Math.hypot(at.clientX - from.x, at.clientY - from.y) < 3) return;
          moving = true;
          session.hold();
          setSide(sideOf(spot(clip)));
        }
        session.apply(setPlace(base, clip.id, placed(clip, change(point(at)))), key);
      },
      (cancelled) => {
        if (cancelled && moving) session.apply(base, key);
        session.settle();
        session.letGo();
        setGuides({ x: false, y: false });
        setSide(null);
      },
    );
  };

  /** The turning handle goes on the side where there is most room. */
  const sideOf = (at: Spot): number => (Math.cos(rad(at.turn)) >= 0 === at.y > box.h / 2 ? -1 : 1);

  const pickUp = (event: PointerDown) => {
    if (event.button !== 0) return;
    const start = point(event);
    const there = seen(session.tick)
      .reverse()
      .filter((clip) => isOn(spot(clip), start.x, start.y));
    // The selected one can be moved from under another.
    const clip = there.find((each) => each.id === state.selected) ?? there[0];
    session.select(clip?.id ?? null);
    if (!clip) return;
    event.preventDefault();
    setTimeout(() => grip.current?.focus({ preventScroll: true }));
    const was = spot(clip);
    drag(
      clip,
      (at) => {
        let x = was.x + at.x - start.x;
        let y = was.y + at.y - start.y;
        const near = { x: false, y: false };
        if (Math.abs(x - box.w / 2) < PULL * at.each) {
          x = box.w / 2;
          near.x = true;
        }
        if (Math.abs(y - box.h / 2) < PULL * at.each) {
          y = box.h / 2;
          near.y = true;
        }
        setGuides(near);
        return { ...was, x, y };
      },
      event,
    );
  };

  const selected = doc.clips.find(
    (clip) =>
      clip.id === state.selected && shown.split(',').some((each) => each.startsWith(`${clip.id} `)),
  );
  const now = selected && state.assets.has(selected.asset) ? spot(selected) : null;

  /** Never too small to grab again, unless the picture itself is that small. */
  const sized = (w: number) => Math.max(w, Math.min(MIN_WIDTH, now?.w ?? MIN_WIDTH));
  const resize = (event: PointerDown) => {
    if (event.button !== 0 || !selected || !now) return;
    event.stopPropagation();
    event.preventDefault();
    const start = point(event);
    const far = Math.max(start.each * 6, Math.hypot(start.x - now.x, start.y - now.y));
    drag(
      selected,
      (at) => ({ ...now, w: sized((now.w * Math.hypot(at.x - now.x, at.y - now.y)) / far) }),
      event,
    );
  };
  const turn = (event: PointerDown) => {
    if (event.button !== 0 || !selected || !now) return;
    event.stopPropagation();
    event.preventDefault();
    const start = point(event);
    const angle = (at: { x: number; y: number }) =>
      (Math.atan2(at.y - now.y, at.x - now.x) * 180) / Math.PI;
    const first = angle(start);
    drag(
      selected,
      (at) => {
        const to = now.turn + angle(at) - first;
        const even = Math.round(to / 45) * 45;
        return { ...now, turn: Math.abs(to - even) < PULL_TURN ? even : to };
      },
      event,
    );
  };

  /** The same with the arrow keys. */
  const keys =
    (change: (step: { x: number; y: number }, big: boolean) => Partial<Spot>) =>
    (event: KeyDown) => {
      const step = {
        ArrowLeft: { x: -1, y: 0 },
        ArrowRight: { x: 1, y: 0 },
        ArrowUp: { x: 0, y: -1 },
        ArrowDown: { x: 0, y: 1 },
      }[event.key];
      if (!step || !selected || !now || event.ctrlKey || event.metaKey || event.altKey) return;
      event.preventDefault();
      event.stopPropagation();
      const to = { ...now, ...change(step, event.shiftKey) };
      session.putAt(selected.id, placed(selected, to), 'keys');
    };
  const letGo = () => session.settle();

  /** A handle's place: beside a corner or side, but always where it can be reached. */
  const handle = (dx: number, dy: number, more: string): CSSProperties => {
    const a = rad(now!.turn);
    const x = now!.x + dx * Math.cos(a) - dy * Math.sin(a);
    const y = now!.y + dx * Math.sin(a) + dy * Math.cos(a);
    // As far as the handle sticks out, away from the middle.
    return {
      left: `clamp(0px, calc(${(x / box.w) * 100}% + ${Math.sin(a) * -Math.sign(dy)} * ${more}), 100%)`,
      top: `clamp(0px, calc(${(y / box.h) * 100}% + ${Math.cos(a) * Math.sign(dy)} * ${more}), 100%)`,
    };
  };
  const name = selected ? (state.assets.get(selected.asset)?.name ?? '') : '';
  const size = now ? Math.round((now.w / box.w) * 100) : 0;
  const knob = now ? (side ?? sideOf(now)) : 1;

  return (
    <div
      ref={layer}
      className="ed-hands"
      data-any={shown ? '' : undefined}
      onPointerDownCapture={(event) => {
        // A sticker lies over the boxes of the layout, but not over their handles.
        if (!(event.target as Element).closest('.ed-box-in')) return;
        const at = point(event);
        if (!seen(session.tick).some((clip) => isOn(spot(clip), at.x, at.y))) return;
        event.stopPropagation();
        pickUp(event);
      }}
      onPointerDown={pickUp}
      onPointerMove={(event) => {
        if (event.buttons || !layer.current) return;
        const at = point(event);
        const over = shown && seen(session.tick).some((clip) => isOn(spot(clip), at.x, at.y));
        layer.current.style.cursor = over ? 'move' : '';
      }}
    >
      {children}
      {guides.x && <i className="ed-guide" data-way="down" />}
      {guides.y && <i className="ed-guide" data-way="across" />}
      {selected && now && (
        <>
          <div className="ed-grip-in">
            <div
              ref={grip}
              className="ed-grip"
              tabIndex={0}
              role="group"
              aria-label={`${name} on the picture. Move it with the arrow keys.`}
              style={{
                left: `${(now.x / box.w) * 100}%`,
                top: `${(now.y / box.h) * 100}%`,
                width: `${(now.w / box.w) * 100}%`,
                height: `${(now.h / box.h) * 100}%`,
                rotate: `${now.turn}deg`,
              }}
              onKeyDown={keys(({ x, y }, big) => {
                const by = big ? 40 : 4;
                return { x: now.x + x * by, y: now.y + y * by };
              })}
              onKeyUp={letGo}
              onBlur={letGo}
            />
          </div>
          {CORNERS.map(([x, y], i) => (
            <button
              key={i}
              type="button"
              className="ed-corner"
              role="slider"
              // One is enough for the keyboard.
              tabIndex={i === 2 ? 0 : -1}
              aria-hidden={i === 2 ? undefined : true}
              aria-label={`Size of ${name}`}
              aria-valuemin={1}
              aria-valuemax={300}
              aria-valuenow={size}
              aria-valuetext={`${size}% of the picture’s width`}
              title="Drag to resize"
              style={{
                ...handle((x * now.w) / 2, (y * now.h) / 2, '0px'),
                cursor:
                  CURSORS[
                    Math.round(
                      ((Math.atan2(y * now.h, x * now.w) * 180) / Math.PI + now.turn + 360) / 45,
                    ) % 4
                  ],
              }}
              onPointerDown={resize}
              onKeyDown={keys((step, big) => ({
                w: sized(now.w * (1 + (step.x - step.y) * (big ? 0.1 : 0.02))),
              }))}
              onKeyUp={letGo}
              onBlur={letGo}
            />
          ))}
          <button
            type="button"
            className="ed-knob"
            role="slider"
            aria-label={`Turn ${name}`}
            aria-valuemin={-180}
            aria-valuemax={180}
            aria-valuenow={Math.round(now.turn)}
            aria-valuetext={`${Math.round(now.turn)} degrees`}
            title="Drag to turn"
            style={handle(0, (knob * now.h) / 2, '26px')}
            onPointerDown={turn}
            onKeyDown={keys((step, big) => ({
              turn: now.turn + (step.x - step.y) * (big ? 15 : 1),
            }))}
            onKeyUp={letGo}
            onBlur={letGo}
          >
            <RotateCw aria-hidden className="i" size={13} />
          </button>
        </>
      )}
    </div>
  );
}

/** Where on the picture something is dropped, as a share of it; null when it's beside it. */
export function spotUnder(event: {
  clientX: number;
  clientY: number;
  target: EventTarget;
}): { x: number; y: number } | null {
  const frame = event.target instanceof Element ? event.target.closest('.ed-frame') : null;
  if (!frame) return null;
  const at = frame.getBoundingClientRect();
  return {
    x: within((event.clientX - at.left) / at.width, 0, 1),
    y: within((event.clientY - at.top) / at.height, 0, 1),
  };
}
