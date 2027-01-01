'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignStartHorizontal,
  AlignStartVertical,
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  ArrowUpToLine,
  Blend,
  Clapperboard,
  Eraser,
  LayoutPanelTop,
  Lock,
  LockOpen,
  Move,
  RotateCcw,
  SlidersHorizontal,
  WandSparkles,
  type LucideIcon,
} from 'lucide-react';
import { canPlace, seenAt, sizeOf, type Spot } from '../../lib/editor/draw';
import { FILTERS, isPlain, matrixOf, type Filter } from '../../lib/editor/look';
import { canvasOf, docEnd, MAX_WIDTH, type Clip, type Look } from '../../lib/editor/model';
import type { Way } from '../../lib/editor/ops';
import { reachOf } from '../../lib/editor/sizing';
import { nameOf } from './effects';
import { ColourButton } from './element';
import { Thumb } from './files';
import { canCutOut } from './menu';
import { AddPage } from './pages';
import { Choices, Pop, Slider, Switched } from './parts';
import type { EditorTabId, ToolId } from './tabs';
import { useEditor } from './use-editor';

/**
 * The bar over the preview, for whatever is selected: its look, its own
 * background, how see-through it is, what it does by itself, and where it is.
 */

const Context = createContext<(id: EditorTabId) => void>(() => undefined);
export const Tools = Context.Provider;
/** Opens a panel from anywhere in the editor. */
export const useTools = () => useContext(Context);

/** What of the selection can be seen, and the one the settings show. */
function useSeen(): { clips: Clip[]; clip: Clip | null } {
  const { session, state } = useEditor();
  const clips = session.picked.filter(
    (each) =>
      (each.line === 'video' && (state.assets.get(each.asset)?.meta.width ?? 1) > 0) ||
      (canPlace(each) && sizeOf(each, state.assets.get(each.asset)?.meta) !== null),
  );
  return { clips, clip: clips.find((each) => each.id === state.selected) ?? clips[0] ?? null };
}

const seeOf = (clip: Clip): number => (clip.figure ? clip.figure.see : clip.see) ?? 1;

export function TopBar({ open, onAnimate }: { open: EditorTabId | null; onAnimate: () => void }) {
  const { session, state } = useEditor();
  const openTool = useTools();
  const { clips, clip } = useSeen();
  const none = !clip;
  const why = none ? 'Click something on the preview or the timeline first' : undefined;
  const cuts = clip ? canCutOut(clip, state.assets.get(clip.asset)?.meta.width) : false;
  const tool = (
    label: string,
    Icon: LucideIcon,
    on: boolean,
    act: () => void,
    disabled = none,
    title = why,
  ) => (
    <button
      type="button"
      className="ed-tool"
      aria-pressed={on}
      disabled={disabled}
      title={title ?? label}
      onClick={act}
    >
      <Icon aria-hidden className="i" size={16} />
      <span>{label}</span>
    </button>
  );
  const through = clip ? Math.round((1 - seeOf(clip)) * 100) : 0;
  return (
    <div className="ed-barrow">
      <div className="ed-bar" role="toolbar" aria-label="Change what is selected">
        {tool('Edit', SlidersHorizontal, open === 'edit', () => openTool('edit'))}
        {tool(
          'Remove background',
          Eraser,
          open === 'back',
          () => openTool('back'),
          !cuts,
          clip?.figure ? 'A shape has no background' : why,
        )}
        <Pop
          className="ed-tool"
          label="Transparency"
          disabled={none}
          title={why ?? 'Transparency'}
          button={
            <>
              <Blend aria-hidden className="i" size={16} />
              <span>Transparency</span>
            </>
          }
        >
          <div className="ed-through">
            <Slider
              label="Transparency"
              value={through}
              shown={`${through}%`}
              min={0}
              max={100}
              onChange={(value) =>
                session.changeSee(
                  clips.map((each) => each.id),
                  1 - value / 100,
                )
              }
            />
          </div>
        </Pop>
        {tool('Animate', WandSparkles, open === 'vfx', onAnimate)}
        {tool('Position', Move, open === 'position', () => openTool('position'))}
      </div>
      {!state.history.now.pages && <AddPage first />}
    </div>
  );
}

const Nothing = ({ children }: { children: ReactNode }) => (
  <section className="ed-sec">
    <p className="n-hint">{children}</p>
  </section>
);

