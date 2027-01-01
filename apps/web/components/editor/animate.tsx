'use client';

import { useRef, useState, type PointerEvent as PointerDown } from 'react';
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Blend,
  HeartPulse,
  Move,
  Newspaper,
  PartyPopper,
  PenLine,
  RotateCw,
  Scan,
  Vibrate,
  Waves,
  X,
  type LucideIcon,
} from 'lucide-react';
import { offBy, thinned, wholeAt } from '../../lib/editor/effects';
import {
  MAX_POINTS,
  newId,
  PINS,
  SIZE,
  TICKS,
  type Clip,
  type Fx,
  type Path,
  type Pin,
} from '../../lib/editor/model';
import { setFx } from '../../lib/editor/ops';
import { follow } from './drag';
import { nameOf, seconds, TryOut } from './effects';
import { Choices, Slider } from './parts';
import { useEditor } from './use-editor';

/**
 * What a sticker, shape or alert does by itself: the Animate menu in the VFX
 * tab, and drawing a path for it on the preview.
 */

type MoveId =
  | 'pulse'
  | 'wiggle'
  | 'rotate'
  | 'shake'
  | 'fade'
  | 'pop'
  | 'up'
  | 'down'
  | 'side'
  | 'scrap'
  | 'zoom'
  | 'move';

/** Appearing and disappearing at full intensity takes this long. */
const LONG_EDGE = 2 * TICKS;
/** A zoom over the whole length makes it at most this many times bigger. */
const MOST_ZOOM = 2;
/** On something longer, once over its whole length is too slow to see. */
const LONG = 10 * TICKS;

interface Animation {
  id: MoveId;
  name: string;
  icon: LucideIcon;
  /** How strong it is, from 0 to 1; undefined when it is off. */
  of: (fx: Fx) => number | undefined;
  /** How that is written down; undefined takes it away. */
  make: (by: number | undefined, fx: Fx, clip: Clip) => Partial<Fx>;
  /** What it starts with. */
  usual: number;
}

const edge = (how: 'fade' | 'pop'): Pick<Animation, 'of' | 'make'> => ({
  of: ({ enter, leave }) => {
    const has = enter?.how === how ? enter : leave?.how === how ? leave : undefined;
    return has && Math.min(1, has.len / LONG_EDGE);
  },
  make: (by, { enter, leave }) => {
    if (by === undefined) {
      return {
        enter: enter?.how === how ? undefined : enter,
        leave: leave?.how === how ? undefined : leave,
      };
    }
    const to = { how, len: Math.round(by * LONG_EDGE) };
    const has = enter?.how === how || leave?.how === how;
    return {
      enter: !has || enter?.how === how ? to : enter,
      leave: !has || leave?.how === how ? to : leave,
    };
  },
});
const pan = (...ways: readonly ('up' | 'down' | 'left' | 'right')[]) => ({
  of: (fx: Fx) => (fx.pan && ways.includes(fx.pan.way) ? fx.pan.by : undefined),
  make: (by: number | undefined, { pan: now }: Fx): Partial<Fx> => ({
    pan:
      by === undefined
        ? undefined
        : { way: now && ways.includes(now.way) ? now.way : ways[0]!, by },
  }),
});
const plain = (id: 'pulse' | 'wiggle' | 'rotate' | 'shake' | 'scrap') => ({
  of: (fx: Fx) => fx[id],
  make: (by: number | undefined): Partial<Fx> => ({ [id]: by }),
});

