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
import { LockKeyhole, Move, RotateCw, WandSparkles } from 'lucide-react';
import { canPlace, isOn, placeOf, seenAt, sizeOf, spotOf, type Spot } from '../../lib/editor/draw';
import { driftAt, drifted, undrifted } from '../../lib/editor/effects';
import { figureOf } from '../../lib/editor/figures';
import {
  docEnd,
  MAX_WIDTH as MOST,
  MIN_WIDTH,
  newId,
  canvasOf,
  frameOf,
  type Clip,
} from '../../lib/editor/model';
import { setPlace } from '../../lib/editor/ops';
import { linesOf, moved, resized, type Grip, type Near } from '../../lib/editor/sizing';
import { PathLine } from './animate';
import { follow } from './drag';
import { nameOf } from './effects';
import { useClipMenu } from './menu';
import { useEditor } from './use-editor';

/** Within this many pixels of the screen it lines up with an edge, a middle, or something else. */
const PULL = 8;
/** Something thin can be picked up this many pixels beside it too. */
const THIN = 14;
const NOWHERE: Near = { x: null, y: null };
/** Within this many degrees it lines up with an eighth of a turn. */
const PULL_TURN = 3;

const CORNERS = [
  [-1, -1],
  [1, -1],
  [1, 1],
  [-1, 1],
] as const;
/** Only a shape has these: the rest keeps its proportions. */
const SIDES = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
] as const;
const CURSORS = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'] as const;

const rad = (degrees: number) => (degrees * Math.PI) / 180;
const within = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

/**
 * Over the preview: stickers and alerts can be picked up and moved, and the
 * selected one has corners to resize it and a round handle to turn it, unless
 * it is locked. A right-click has everything else that can be done. The
 * picture itself is drawn by drawFrame; this only shows what can be grabbed.
 * `children` lie under them: the boxes of the layout.
 */