export function ToolContent({ id }: { id: ToolId }) {
  const { clips, clip } = useSeen();
  if (!clip) {
    return <Nothing>Click something on the preview or the timeline to change it here.</Nothing>;
  }
  if (id === 'edit') return <EditLook clips={clips} clip={clip} />;
  if (id === 'back') return <RemoveBack key={clip.id} clip={clip} />;
  return <Position key={clip.id} clip={clip} />;
}

function Title({ clips, clip }: { clips?: readonly Clip[]; clip: Clip }) {
  const { state } = useEditor();
  const name = nameOf(clip, state.assets) ?? 'Deleted file';
  return (
    <h3 className="cut" title={name}>
      {clips && clips.length > 1 ? `These ${clips.length}` : name}
    </h3>
  );
}

// ── Edit ────────────────────────────────────────────────────────────────────

const ADJUST = [
  ['light', 'Brightness'],
  ['contrast', 'Contrast'],
  ['colour', 'Colour'],
  ['warm', 'Warmth'],
] as const satisfies readonly (readonly [keyof Look, string])[];

/** What one of the filters makes of it, the same sum as in the video. */
function FilterTile({
  filter,
  clip,
  on,
  onPick,
}: {
  filter: Filter | null;
  clip: Clip;
  on: boolean;
  onPick: () => void;
}) {
  const { state } = useEditor();
  const asset = state.assets.get(clip.asset);
  const id = `look-${filter ?? 'none'}`;
  const rows = filter && matrixOf({ filter });
  return (
    <li>
      <button type="button" className="ed-filter" aria-pressed={on} onClick={onPick}>
        <span style={rows ? { filter: `url(#${id})` } : undefined}>
          {asset ? (
            <Thumb asset={asset} />
          ) : (
            <i style={{ background: clip.figure?.fill ?? clip.figure?.line?.colour }} />
          )}
        </span>
        {rows && (
          <svg aria-hidden width="0" height="0">
            <filter id={id} colorInterpolationFilters="sRGB">
              <feColorMatrix
                values={[...rows.map(([r, g, b, add]) => [r, g, b, 0, add]), [0, 0, 0, 1, 0]]
                  .flat()
                  .join(' ')}
              />
            </filter>
          </svg>
        )}
        {filter ? FILTERS[filter].name : 'None'}
      </button>
    </li>
  );
}

function EditLook({ clips, clip }: { clips: readonly Clip[]; clip: Clip }) {
  const { session } = useEditor();
  const ids = clips.map((each) => each.id);
  const look: Look = clip.look ?? {};
  const change = (patch: Partial<Look>, key?: string) => session.changeLook(ids, patch, key);
  const slider = (key: 'by' | 'blur' | 'edges', label: string, value: number) => (
    <Slider
      key={key}
      label={label}
      value={Math.round(value * 100)}
      shown={String(Math.round(value * 100))}
      min={0}
      max={100}
      onChange={(to) => change({ [key]: to / 100 }, key)}
    />
  );
  return (
    <section className="ed-sec">
      <Title clips={clips} clip={clip} />
      <div className="ed-moves" role="group" aria-label="Filters">
        <h4>Filters</h4>
        <ul>
          {[null, ...(Object.keys(FILTERS) as Filter[])].map((filter) => (
            <FilterTile
              key={filter ?? 'none'}
              filter={filter}
              clip={clip}
              on={(look.filter ?? null) === filter}
              onPick={() => change({ filter: filter ?? undefined, by: undefined })}
            />
          ))}
        </ul>
        {look.filter && slider('by', 'Filter intensity', look.by ?? 1)}
      </div>
      <div className="ed-moves" role="group" aria-label="Adjust">
        <h4>Adjust</h4>
        {ADJUST.map(([key, label]) => {
          const value = Math.round((look[key] ?? 0) * 100);
          return (
            <Slider
              key={key}
              label={label}
              value={value}
              shown={value > 0 ? `+${value}` : String(value)}
              min={-100}
              max={100}
              onChange={(to) => change({ [key]: to / 100 }, key)}
            />
          );
        })}
        {!clip.figure && slider('blur', 'Blur', look.blur ?? 0)}
        {!clip.figure && slider('edges', 'Dark edges', look.edges ?? 0)}
      </div>
      <button
        type="button"
        className="n-btn n-btn-sm ed-which"
        disabled={clips.every((each) => isPlain(each.look))}
        onClick={() =>
          change({
            filter: undefined,
            by: undefined,
            light: undefined,
            contrast: undefined,
            colour: undefined,
            warm: undefined,
            blur: undefined,
            edges: undefined,
          })
        }
      >
        <RotateCcw aria-hidden className="i" size={15} />
        Back to how it was
      </button>
    </section>
  );
}