const GROUPS: readonly { title: string; all: readonly Animation[] }[] = [
  {
    title: 'All the time',
    all: [
      { id: 'pulse', name: 'Pulse', icon: HeartPulse, usual: 0.3, ...plain('pulse') },
      { id: 'wiggle', name: 'Wiggle', icon: Waves, usual: 0.3, ...plain('wiggle') },
      { id: 'rotate', name: 'Rotate', icon: RotateCw, usual: 0.3, ...plain('rotate') },
      { id: 'shake', name: 'Shake', icon: Vibrate, usual: 0.4, ...plain('shake') },
    ],
  },
  {
    title: 'When it appears',
    all: [
      { id: 'fade', name: 'Fade', icon: Blend, usual: 0.4, ...edge('fade') },
      { id: 'up', name: 'Pan up', icon: ArrowUp, usual: 0.5, ...pan('up') },
      { id: 'down', name: 'Pan down', icon: ArrowDown, usual: 0.5, ...pan('down') },
      { id: 'side', name: 'Side pan', icon: ArrowRight, usual: 0.5, ...pan('right', 'left') },
      { id: 'scrap', name: 'Scrapbook', icon: Newspaper, usual: 0.5, ...plain('scrap') },
      { id: 'pop', name: 'Pop', icon: PartyPopper, usual: 0.3, ...edge('pop') },
    ],
  },
  {
    title: 'Zoom and move',
    all: [
      {
        id: 'zoom',
        name: 'Zoom',
        icon: Scan,
        usual: 0.15,
        of: ({ zoom }) => zoom && zoom.by / MOST_ZOOM,
        make: (by, { zoom }, { len }) => ({
          zoom:
            by === undefined
              ? undefined
              : {
                  way: 'in',
                  ...(!zoom && len > LONG && { swings: true }),
                  ...zoom,
                  by: by * MOST_ZOOM,
                },
        }),
      },
      {
        id: 'move',
        name: 'Move',
        icon: Move,
        usual: 0.15,
        of: ({ move }) => move?.by,
        make: (by, { move }, { len }) => ({
          move:
            by === undefined
              ? undefined
              : { way: 'up', ...(!move && len > LONG && { swings: true }), ...move, by },
        }),
      },
    ],
  },
];

const PACE = [
  ['once', 'Once'],
  ['swings', 'Back and forth'],
] as const;
const PIN_NAMES: Record<Pin, string> = {
  tl: 'Top left',
  tr: 'Top right',
  c: 'Center',
  bl: 'Bottom left',
  br: 'Bottom right',
};
const NOTHING: Fx = {
  pulse: undefined,
  wiggle: undefined,
  rotate: undefined,
  shake: undefined,
  pan: undefined,
  scrap: undefined,
  path: undefined,
  zoom: undefined,
  move: undefined,
  enter: undefined,
  leave: undefined,
};

/** What only some of them have besides their intensity. */
function More({
  id,
  fx,
  len,
  onPick,
}: {
  id: MoveId;
  fx: Fx;
  len: number;
  onPick: (patch: Partial<Fx>, show?: 'start' | 'end') => void;
}) {
  const { enter, leave, pan, zoom, move } = fx;
  if (id === 'fade' || id === 'pop') {
    const [comes, goes] = [enter?.how === id, leave?.how === id];
    const edge = (comes ? enter : leave)!;
    return (
      <Choices
        label="When"
        options={[
          ['both', 'Both'],
          ['enter', 'Appearing'],
          ['leave', 'Disappearing'],
        ]}
        on={comes && goes ? 'both' : comes ? 'enter' : 'leave'}
        onPick={(when) =>
          onPick(
            {
              enter: when !== 'leave' ? edge : comes ? undefined : enter,
              leave: when !== 'enter' ? edge : goes ? undefined : leave,
            },
            when === 'leave' ? 'end' : 'start',
          )
        }
      />
    );
  }
  if (id === 'side' && pan) {
    return (
      <Choices
        label="Comes from"
        options={[
          ['right', 'The left'],
          ['left', 'The right'],
        ]}
        on={pan.way === 'left' ? 'left' : 'right'}
        onPick={(way) => onPick({ pan: { ...pan, way } })}
      />
    );
  }
  const own = id === 'zoom' ? zoom : id === 'move' ? move : undefined;
  if (!own) return null;
  const often = (swings?: true): Partial<Fx> =>
    id === 'zoom' ? { zoom: { ...zoom!, swings } } : { move: { ...move!, swings } };
  return (
    <>
      {id === 'zoom' ? (
        <Choices
          label="Which way"
          options={[
            ['in', 'Bigger'],
            ['out', 'Smaller'],
          ]}
          on={zoom!.way}
          onPick={(way) => onPick({ zoom: { ...zoom!, way } })}
        />
      ) : (
        <Choices
          label="Which way"
          options={[
            ['up', 'Up'],
            ['down', 'Down'],
            ['left', 'Left'],
            ['right', 'Right'],
          ]}
          on={move!.way}
          onPick={(way) => onPick({ move: { ...move!, way } })}
        />
      )}
      <Choices
        label="How often"
        options={PACE}
        on={own.swings ? 'swings' : 'once'}
        onPick={(pace) => onPick(often(pace === 'swings' || undefined))}
      />
      {!own.swings && len > LONG && (
        <p className="n-hint">
          Once takes all {seconds(len)} it is there, so you hardly see it go. Back and forth is
          quicker.
        </p>
      )}
    </>
  );
}