export function Hands({
  children,
  onElement,
  onAnimate,
}: {
  children?: ReactNode;
  /** Shows what it can do by itself. */
  onAnimate: () => void;
  /** Shows the settings of what is selected. */
  onElement: () => void;
}) {
  const { session, state } = useEditor();
  const doc = state.history.now;
  const box = canvasOf(doc);
  const layer = useRef<HTMLDivElement>(null);
  const grip = useRef<HTMLDivElement>(null);
  /** Which of them show at the playhead, and how far they have moved. Text, so it only redraws when that changes. */
  const [shown, setShown] = useState('');
  const [guides, setGuides] = useState<Near>(NOWHERE);
  const { open: openMenu, menu } = useClipMenu(onElement, onAnimate);
  /** Which side the turning handle is on. It stays there during a drag. */
  const [side, setSide] = useState<number | null>(null);

  /** The tick whose picture is drawn. */
  const drawn = (tick: number) => Math.min(tick, Math.max(0, docEnd(session.doc) - 1));
  const seen = (tick: number): Clip[] =>
    seenAt(session.doc, drawn(tick)).filter(
      (clip) => canPlace(clip) && sizeOf(clip, state.assets.get(clip.asset)?.meta) !== null,
    );
  /** How far its effects have taken it by now. Not a shake: nobody could grab that. */
  const drift = (clip: Clip) => driftAt(clip, drawn(session.tick), frameOf(session.doc));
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
    drifted(
      spotOf(clip, sizeOf(clip, state.assets.get(clip.asset)?.meta)!, frameOf(session.doc)),
      drift(clip),
    );
  /** How a spot is written down: where it would be without its effects. */
  const placed = (clip: Clip, to: Spot) =>
    placeOf(
      undrifted(to, drift(clip)),
      frameOf(session.doc),
      Boolean(clip.figure) || clip.place?.h !== undefined,
    );
  /**
   * What is under the mouse, the front one first. A video under the others may
   * not show at all, so that one only counts when it is selected.
   */
  const under = (at: { x: number; y: number; each: number }): Clip[] =>
    seen(session.tick)
      .reverse()
      .filter((clip) => (clip.over ?? 0) >= 0 || clip.id === state.selected)
      .filter((clip) => {
        const to = spot(clip);
        const least = THIN * at.each;
        return isOn({ ...to, w: Math.max(to.w, least), h: Math.max(to.h, least) }, at.x, at.y);
      });
  /** What else there is to line up with. */
  const linesFor = (clip: Clip) =>
    linesOf(
      box,
      seen(session.tick)
        .filter((each) => each.id !== clip.id)
        .map(spot),
    );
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
    if (clip.locked) return;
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
        setGuides(NOWHERE);
        setSide(null);
      },
    );
  };

  /** The turning handle goes on the side where there is most room. */
  const sideOf = (at: Spot): number => (Math.cos(rad(at.turn)) >= 0 === at.y > box.h / 2 ? -1 : 1);

  const pickUp = (event: PointerDown) => {
    if (event.button !== 0) return;
    const start = point(event);
    const there = under(start);
    // The selected one can be moved from under another.
    const clip = there.find((each) => each.id === state.selected && !each.locked) ?? there[0];
    session.select(clip?.id ?? null);
    if (clip) carry(clip, start, event);
  };
  /** It goes where the mouse goes. */
  const carry = (clip: Clip, start: { x: number; y: number }, event: PointerDown) => {
    event.preventDefault();
    setTimeout(() => grip.current?.focus({ preventScroll: true }));
    const was = spot(clip);
    const lines = linesFor(clip);
    drag(
      clip,
      (at) => {
        const to = { ...was, x: was.x + at.x - start.x, y: was.y + at.y - start.y };
        const { spot: next, near } = moved(to, lines, PULL * at.each);
        setGuides(near);
        return next;
      },
      event,
    );
  };

  const selected = doc.clips.find(
    (clip) =>
      clip.id === state.selected && shown.split(',').some((each) => each.startsWith(`${clip.id} `)),
  );
  const now =
    selected && sizeOf(selected, state.assets.get(selected.asset)?.meta) ? spot(selected) : null;
  const locked = Boolean(selected?.locked);
  const long = Boolean(selected?.figure && figureOf(selected.figure.kind).long);

  /** It grows from the corner or side that is held; the one across stays where it is. */
  const resize = (grip: Grip) => (event: PointerDown) => {
    if (event.button !== 0 || !selected || !now) return;
    event.stopPropagation();
    event.preventDefault();
    const start = point(event);
    const lines = linesFor(selected);
    drag(
      selected,
      (at) => {
        const by = { x: at.x - start.x, y: at.y - start.y };
        const to = resized(now, grip, by, box, MIN_WIDTH, lines, PULL * at.each);
        setGuides(to.near);
        return to.spot;
      },
      event,
    );
  };
  /** The same with the keyboard: right and down make it bigger. */
  const grown = (grip: Grip, step: { x: number; y: number }, big: boolean): Spot => {
    const by = (step.x + (grip[0] && grip[1] ? -step.y : step.y)) * (big ? 0.1 : 0.02);
    const a = rad(now!.turn);
    const [w, h] = [grip[0] * now!.w * by, grip[1] * now!.h * by];
    const to = { x: w * Math.cos(a) - h * Math.sin(a), y: w * Math.sin(a) + h * Math.cos(a) };
    return resized(now!, grip, to, box, MIN_WIDTH).spot;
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
  const handle = (dx: number, dy: number, more: string, aside = 0): CSSProperties => {
    const a = rad(now!.turn);
    const x = now!.x + dx * Math.cos(a) - dy * Math.sin(a);
    const y = now!.y + dx * Math.sin(a) + dy * Math.cos(a);
    // As far as the handle sticks out, away from the middle. Two that are
    // beside each other go along its side, and stay on the picture together.
    const room = Math.abs(aside);
    const at = (share: number, out: number, along: number) =>
      `calc(clamp(${room}px, calc(${share * 100}% + ${out} * ${more}), calc(100% - ${room}px)) + ${along * aside}px)`;
    return {
      left: at(x / box.w, Math.sin(a) * -Math.sign(dy), Math.cos(a)),
      top: at(y / box.h, Math.cos(a) * Math.sign(dy), Math.sin(a)),
    };
  };
  const name = (selected && nameOf(selected, state.assets)) ?? '';
  const size = now ? Math.round((now.w / box.w) * 100) : 0;
  const knob = now ? (side ?? sideOf(now)) : 1;
  const cursorOf = ([x, y]: Grip) =>
    CURSORS[
      Math.round(((Math.atan2(y * now!.h, x * now!.w) * 180) / Math.PI + now!.turn + 360) / 45) % 4
    ];

  const layers = (
    <div
      ref={layer}
      className="ed-hands"
      data-any={shown ? '' : undefined}
      onPointerDownCapture={(event) => {
        // A sticker lies over the boxes of the layout, but not over their handles.
        if (!(event.target as Element).closest('.ed-box-in')) return;
        const at = point(event);
        // A video over the others can cover all of them, so that only counts when it is selected.
        const there = under(at).filter((clip) => !clip.over || clip.id === state.selected);
        if (!there.length) return;
        event.stopPropagation();
        pickUp(event);
      }}
      onPointerDown={pickUp}
      onContextMenu={(event) => {
        const grabbed = (event.target as Element).closest('.ed-corner, .ed-knob, .ed-grip');
        // From the keyboard it is for what has the focus.
        const clip = grabbed && selected ? selected : under(point(event))[0];
        if (!clip) return;
        session.pause();
        openMenu(event, clip, 'picture');
      }}
      onPointerMove={(event) => {
        if (event.buttons || !layer.current) return;
        const at = point(event);
        const [over] = shown ? under(at) : [];
        layer.current.style.cursor = !over ? '' : over.locked ? 'default' : 'move';
      }}
    >
      {children}
      {guides.x !== null && (
        <i className="ed-guide" data-way="down" style={{ left: `${(guides.x / box.w) * 100}%` }} />
      )}
      {guides.y !== null && (
        <i className="ed-guide" data-way="across" style={{ top: `${(guides.y / box.h) * 100}%` }} />
      )}
      {selected && now && (
        <>
          {!state.playing && <PathLine clip={selected} />}
          {!state.playing && (
            <button
              type="button"
              className="ed-animate-it"
              style={handle(0, (-knob * now.h) / 2, '26px')}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={onAnimate}
            >
              <WandSparkles aria-hidden className="i" size={14} />
              Animate
            </button>
          )}
          <div className="ed-grip-in">
            <div
              ref={grip}
              className="ed-grip"
              data-locked={locked ? '' : undefined}
              tabIndex={0}
              role="group"
              aria-label={`${name} on the picture. ${locked ? 'It is locked.' : 'Move it with the arrow keys.'}`}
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
          {locked && (
            <button
              type="button"
              className="ed-knob ed-locked"
              aria-label={`Unlock ${name}`}
              title="It can’t be moved. Click to unlock it."
              style={handle(0, (knob * now.h) / 2, '26px')}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={() => session.lock([selected.id], false)}
            >
              <LockKeyhole aria-hidden className="i" size={13} />
            </button>
          )}
          {(locked || long ? [] : CORNERS).map(([x, y], i) => (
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
                cursor: cursorOf([x, y]),
              }}
              onPointerDown={resize([x, y])}
              onKeyDown={keys((step, big) => grown([x, y], step, big))}
              onKeyUp={letGo}
              onBlur={letGo}
            />
          ))}
          {(locked || !selected.figure ? [] : SIDES)
            .filter(([, y]) => !long || y === 0)
            .map(([x, y]) => (
              <button
                key={`${x} ${y}`}
                type="button"
                className="ed-corner ed-side"
                role="slider"
                // One for each way is enough for the keyboard.
                tabIndex={x + y > 0 ? 0 : -1}
                aria-hidden={x + y > 0 ? undefined : true}
                aria-label={x ? `Width of ${name}` : `Height of ${name}`}
                aria-valuemin={1}
                aria-valuemax={MOST}
                aria-valuenow={Math.round(x ? now.w : now.h)}
                title={x ? 'Drag to make it wider or narrower' : 'Drag to make it higher or lower'}
                style={{
                  ...handle((x * now.w) / 2, (y * now.h) / 2, '0px'),
                  cursor: cursorOf([x, y]),
                }}
                onPointerDown={resize([x, y])}
                onKeyDown={keys((step, big) => grown([x, y], step, big))}
                onKeyUp={letGo}
                onBlur={letGo}
              />
            ))}
          {!locked && (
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
              style={handle(0, (knob * now.h) / 2, '28px', 19)}
              onPointerDown={turn}
              onKeyDown={keys((step, big) => ({
                turn: now.turn + (step.x - step.y) * (big ? 15 : 1),
              }))}
              onKeyUp={letGo}
              onBlur={letGo}
            >
              <RotateCw aria-hidden className="i" size={16} />
            </button>
          )}
          {!locked && (
            <button
              type="button"
              className="ed-knob"
              // With the keyboard its frame does the same.
              tabIndex={-1}
              aria-hidden
              title="Drag to move"
              style={handle(0, (knob * now.h) / 2, '28px', -19)}
              onPointerDown={(event) => {
                if (event.button !== 0) return;
                event.stopPropagation();
                carry(selected, point(event), event);
              }}
            >
              <Move aria-hidden className="i" size={16} />
            </button>
          )}
        </>
      )}
    </div>
  );
  // Beside it, not in it: a click in the menu isn't one on the picture.
  return (
    <>
      {layers}
      {menu}
    </>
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