// ── Remove background ───────────────────────────────────────────────────────

function RemoveBack({ clip }: { clip: Clip }) {
  const { session, state } = useEditor();
  const asset = state.assets.get(clip.asset);
  if (!asset || !canCutOut(clip, asset.meta.width)) {
    return <Nothing>A shape has no background of its own. Select a picture or a video.</Nothing>;
  }
  const doc = state.history.now;
  const key = doc.keys?.[asset.id];
  const isPicture = asset.kind === 'image';
  const layouts = clip.layouts ?? doc.layouts;
  const back = layouts?.[doc.shape];
  /** Black went, and black is what shows there now. */
  const unseen =
    key &&
    clip.line === 'video' &&
    !back?.clear &&
    !back?.blur &&
    (back?.colour ?? '#000000') === '#000000' &&
    !doc.clips.some(({ z = 0 }) => z < 0);
  return (
    <section className="ed-sec">
      <Title clip={clip} />
      <Switched
        name="Remove background"
        about={
          isPicture
            ? 'Takes away what is around it. Works best on a plain or softly shaded background.'
            : 'Takes one colour, like black or a green screen, out of every piece of this video.'
        }
        on={Boolean(key)}
        onTurn={(on) => void session.removeBack(clip, on)}
      >
        {key && (
          <>
            {unseen && (
              <p className="n-hint">
                It’s gone, but what is behind it is black too. Choose another background in Layout,
                or push a picture behind the video, to see it.
              </p>
            )}
            {isPicture && (
              <Choices
                label="What goes"
                options={[
                  ['edges', 'What is around it'],
                  ['all', 'One colour everywhere'],
                ]}
                on={key.edges ? 'edges' : 'all'}
                onPick={(id) => {
                  session.changeKey(asset.id, { edges: id === 'edges' || undefined });
                  session.settle();
                }}
              />
            )}
            {!key.edges && (
              <ColourButton
                label="Colour to remove"
                value={key.colour}
                onChange={(colour) => session.changeKey(asset.id, { colour })}
              />
            )}
            <Slider
              label="How much goes"
              value={Math.round(key.by * 100)}
              shown={`${Math.round(key.by * 100)}%`}
              min={5}
              max={100}
              onChange={(value) => session.changeKey(asset.id, { by: value / 100 })}
            />
            <p className="n-hint">
              Turn it down if parts of it disappear too, and up if some of the background stays.
            </p>
          </>
        )}
      </Switched>
    </section>
  );
}

// ── Position ────────────────────────────────────────────────────────────────

const WAYS: readonly { way: Way; label: string; icon: LucideIcon }[] = [
  { way: 'forward', label: 'Forward', icon: ArrowUp },
  { way: 'back', label: 'Backward', icon: ArrowDown },
  { way: 'front', label: 'To front', icon: ArrowUpToLine },
  { way: 'behind', label: 'To back', icon: ArrowDownToLine },
];

/** A number that counts once it is typed in full; the up and down keys go at once. */
function NumberField({
  label,
  value,
  unit,
  min,
  max,
  disabled,
  onChange,
}: {
  label: string;
  value: number;
  unit: string;
  min: number;
  max: number;
  disabled: boolean;
  onChange: (value: number) => void;
}) {
  const { session } = useEditor();
  const [typed, setTyped] = useState<string | null>(null);
  const put = (to: number) => {
    setTyped(null);
    if (Number.isFinite(to) && Math.round(to) !== Math.round(value)) {
      onChange(Math.min(max, Math.max(min, to)));
    }
  };
  const done = () => {
    if (typed !== null && typed.trim() !== '') put(parseFloat(typed.replace(',', '.')));
    setTyped(null);
    session.settle();
  };
  return (
    <label className="ed-field">
      {label}
      <input
        className="n-input num"
        inputMode="numeric"
        value={typed ?? `${Math.round(value)}${unit}`}
        disabled={disabled}
        onFocus={({ target }) => {
          setTyped(String(Math.round(value)));
          setTimeout(() => target.select());
        }}
        onChange={(event) => setTyped(event.target.value)}
        onBlur={done}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
          if (event.key === 'Escape') {
            event.stopPropagation();
            setTyped(null);
          }
          const step = { ArrowUp: 1, ArrowDown: -1 }[event.key];
          if (!step) return;
          event.preventDefault();
          const to = Math.round(value) + step * (event.shiftKey ? 10 : 1);
          put(to);
          setTyped(String(Math.min(max, Math.max(min, to))));
        }}
      />
    </label>
  );
}

