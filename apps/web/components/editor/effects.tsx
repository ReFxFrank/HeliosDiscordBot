'use client';

import {
  useEffect,
  useRef,
  type KeyboardEvent as KeyDown,
  type PointerEvent as PointerDown,
} from 'react';
import { Crosshair, Play, Trash2, Vibrate, ZoomIn, ZoomOut, type LucideIcon } from 'lucide-react';
import { canPlace, sizeOf } from '../../lib/editor/draw';
import { aimOf, EFFECT_NAMES } from '../../lib/editor/effects';
import { figureOf } from '../../lib/editor/figures';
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
} from '../../lib/editor/model';
import { remove, trim } from '../../lib/editor/ops';
import { Animate } from './animate';
import { follow } from './drag';
import { Choices, Slider } from './parts';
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

export const seconds = (ticks: number) => `${(ticks / TICKS).toFixed(1)} s`;

export function TryOut({ id }: { id: string }) {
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

export function VfxContent() {
  const { session, state } = useEditor();
  const { selected } = session;
  const elements = session.picked.filter(
    (clip) => clip.line !== 'effect' && hasEffects(clip, state.assets),
  );
  // The target only makes sense with its settings beside it.
  useEffect(
    () => () => {
      session.aim(null);
      session.trace(null);
    },
    [session],
  );
  const empty = docEnd(state.history.now) === 0;
  return (
    <>
      {selected?.effect && <EffectSettings key={selected.id} clip={selected} />}
      {elements.length > 0 && (
        <Animate key={elements.map((each) => each.id).join()} clips={elements} />
      )}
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
          <h3>Animate a sticker or alert</h3>
          <p className="n-hint">
            Click one on the preview and press Animate. It can pulse, wiggle, come in from a side,
            or go along a path you draw.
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
  (canPlace(clip) && sizeOf(clip, assets.get(clip.asset)?.meta) !== null);
/** What something is called, on the timeline and everywhere else. Undefined when its file was deleted. */
export const nameOf = (clip: Clip, assets: ReadonlyMap<string, Asset>): string | undefined =>
  clip.figure ? figureOf(clip.figure.kind).name : assets.get(clip.asset)?.name;
/** What an effect is called on the timeline. */
export const effectName = ({ effect }: Clip): string => (effect ? EFFECT_NAMES[effect.kind] : '');