/** Which point of it goes along the path, laid out like the picture itself. */
function PinPicker({ on, onPick }: { on: Pin; onPick: (pin: Pin) => void }) {
  return (
    <fieldset className="ed-choices ed-live">
      <legend>
        Point that follows your path: <b>{PIN_NAMES[on].toLowerCase()}</b>
      </legend>
      <div className="ed-pins">
        {PINS.map((pin) => (
          <button
            key={pin}
            type="button"
            data-pin={pin}
            aria-label={PIN_NAMES[pin]}
            title={PIN_NAMES[pin]}
            aria-pressed={pin === on}
            onClick={() => onPick(pin)}
          />
        ))}
      </div>
    </fieldset>
  );
}

/** The path somebody draws by dragging it over the preview. */
function Custom({
  clip,
  slide,
  onPick,
}: {
  clip: Clip;
  slide: (patch: Partial<Fx>, key: string) => void;
  onPick: (patch: Partial<Fx>) => void;
}) {
  const { session, state } = useEditor();
  const path = clip.fx?.path;
  const tracing = state.tracing?.id === clip.id ? state.tracing : null;
  const pin = tracing?.pin ?? path?.pin ?? 'c';
  const change = (patch: Partial<Path>) => path && onPick({ path: { ...path, ...patch } });
  return (
    <div className="ed-fx" data-on={path || tracing ? '' : undefined}>
      <div>
        <span className="ed-about">
          <b>Custom animation</b>
          <small>Drag it over the preview, and it goes exactly that way.</small>
        </span>
        {path && !tracing && (
          <button
            type="button"
            className="n-btn n-btn-ghost n-btn-sm n-btn-icon"
            aria-label="Remove Custom animation"
            title="Remove"
            onClick={() => session.changeFx([clip.id], { path: undefined })}
          >
            <X aria-hidden className="i" size={16} />
          </button>
        )}
      </div>
      {(path || tracing) && (
        <PinPicker
          on={pin}
          onPick={(to) => (tracing ? session.trace(clip.id, to) : session.changePin(clip.id, to))}
        />
      )}
      {tracing ? (
        <>
          <p className="n-hint" role="status">
            Press on the preview and drag. The point stays under your mouse, as fast as you go. Let
            go when you’re done. It can take up to {seconds(clip.len)}, as long as it is there.
          </p>
          <button type="button" className="n-btn n-btn-sm" onClick={() => session.trace(null)}>
            Cancel
          </button>
        </>
      ) : (
        <>
          {path && (
            <>
              <Slider
                label="Intensity"
                value={Math.round(path.by * 100)}
                shown={String(Math.round(path.by * 100))}
                min={0}
                max={100}
                onChange={(value) => slide({ path: { ...path, by: value / 100 } }, 'path')}
              />
              <p className="n-hint">100 is the path as you drew it. Lower makes it smaller.</p>
              <Choices
                label="Speed"
                options={[
                  ['own', 'As I dragged'],
                  ['even', 'Steady'],
                ]}
                on={path.even ? 'even' : 'own'}
                onPick={(id) => change({ even: id === 'even' || undefined })}
              />
              <Choices
                label="At the end"
                options={[
                  ['stay', 'Stay there'],
                  ['again', 'Start again'],
                ]}
                on={path.again ? 'again' : 'stay'}
                onPick={(id) => change({ again: id === 'again' || undefined })}
              />
            </>
          )}
          <button
            type="button"
            className={`n-btn n-btn-sm ${path ? '' : 'n-btn-go'}`}
            onClick={() => session.trace(clip.id, pin)}
          >
            <PenLine aria-hidden className="i" size={15} />
            {path ? 'Drag a new path' : 'Drag a path'}
          </button>
        </>
      )}
    </div>
  );
}

