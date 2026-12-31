'use client';

import {
  useEffect,
  useRef,
  type CSSProperties,
  type KeyboardEvent as KeyDown,
  type PointerEvent as PointerDown,
  type ReactNode,
} from 'react';
import { Crosshair, Play, Trash2, Vibrate, ZoomIn, ZoomOut, type LucideIcon } from 'lucide-react';
import { canPlace } from '../../lib/editor/draw';
import { aimOf, EFFECT_NAMES, wholeAt } from '../../lib/editor/effects';
import {
  docEnd,
  EFFECTS,
  MAX_TICKS,
  newId,
  TICKS,
  type Asset,
  type Clip,
  type Doc,
  type EffectKind,
  type Fx,
} from '../../lib/editor/model';
import { remove, trim } from '../../lib/editor/ops';
import { follow } from './drag';
import { useEditor } from './use-editor';

/**
 * The VFX tab: effects that go on the videos, each a piece on the timeline,
 * and what the selected sticker or alert does by itself.
 */

export const EFFECT_ICONS: Record<EffectKind, LucideIcon> = {
  in: ZoomIn,
  out: ZoomOut,
  to: Crosshair,
  shake: Vibrate,
};
const ABOUT: Record<EffectKind, string> = {
  in: 'Comes slowly closer to the middle.',
  out: 'Starts close and slowly goes back.',
  to: 'Zooms to a spot you pick on the preview.',
  shake: 'Rattles the picture, like for a jump scare.',
};

const seconds = (ticks: number) => `${(ticks / TICKS).toFixed(1)} s`;

function Slider({
  label,
  value,
  shown,
  min,
  max,
  step = 1,
  onChange,
}: {
  label: string;
  value: number;
  shown: string;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
}) {
  const { session } = useEditor();
  const at = Math.min(max, Math.max(min, value));
  return (
    <label className="ed-slide">
      <span>
        {label} <b className="num">{shown}</b>
      </span>
      <input
        type="range"
        className="n-range"
        min={min}
        max={max}
        step={step}
        value={at}
        aria-valuetext={shown}
        style={{ '--v': `${((at - min) / (max - min)) * 100}%` } as CSSProperties}
        onChange={(event) => onChange(Number(event.target.value))}
        onPointerUp={() => session.settle()}
        onBlur={() => session.settle()}
      />
    </label>
  );
}