function Position({ clip }: { clip: Clip }) {
  const [tab, setTab] = useState<'arrange' | 'layers'>('arrange');
  return (
    <section className="ed-sec">
      <Title clip={clip} />
      <div className="ed-halves" role="tablist" aria-label="Position">
        {(
          [
            ['arrange', 'Arrange'],
            ['layers', 'Layers'],
          ] as const
        ).map(([id, name]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
          >
            {name}
          </button>
        ))}
      </div>
      {tab === 'layers' ? <Layers /> : canPlace(clip) ? <Arrange clip={clip} /> : <OfVideo />}
    </section>
  );
}

function OfVideo() {
  const { session } = useEditor();
  const openTool = useTools();
  if (session.doc.shape === 'picture') {
    return <p className="n-hint">On a picture, a video always shows whole and in the middle.</p>;
  }
  return (
    <>
      <p className="n-hint">
        Where a video shows is set by its layout: you can drag its boxes over the preview there.
      </p>
      <button type="button" className="n-btn n-btn-sm ed-which" onClick={() => openTool('layout')}>
        <LayoutPanelTop aria-hidden className="i" size={16} />
        Open Layout
      </button>
    </>
  );
}

function Arrange({ clip }: { clip: Clip }) {
  const { session, state } = useEditor();
  const doc = state.history.now;
  // A picture keeps its proportions until somebody wants something else.
  const [kept, setKept] = useState(!clip.figure && clip.place?.h === undefined);
  const spot = session.spotOf(clip);
  if (!spot) return null;
  const box = canvasOf(doc);
  const ids = [clip.id];
  const locked = Boolean(clip.locked);
  const stretched = !clip.figure && clip.place?.h !== undefined;
  const put = (to: Partial<Spot>, key: string, free = Boolean(clip.figure) || stretched) =>
    session.putSpot(clip.id, { ...spot, ...to }, free, `position:${key}`);
  const far = reachOf(spot);
  const align: readonly { label: string; icon: LucideIcon; to: Partial<Spot> }[] = [
    { label: 'Top', icon: AlignStartHorizontal, to: { y: far.y } },
    { label: 'Left', icon: AlignStartVertical, to: { x: far.x } },
    { label: 'Middle', icon: AlignCenterHorizontal, to: { y: box.h / 2 } },
    { label: 'Center', icon: AlignCenterVertical, to: { x: box.w / 2 } },
    { label: 'Bottom', icon: AlignEndHorizontal, to: { y: box.h - far.y } },
    { label: 'Right', icon: AlignEndVertical, to: { x: box.w - far.x } },
  ];
  const [left, top] = [spot.x - spot.w / 2, spot.y - spot.h / 2];
  /** From its upper left corner, as the numbers say. */
  const size = (to: { w?: number; h?: number }, key: string) => {
    const by = kept ? (to.w ?? to.h! * (spot.w / spot.h)) / spot.w : 1;
    const w = kept ? spot.w * by : (to.w ?? spot.w);
    const h = kept ? spot.h * by : (to.h ?? spot.h);
    put({ w, h, x: left + w / 2, y: top + h / 2 }, key, !kept || Boolean(clip.figure) || stretched);
  };
  const field = (
    label: string,
    value: number,
    onChange: (value: number) => void,
    [min, max]: readonly [number, number] = [-MAX_WIDTH, MAX_WIDTH],
    unit = ' px',
  ) => (
    <NumberField
      label={label}
      value={value}
      unit={unit}
      min={min}
      max={max}
      disabled={locked}
      onChange={onChange}
    />
  );
  return (
    <>
      <div className="ed-pair">
        {WAYS.map(({ way, label, icon: Icon }) => (
          <button
            key={way}
            type="button"
            className="n-btn n-btn-sm"
            disabled={session.arranged(ids, way) === doc}
            onClick={() => session.arrange(ids, way)}
          >
            <Icon aria-hidden className="i" size={16} />
            {label}
          </button>
        ))}
      </div>
      <h4>Align to the canvas</h4>
      <div className="ed-pair">
        {align.map(({ label, icon: Icon, to }) => (
          <button
            key={label}
            type="button"
            className="n-btn n-btn-sm"
            disabled={
              locked ||
              ((to.x === undefined || Math.abs(to.x - spot.x) < 0.5) &&
                (to.y === undefined || Math.abs(to.y - spot.y) < 0.5))
            }
            onClick={() => {
              put(to, label);
              session.settle();
            }}
          >
            <Icon aria-hidden className="i" size={16} />
            {label}
          </button>
        ))}
      </div>
      <h4>Exact numbers</h4>
      {locked && (
        <button
          type="button"
          className="n-btn n-btn-sm ed-which"
          onClick={() => session.lock(ids, false)}
        >
          <LockOpen aria-hidden className="i" size={16} />
          Unlock it to move it
        </button>
      )}
      <div className="ed-exact">
        {field('Width', spot.w, (w) => size({ w }, 'w'), [1, MAX_WIDTH])}
        {field('Height', spot.h, (h) => size({ h }, 'h'), [1, MAX_WIDTH])}
        <div className="ed-field">
          Ratio
          <button
            type="button"
            className="n-btn n-btn-sm"
            aria-pressed={kept}
            aria-label="Keep its proportions"
            title={kept ? 'It keeps its proportions' : 'Width and height change on their own'}
            disabled={locked}
            onClick={() => setKept(!kept)}
          >
            {kept ? (
              <Lock aria-hidden className="i" size={16} />
            ) : (
              <LockOpen aria-hidden className="i" size={16} />
            )}
          </button>
        </div>
        {field('X', left, (x) => put({ x: x + spot.w / 2 }, 'x'))}
        {field('Y', top, (y) => put({ y: y + spot.h / 2 }, 'y'))}
        {field('Rotate', spot.turn, (turn) => put({ turn }, 'turn'), [-180, 180], '°')}
      </div>
      {stretched && (
        <button
          type="button"
          className="n-btn n-btn-sm ed-which"
          disabled={locked}
          onClick={() => {
            put({}, 'whole', false);
            session.settle();
            setKept(true);
          }}
        >
          <RotateCcw aria-hidden className="i" size={15} />
          Its own proportions again
        </button>
      )}
    </>
  );
}