/** With more selected, all of them get the same; it shows the last one. */
export function Animate({ clips }: { clips: readonly Clip[] }) {
  const { session, state } = useEditor();
  const clip = clips.find((each) => each.id === state.selected) ?? clips[0]!;
  const ids = clips.map((each) => each.id);
  const name = nameOf(clip, state.assets) ?? '';
  // On a side that was cut off, nothing appears or disappears.
  const whole = wholeAt(clip);
  const fx: Fx = {
    ...clip.fx,
    enter: whole.start ? clip.fx?.enter : undefined,
    leave: whole.end ? clip.fx?.leave : undefined,
    ...(!whole.start && { pan: undefined, scrap: undefined }),
  };
  /** A click shows what it does; a slider is left alone until Play it. */
  const pick = (patch: Partial<Fx>, show: 'start' | 'end' | false = 'start') => {
    session.changeFx(ids, patch);
    if (show) session.tryOut(clip.id, show);
  };
  const slide = (patch: Partial<Fx>, key: string) => session.changeFx(ids, patch, key);
  return (
    <section className="ed-sec ed-own ed-animate" aria-label="Animate">
      <h3 className="cut" title={name}>
        {clips.length > 1 ? `Animate these ${clips.length}` : `Animate “${name}”`}
      </h3>
      <p className="n-hint">Click to add one, and again to take it off. They can be combined.</p>
      {GROUPS.map(({ title, all }) => (
        <div key={title} className="ed-moves" role="group" aria-label={title}>
          <h4>{title}</h4>
          <ul>
            {all.map(({ id, name: called, icon: Icon, of, make, usual }) => {
              const on = of(fx) !== undefined;
              return (
                <li key={id}>
                  <button
                    type="button"
                    className="ed-move"
                    data-move={id}
                    aria-pressed={on}
                    onClick={() => pick(make(on ? undefined : usual, fx, clip), !on && 'start')}
                  >
                    <span aria-hidden>
                      <Icon className="i" size={24} />
                    </span>
                    {called}
                  </button>
                </li>
              );
            })}
          </ul>
          {all
            .filter(({ of }) => of(fx) !== undefined)
            .map(({ id, name: called, of, make }) => {
              const value = Math.round(of(fx)! * 100);
              return (
                <div key={id} className="ed-fx" data-on="">
                  <Slider
                    label={`${called} intensity`}
                    value={value}
                    shown={String(value)}
                    min={0}
                    max={100}
                    onChange={(to) => slide(make(to / 100, fx, clip), id)}
                  />
                  <More id={id} fx={fx} len={clip.len} onPick={pick} />
                </div>
              );
            })}
        </div>
      ))}
      {clips.length === 1 && <Custom clip={clip} slide={slide} onPick={pick} />}
      <div className="ed-row">
        <TryOut id={clip.id} />
        <button
          type="button"
          className="n-btn n-btn-sm"
          disabled={clips.every((each) => !each.fx)}
          onClick={() => pick(NOTHING, false)}
        >
          Remove animations
        </button>
      </div>
    </section>
  );
}

/** A path on the preview, from its start to where it ends. */
export function PathLine({ clip }: { clip: Clip }) {
  const { session } = useEditor();
  const path = clip.fx?.path;
  const home = path && session.homeOf(clip, path.pin);
  if (!path || !home) return null;
  const { w, h } = SIZE[session.doc.shape];
  const at = path.points.map(([, x, y]) => [home.x + x * path.by * w, home.y + y * path.by * h]);
  return <Line at={at} />;
}
function Line({ at }: { at: readonly (readonly number[])[] }) {
  const { session } = useEditor();
  const { w, h } = SIZE[session.doc.shape];
  const line = at.map((point) => point.map((n) => Math.round(n)).join()).join(' ');
  const [first] = at;
  return (
    <svg aria-hidden className="ed-path" viewBox={`0 0 ${w} ${h}`}>
      <polyline points={line} />
      <polyline points={line} />
      {first && <circle cx={first[0]} cy={first[1]} r={Math.max(w, h) / 160} />}
    </svg>
  );
}