function Choices<T extends string>({
  label,
  options,
  on,
  onPick,
}: {
  label: string;
  options: readonly (readonly [T, string])[];
  on: T;
  onPick: (id: T) => void;
}) {
  return (
    <fieldset className="ed-choices ed-live">
      <legend>{label}</legend>
      <div>
        {options.map(([id, name]) => (
          <button
            key={id}
            type="button"
            className="n-pick"
            aria-pressed={id === on}
            onClick={() => onPick(id)}
          >
            {name}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

function TryOut({ id }: { id: string }) {
  const { session } = useEditor();
  return (
    <button type="button" className="n-btn n-btn-sm" onClick={() => session.tryOut(id)}>
      <Play aria-hidden className="i" size={15} />
      Play it
    </button>
  );
}

const LONGEST = 10 * TICKS;
const SHORTEST = 12;

/** The selected effect on the Effects line. With more selected, all of them get the same. */
function EffectSettings({ clip }: { clip: Clip }) {
  const { session, state } = useEditor();
  const effect = clip.effect!;
  const { kind, by } = effect;
  const picked = session.picked.filter((each) => each.effect);
  const ids = picked.map((each) => each.id);
  const percent = Math.round(by * 100);
  const aiming = state.aiming === clip.id;
  // The end of the slider stays where it is while a long one is made shorter.
  const longest = useRef(LONGEST);
  longest.current = Math.max(longest.current, clip.len);
  /** Goes from what it was before the slider was touched, so back is really back. */
  const before = useRef<{ from: Doc; made: Doc } | null>(null);
  const lengthen = (len: number) => {
    const from = before.current?.made === session.doc ? before.current.from : session.doc;
    const made = picked.reduce(
      (doc, each) => trim(doc, each.id, 'end', each.start + len, MAX_TICKS),
      from,
    );
    session.apply(made, `length:${ids.join()}`);
    before.current = { from, made: session.doc };
  };
  return (
    <section className="ed-sec">
      <h3>{picked.length > 1 ? `${picked.length} effects` : `Selected: ${EFFECT_NAMES[kind]}`}</h3>
      {kind === 'to' &&
        picked.length === 1 &&
        (aiming ? (
          <>
            <p className="n-hint" role="status">
              Click the spot on the preview, or drag the target there. The box is what you’ll see.
            </p>
            <button
              type="button"
              className="n-btn n-btn-sm n-btn-go"
              onClick={() => {
                session.aim(null);
                session.tryOut(clip.id);
              }}
            >
              Done
            </button>
          </>
        ) : (
          <button type="button" className="n-btn n-btn-sm" onClick={() => session.aim(clip.id)}>
            <Crosshair aria-hidden className="i" size={16} />
            Aim it again
          </button>
        ))}
      <Slider
        label="Strength"
        value={percent}
        shown={kind === 'shake' ? `${percent}%` : `${percent}% closer`}
        min={5}
        max={kind === 'shake' ? 100 : 200}
        step={5}
        onChange={(value) => session.changeEffect(ids, { by: value / 100 }, 'by')}
      />
      <Slider
        label="Length"
        value={clip.len}
        shown={seconds(clip.len)}
        min={SHORTEST}
        max={longest.current}
        step={6}
        onChange={lengthen}
      />
      {(kind === 'in' || kind === 'to') && (
        <Choices
          label="At the end"
          options={[
            ['back', 'Glide back'],
            ['jump', 'Jump back'],
          ]}
          on={effect.jump ? 'jump' : 'back'}
          onPick={(id) => session.changeEffect(ids, { jump: id === 'jump' || undefined })}
        />
      )}
      {!aiming && (
        <div className="ed-row">
          <TryOut id={clip.id} />
          <button
            type="button"
            className="n-btn n-btn-sm"
            // Not what else is selected.
            onClick={() => session.apply(ids.reduce((doc, each) => remove(doc, each), session.doc))}
          >
            <Trash2 aria-hidden className="i" size={15} />
            Remove
          </button>
        </div>
      )}
    </section>
  );
}

const NEW_FX = {
  zoom: { way: 'in', by: 0.3 },
  move: { way: 'up', by: 0.15 },
  shake: 0.4,
} as const satisfies Fx;
/** How long appearing takes until that is changed. */
const EDGE = 24;

/** An effect that is on or off, with its settings under it while it is on. */
function Part({
  name,
  about,
  on,
  onTurn,
  children,
}: {
  name: string;
  about: string;
  on: boolean;
  onTurn: (on: boolean) => void;
  children: ReactNode;
}) {
  return (
    <div className="ed-fx" data-on={on ? '' : undefined}>
      <div>
        <span className="ed-about">
          <b>{name}</b>
          <small>{about}</small>
        </span>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label={name}
          className="n-switch"
          onClick={() => onTurn(!on)}
        />
      </div>
      {on && children}
    </div>
  );
}

const PACE = [
  ['once', 'Once'],
  ['swings', 'Back and forth'],
] as const;
const EDGES = [
  ['none', 'At once'],
  ['fade', 'Fade'],
  ['pop', 'Pop'],
] as const;

/** What the selected sticker does. With more selected, all of them get the same; it shows the last one. */
function ElementEffects({ clips }: { clips: readonly Clip[] }) {
  const { session, state } = useEditor();
  const clip = clips.find((each) => each.id === state.selected) ?? clips[0]!;
  const fx: Fx = clip.fx ?? {};
  const ids = clips.map((each) => each.id);
  const name = state.assets.get(clip.asset)?.name ?? '';
  /** A click shows what it does; a slider is left alone until Play it. */
  const pick = (patch: Partial<Fx>, show: 'start' | 'end' | false = 'start') => {
    session.changeFx(ids, patch);
    if (show) session.tryOut(clip.id, show);
  };
  /** On a side that was cut off, nothing appears or disappears. */
  const whole = wholeAt(clip);
  const enter = whole.start ? fx.enter : undefined;
  const leave = whole.end ? fx.leave : undefined;
  const slide = (patch: Partial<Fx>, key: string) => session.changeFx(ids, patch, key);
  const edge = (which: 'enter' | 'leave') => (id: 'none' | 'fade' | 'pop') =>
    pick(
      {
        [which]: id === 'none' ? undefined : { how: id, len: (enter ?? leave)?.len ?? EDGE },
      },
      id !== 'none' && (which === 'enter' ? 'start' : 'end'),
    );
  const long = (enter ?? leave)?.len;
  const { zoom, move, shake } = fx;
  return (
    <section className="ed-sec">
      <h3 className="cut" title={name}>
        {clips.length > 1 ? `On these ${clips.length} elements` : `On “${name}”`}
      </h3>
      <Part
        name="Zoom"
        about="It slowly gets bigger or smaller."
        on={Boolean(zoom)}
        onTurn={(on) => pick({ zoom: on ? NEW_FX.zoom : undefined }, on && 'start')}
      >
        {zoom && (
          <>
            <Choices
              label="Which way"
              options={[
                ['in', 'Bigger'],
                ['out', 'Smaller'],
              ]}
              on={zoom.way}
              onPick={(way) => pick({ zoom: { ...zoom, way } })}
            />
            <Slider
              label="Strength"
              value={Math.round(zoom.by * 100)}
              shown={`${Math.round(zoom.by * 100)}%`}
              min={5}
              max={200}
              step={5}
              onChange={(value) => slide({ zoom: { ...zoom, by: value / 100 } }, 'zoom')}
            />
            <Choices
              label="How often"
              options={PACE}
              on={zoom.swings ? 'swings' : 'once'}
              onPick={(id) => pick({ zoom: { ...zoom, swings: id === 'swings' || undefined } })}
            />
          </>
        )}
      </Part>
      <Part
        name="Move"
        about="It glides away from where you put it."
        on={Boolean(move)}
        onTurn={(on) => pick({ move: on ? NEW_FX.move : undefined }, on && 'start')}
      >
        {move && (
          <>
            <Choices
              label="Which way"
              options={[
                ['up', 'Up'],
                ['down', 'Down'],
                ['left', 'Left'],
                ['right', 'Right'],
              ]}
              on={move.way}
              onPick={(way) => pick({ move: { ...move, way } })}
            />
            <Slider
              label="How far"
              value={Math.round(move.by * 100)}
              shown={`${Math.round(move.by * 100)}% of the picture`}
              min={1}
              max={100}
              onChange={(value) => slide({ move: { ...move, by: value / 100 } }, 'move')}
            />
            <Choices
              label="How often"
              options={PACE}
              on={move.swings ? 'swings' : 'once'}
              onPick={(id) => pick({ move: { ...move, swings: id === 'swings' || undefined } })}
            />
          </>
        )}
      </Part>
      <Part
        name="Shake"
        about="From a light wobble to a strong one."
        on={shake !== undefined}
        onTurn={(on) => pick({ shake: on ? NEW_FX.shake : undefined }, on && 'start')}
      >
        <Slider
          label="Strength"
          value={Math.round((shake ?? 0) * 100)}
          shown={`${Math.round((shake ?? 0) * 100)}%`}
          min={5}
          max={100}
          step={5}
          onChange={(value) => slide({ shake: value / 100 }, 'shake')}
        />
      </Part>
      <Choices
        label="How it appears"
        options={EDGES}
        on={enter?.how ?? 'none'}
        onPick={edge('enter')}
      />
      <Choices
        label="How it disappears"
        options={EDGES}
        on={leave?.how ?? 'none'}
        onPick={edge('leave')}
      />
      {long !== undefined && (
        <Slider
          label="How long that takes"
          value={long}
          shown={seconds(long)}
          min={6}
          max={2 * TICKS}
          step={6}
          onChange={(len) =>
            slide(
              {
                ...(fx.enter && { enter: { ...fx.enter, len } }),
                ...(fx.leave && { leave: { ...fx.leave, len } }),
              },
              'edges',
            )
          }
        />
      )}
      <div className="ed-row">
        <TryOut id={clip.id} />
        <button
          type="button"
          className="n-btn n-btn-sm"
          disabled={clips.every((each) => !each.fx)}
          onClick={() =>
            pick(
              {
                zoom: undefined,
                move: undefined,
                shake: undefined,
                enter: undefined,
                leave: undefined,
              },
              false,
            )
          }
        >
          No effects
        </button>
      </div>
    </section>
  );
}

export function VfxContent() {
  const { session, state } = useEditor();
  const { selected } = session;
  const elements = session.picked.filter(
    (clip) => clip.line !== 'effect' && hasEffects(clip, state.assets),
  );
  // The target only makes sense with its settings beside it.
  useEffect(() => () => session.aim(null), [session]);
  const empty = docEnd(state.history.now) === 0;
  return (
    <>
      {selected?.effect && <EffectSettings key={selected.id} clip={selected} />}
      {elements.length > 0 && <ElementEffects clips={elements} />}
      <section className="ed-sec">
        <h3>Add to the video</h3>
        <p className="n-hint">
          {empty
            ? 'First add a video. Then you can put effects on it.'
            : 'Goes on the timeline at the playhead. Your stickers and alerts stay still.'}
        </p>
        <ul className="ed-effects">
          {EFFECTS.map((kind) => {
            const Icon = EFFECT_ICONS[kind];
            return (
              <li key={kind}>
                <button type="button" disabled={empty} onClick={() => session.addEffect(kind)}>
                  <span className="n-icon">
                    <Icon aria-hidden className="i" size={18} />
                  </span>
                  <span className="ed-about">
                    <b>{EFFECT_NAMES[kind]}</b>
                    <small>{ABOUT[kind]}</small>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>
      {!elements.length && (
        <section className="ed-sec">
          <h3>On a sticker or alert</h3>
          <p className="n-hint">
            Select one on the preview or the timeline, and choose here how it zooms, moves, shakes
            or fades.
          </p>
        </section>
      )}
    </>
  );
}

const within = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

/** Over the preview while a zoom is aimed: a target to click or drag, and a box around what will show. */
export function Aim() {
  const { session, state } = useEditor();
  const layer = useRef<HTMLDivElement>(null);
  const target = useRef<HTMLButtonElement>(null);
  const clip = state.history.now.clips.find((each) => each.id === state.aiming);
  useEffect(() => target.current?.focus({ preventScroll: true }), []);
  if (!clip?.effect) return null;
  const { effect, id } = clip;
  const to = effect.to ?? { x: 0.5, y: 0.5 };
  const size = 1 / (1 + effect.by);
  const middle = aimOf(effect);

  const drag = (event: PointerDown) => {
    if (event.button !== 0) return;
    event.preventDefault();
    target.current?.focus({ preventScroll: true });
    const base = session.doc;
    const key = newId();
    const step = `effect:${id}:${key}`;
    const put = (at: { clientX: number; clientY: number }) => {
      const box = layer.current?.getBoundingClientRect();
      if (!box) return;
      const x = within((at.clientX - box.left) / box.width, 0, 1);
      const y = within((at.clientY - box.top) / box.height, 0, 1);
      session.changeEffect([id], { to: { x, y } }, key);
    };
    session.hold();
    put(event);
    follow(put, (cancelled) => {
      if (cancelled) session.apply(base, step);
      session.settle();
      session.letGo();
    });
  };
  const keys = (event: KeyDown) => {
    if (event.key === 'Escape' || event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      session.aim(null);
      return;
    }
    const step = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    }[event.key];
    if (!step || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    event.stopPropagation();
    const by = event.shiftKey ? 0.05 : 0.005;
    session.changeEffect(
      [id],
      { to: { x: to.x + step[0]! * by, y: to.y + step[1]! * by } },
      'keys',
    );
  };
  return (
    <div ref={layer} className="ed-aim" onPointerDown={drag}>
      <span
        className="ed-aim-box"
        style={{
          left: `${(middle.x - size / 2) * 100}%`,
          top: `${(middle.y - size / 2) * 100}%`,
          width: `${size * 100}%`,
          height: `${size * 100}%`,
        }}
      />
      <button
        ref={target}
        type="button"
        className="ed-aim-spot"
        aria-label="Where it zooms to. Move it with the arrow keys, Enter when it’s right."
        style={{ left: `${to.x * 100}%`, top: `${to.y * 100}%` }}
        onKeyDown={keys}
        onKeyUp={() => session.settle()}
      >
        <Crosshair aria-hidden className="i" size={22} />
      </button>
    </div>
  );
}

/** Whether something is selected that the VFX tab has settings for. */
export const hasEffects = (clip: Clip, assets: ReadonlyMap<string, Asset>): boolean =>
  clip.line === 'effect' ||
  // An alert that is only a sound has nothing to see.
  (canPlace(clip) && (assets.get(clip.asset)?.meta.width ?? 0) > 0);
/** What an effect is called on the timeline. */
export const effectName = ({ effect }: Clip): string => (effect ? EFFECT_NAMES[effect.kind] : '');