/** Everything that shows at the playhead, the front one first. */
function Layers() {
  const { session, state } = useEditor();
  const doc = state.history.now;
  const [shown, setShown] = useState('');
  useEffect(
    () =>
      session.onTick((tick) =>
        setShown(
          seenAt(doc, Math.min(tick, Math.max(0, docEnd(doc) - 1)))
            .filter(
              (clip) =>
                clip.line === 'video' || sizeOf(clip, state.assets.get(clip.asset)?.meta) !== null,
            )
            .map((clip) => clip.id)
            .reverse()
            .join(),
        ),
      ),
    [session, doc, state.assets],
  );
  const clips = shown
    .split(',')
    .map((id) => doc.clips.find((clip) => clip.id === id))
    .filter((clip) => clip !== undefined);
  return (
    <>
      <p className="n-hint">What shows at the playhead, the front one on top.</p>
      {!clips.length && <p className="n-hint">Nothing shows at this moment.</p>}
      <ol className="ed-layers">
        {clips.map((clip) => {
          const asset = state.assets.get(clip.asset);
          const name = nameOf(clip, state.assets) ?? 'Deleted file';
          return (
            <li key={clip.id} data-on={state.picked.includes(clip.id) ? '' : undefined}>
              <button
                type="button"
                aria-pressed={state.picked.includes(clip.id)}
                onClick={() => session.select(clip.id)}
              >
                {asset ? (
                  <Thumb asset={asset} />
                ) : (
                  <span className="ed-thumb">
                    <i style={{ background: clip.figure?.fill ?? clip.figure?.line?.colour }} />
                  </span>
                )}
                <span className="cut">{name}</span>
                {clip.line === 'video' && (
                  <Clapperboard aria-label="Video" className="i" size={15} />
                )}
                {clip.locked && <Lock aria-label="Locked" className="i" size={14} />}
              </button>
              {canPlace(clip) &&
                (
                  [
                    ['forward', 'Forward', ArrowUp],
                    ['back', 'Backward', ArrowDown],
                  ] as const
                ).map(([way, label, Icon]) => (
                  <button
                    key={way}
                    type="button"
                    className="n-btn n-btn-ghost n-btn-sm n-btn-icon"
                    aria-label={`${label}: ${name}`}
                    title={label}
                    disabled={session.arranged([clip.id], way) === doc}
                    onClick={() => session.arrange([clip.id], way)}
                  >
                    <Icon aria-hidden className="i" size={16} />
                  </button>
                ))}
            </li>
          );
        })}
      </ol>
    </>
  );
}