/** Over the preview while a path is drawn: what is dragged follows the mouse, and that is kept. */
export function Trace() {
  const { session, state } = useEditor();
  const layer = useRef<HTMLDivElement>(null);
  const [drawn, setDrawn] = useState<readonly (readonly number[])[]>([]);
  const { tracing } = state;
  const clip = state.history.now.clips.find((each) => each.id === tracing?.id);
  const home = clip && tracing && session.homeOf(clip, tracing.pin);
  if (!clip || !tracing || !home) return null;
  const { w, h } = SIZE[session.doc.shape];
  const { pin } = tracing;
  const last = drawn[drawn.length - 1] ?? [home.x, home.y];

  const drag = (event: PointerDown) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const base = session.doc;
    const was = clip.fx?.path;
    const key = `path:${newId()}`;
    const begun = event.timeStamp;
    /** When, and where, in the sizes of SIZE. */
    const points: [number, number, number][] = [];
    const show = (x: number, y: number) =>
      // Only the path: nothing else moves it away from the mouse.
      session.apply(
        setFx(base, [clip.id], {
          ...NOTHING,
          path: { points: [[0, offBy((x - home.x) / w), offBy((y - home.y) / h)]], pin, by: 1 },
        }),
        key,
      );
    const put = (at: { clientX: number; clientY: number; timeStamp: number }) => {
      const box = layer.current?.getBoundingClientRect();
      if (!box) return;
      const x = ((at.clientX - box.left) / box.width) * w;
      const y = ((at.clientY - box.top) / box.height) * h;
      const t = Math.max(0, Math.round(((at.timeStamp - begun) / 1000) * TICKS));
      // Of two at the same moment the last one counts.
      if (points.length && points[points.length - 1]![0] >= t) points.pop();
      points.push([points.length ? t : 0, x, y]);
      setDrawn(points.map(([, px, py]) => [px, py]));
      show(x, y);
    };
    session.hold();
    put(event);
    follow(put, (cancelled) => {
      const [, x, y] = points[points.length - 1]!;
      const end = Math.round(((performance.now() - begun) / 1000) * TICKS);
      const far = Math.max(...points.map(([, px, py]) => Math.hypot(px - x, py - y)));
      setDrawn([]);
      // Only a click is no path.
      if (cancelled || far < 4) {
        session.apply(base, key);
        session.settle();
        session.letGo();
        return;
      }
      // Holding still at the end is part of it.
      if (end > points[points.length - 1]![0] + TICKS / 5) points.push([end, x, y]);
      const time = points[points.length - 1]![0];
      // It has to be done before the sticker is gone.
      const pace = Math.min(1, clip.len / Math.max(1, time));
      const path: Path = {
        points: thinned(points, 1, MAX_POINTS).map(([t, px, py]) => [
          Math.round(t * pace),
          offBy((px - home.x) / w),
          offBy((py - home.y) / h),
        ]),
        pin,
        by: 1,
        ...(was?.even && { even: true }),
        ...(was?.again && { again: true }),
      };
      session.apply(setFx(base, [clip.id], { path }, true), key);
      session.settle();
      session.letGo();
      session.trace(null);
      session.tryOut(clip.id, 'start');
    });
  };
  return (
    <div ref={layer} className="ed-aim ed-trace" onPointerDown={drag}>
      {drawn.length > 0 ? <Line at={drawn} /> : <PathLine clip={clip} />}
      <span
        className="ed-trace-pin"
        style={{ left: `${(last[0]! / w) * 100}%`, top: `${(last[1]! / h) * 100}%` }}
      />
      {drawn.length === 0 && <p>Press and drag to draw the path</p>}
    </div>
  );
}
