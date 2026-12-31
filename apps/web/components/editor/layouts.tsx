'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Check,
  Circle,
  CircleOff,
  EllipsisVertical,
  Pencil,
  Plus,
  RectangleHorizontal,
  RectangleVertical,
  SendToBack,
  Trash2,
} from 'lucide-react';
import { seenAt } from '../../lib/editor/draw';
import {
  backOf,
  circle,
  covers,
  layoutOf,
  moveSplit,
  partsOf,
  PART_NAMES,
  PREMADE,
  putArea,
  sameAreas,
  sizeArea,
  splitsOf,
  type Premade,
} from '../../lib/editor/layouts';
import {
  AREAS_MAX,
  docEnd,
  LAYOUT_NAME_MAX,
  newId,
  PARTS,
  SIZE,
  type Area,
  type Clip,
  type Doc,
  type Layout,
  type Part,
  type Rect,
  type SavedLayout,
} from '../../lib/editor/model';
import { setShape } from '../../lib/editor/ops';
import { Boxes, type Box } from './boxes';
import { Confirm, Pop } from './parts';
import { Chips, DraftTop, NewCollection, Showing, useShelf } from './shelf';
import { useEditor } from './use-editor';

/**
 * The Layout tab: which way up the video is, which part of the recording goes
 * where, and layouts of your own.
 */

export function LayoutPicture({ shape, areas, back }: Pick<Premade, 'shape' | 'areas' | 'back'>) {
  return (
    <span className="ed-lay" data-wide={shape === 'wide' ? '' : undefined} data-back={back}>
      {areas.length ? (
        areas.map((area, i) => (
          <span
            key={i}
            data-of={area.of}
            data-round={area.round ? '' : undefined}
            style={{
              left: `${area.x * 100}%`,
              top: `${area.y * 100}%`,
              width: `${area.w * 100}%`,
              height: `${area.h * 100}%`,
            }}
          />
        ))
      ) : (
        <span className="ed-whole" />
      )}
    </span>
  );
}

const BACKS = [
  { back: 'black', name: 'Black' },
  { back: 'blur', name: 'Blurred' },
  { back: 'clear', name: 'Transparent' },
] as const;

const SHAPES = [
  { shape: 'tall', name: 'Vertical 9:16', icon: RectangleVertical },
  { shape: 'wide', name: 'Horizontal 16:9', icon: RectangleHorizontal },
] as const;

function Shapes({
  label,
  now,
  onPick,
}: {
  label: string;
  now: Doc['shape'];
  onPick: (shape: Doc['shape']) => void;
}) {
  return (
    <fieldset className="ed-choices ed-live">
      <legend>{label}</legend>
      <div>
        {SHAPES.map(({ shape, name }) => (
          <button
            key={shape}
            type="button"
            className="n-pick"
            aria-pressed={now === shape}
            onClick={() => onPick(shape)}
          >
            {name}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

/** The piece of video at the playhead; at the very end, the last one. */
function useNow(): Clip | null {
  const { session, state } = useEditor();
  const doc = state.history.now;
  const [id, setId] = useState<string | null>(null);
  useEffect(
    () =>
      session.onTick((tick) => {
        const at = Math.min(tick, Math.max(0, docEnd(doc) - 1));
        setId(seenAt(doc, at).find((clip) => clip.line === 'video')?.id ?? null);
      }),
    [session, doc],
  );
  return doc.clips.find((clip) => clip.id === id) ?? null;
}

/** The recording itself, with a box around each part the layout uses. */
function Recording({
  layout,
  clip,
  note,
  onChange,
  onDone,
}: {
  layout: Layout | null;
  clip: Clip | null;
  note?: ReactNode;
  onChange: (part: Part, rect: Rect, key: string) => void;
  onDone: () => void;
}) {
  const { session, state } = useEditor();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const meta = clip && state.assets.get(clip.asset)?.meta;
  const ratio = meta?.width && meta.height ? meta.width / meta.height : 16 / 9;
  const parts = partsOf(layout);
  const there = Boolean(meta?.width);
  const any = videosOf(state.history.now).length > 0;
  useEffect(() => {
    if (there && canvas.current) return session.mirror(canvas.current);
  }, [session, there]);
  // The smaller ones lie on top, so each can be picked up.
  const boxes = parts
    .map((of): Box => ({ id: of, of, name: PART_NAMES[of], rect: layout!.cuts[of] }))
    .sort((a, b) => b.rect.w * b.rect.h - a.rect.w * a.rect.h);
  const hint = !there
    ? any
      ? 'Your video shows here once the playhead is on one. Then you can mark where your facecam is.'
      : 'Choose a layout now if you like. Once there’s a video, you can mark here where your facecam is.'
    : !parts.length
      ? 'The whole recording shows. Choose a layout below to show parts of it.'
      : parts.includes('cam')
        ? 'Put the pink box around your facecam. It’s remembered for your next videos.'
        : 'Make the box smaller to show less of the recording.';
  return (
    <section className="ed-sec">
      <h3>What shows from your recording</h3>
      <p className="n-hint">{hint}</p>
      {any && (
        <div
          className="ed-rec"
          style={{ aspectRatio: ratio, maxWidth: ratio < 1 ? `${ratio * 300}px` : undefined }}
          data-none={there ? undefined : ''}
        >
          {there && (
            <>
              <canvas ref={canvas} aria-hidden />
              {parts.length > 0 && (
                <Boxes
                  boxes={boxes}
                  ratio={ratio}
                  selected={selected}
                  onSelect={setSelected}
                  onChange={(id, rect, key) => onChange(id as Part, rect, key)}
                  onDone={onDone}
                />
              )}
            </>
          )}
        </div>
      )}
      {note}
    </section>
  );
}

const videosOf = (doc: Doc) => doc.clips.filter((clip) => clip.line === 'video');

/** A layout to start from, for one of your own. */
const START: Record<Doc['shape'], string> = { tall: 'Facecam on top', wide: 'Corner facecam' };
const startOf = (shape: Doc['shape']): Area[] => [
  ...PREMADE.find((each) => each.shape === shape && each.name === START[shape])!.areas,
];

/** Which videos a click on a layout is for. Only a question when there is more than one. */
function useFor() {
  const { session, state } = useEditor();
  const many = videosOf(state.history.now).length > 1;
  const one = many && state.onePiece;
  const videos = one ? session.picked.filter((clip) => clip.line === 'video') : [];
  const piece = videos[0] ?? null;
  return {
    many,
    one,
    piece,
    pieces: piece ? videos.map((clip) => clip.id) : null,
    waits: one && !piece,
  };
}

export function LayoutTop() {
  const { session, state } = useEditor();
  const { draft, showing } = useShelf('layout');
  const { piece, pieces, waits } = useFor();
  if (state.making) return <MakingTop key={state.making.id} />;
  if (draft) return <DraftTop key={draft.id} tab="layout" draft={draft} />;
  const begin = () => {
    const { doc } = session;
    const now = layoutOf(doc, piece);
    const areas = now?.areas.length ? now.areas : startOf(doc.shape);
    const names = new Set(state.layouts.map((each) => each.name));
    let n = 1;
    while (names.has(`My layout ${n}`)) n++;
    session.make({
      id: newId(),
      name: `My layout ${n}`,
      shape: doc.shape,
      areas: [...areas],
      isNew: true,
      use: pieces ? { pieces } : 'all',
    });
  };
  return (
    <div className="ed-row">
      <button
        type="button"
        className="n-btn n-btn-sm"
        disabled={waits}
        title={waits ? 'Click a piece of video on the timeline first' : undefined}
        onClick={begin}
      >
        <Plus aria-hidden className="i" size={16} />
        Create a layout
      </button>
      <NewCollection tab="layout" />
      {showing && <span className="sr">A new layout goes into {showing.name}.</span>}
    </div>
  );
}

function MakingTop() {
  const { session, state } = useEditor();
  const { showing } = useShelf('layout');
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.select(), []);
  const making = state.making!;
  const name = making.name.trim();
  const ready = name !== '' && making.layout.areas.length > 0;
  const done = async () => {
    setBusy(true);
    await session.saveMaking(showing?.id ?? null);
    setBusy(false);
  };
  return (
    <form
      className="ed-draft"
      aria-label={making.isNew ? 'New layout' : 'Change this layout'}
      onSubmit={(event) => {
        event.preventDefault();
        if (ready && !busy) void done();
      }}
    >
      <label className="ed-field">
        {making.isNew ? 'New layout' : 'Name of this layout'}
        <input
          ref={input}
          className="n-input"
          value={making.name}
          maxLength={LAYOUT_NAME_MAX}
          autoFocus
          onChange={(event) => session.changeMaking({ name: event.target.value })}
        />
      </label>
      <div className="ed-row">
        <button type="submit" className="n-btn n-btn-sm n-btn-go" disabled={!ready || busy}>
          Done
        </button>
        <button
          type="button"
          className="n-btn n-btn-sm"
          disabled={busy}
          onClick={() => session.stopMaking()}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

/** Names for the areas; numbered when there are more of one kind. */
export function areaNames(areas: readonly Area[]): string[] {
  return areas.map(({ of }, i) => {
    const alike = areas.filter((each) => each.of === of).length > 1;
    const n = areas.slice(0, i + 1).filter((each) => each.of === of).length;
    return alike ? `${PART_NAMES[of]} ${n}` : PART_NAMES[of];
  });
}

/** What can be done with the layout that is being made. Its boxes are on the preview. */
function MakingContent() {
  const { session, state } = useEditor();
  const now = useNow();
  const making = state.making!;
  const { shape, layout, at } = making;
  const { areas } = layout;
  const names = areaNames(areas);
  const change = (to: readonly Area[], selected: number | null) =>
    session.changeMaking({ layout: { ...layout, areas: [...to] }, at: selected });
  const add = (of: Part) => {
    // A bit lower than the one before it, so they don't cover each other.
    const n = areas.filter((each) => each.of === of).length;
    const h = shape === 'tall' ? 0.2 : 0.35;
    const w = shape === 'tall' ? 0.6 : 0.35;
    const y = Math.min(1 - h, 0.1 + n * 0.12);
    change([...areas, { of, x: (1 - w) / 2, y, w, h }], areas.length);
  };
  const round = (area: Area): Area => {
    if (!area.round) return circle(area, shape);
    const { round: _, ...rest } = area;
    return rest;
  };
  return (
    <>
      <Shapes
        label="Made for"
        now={shape}
        onPick={(to) => {
          if (to === shape) return;
          // Nothing was moved yet: then it begins with one that suits the other shape.
          const untouched = PREMADE.some(
            (each) => each.shape === shape && sameAreas(each.areas, areas),
          );
          // What is round stays round.
          const fitted = areas.map((area) => (area.round ? circle(area, to) : area));
          session.changeMaking({
            shape: to,
            layout: { ...layout, areas: untouched ? startOf(to) : fitted },
            at: null,
          });
        }}
      />
      <section className="ed-sec">
        <h3>What goes where</h3>
        <p className="n-hint">
          Drag the boxes on the preview, pull their corners, or move the line between them. They’re
          always filled, never stretched.
        </p>
        <div className="ed-row">
          {PARTS.map((part) => (
            <button
              key={part}
              type="button"
              className="n-btn n-btn-sm"
              disabled={areas.length >= AREAS_MAX}
              onClick={() => add(part)}
            >
              <Plus aria-hidden className="i" size={16} />
              {PART_NAMES[part]}
            </button>
          ))}
        </div>
        {/* The one in front is on top, as on the preview. */}
        <ul className="ed-list ed-areas">
          {areas
            .map((area, i) => ({ area, i }))
            .reverse()
            .map(({ area, i }) => (
              <li key={i} data-on={i === at ? '' : undefined}>
                <button
                  type="button"
                  className="ed-area"
                  aria-pressed={i === at}
                  onClick={() => session.changeMaking({ at: i })}
                >
                  <span data-of={area.of} data-round={area.round ? '' : undefined} />
                  <b>{names[i]}</b>
                </button>
                <button
                  type="button"
                  className="n-btn n-btn-ghost n-btn-sm n-btn-icon"
                  title={area.round ? 'Make it square' : 'Make it round'}
                  aria-label={area.round ? `Make ${names[i]} square` : `Make ${names[i]} round`}
                  onClick={() =>
                    change(
                      areas.map((each, j) => (j === i ? round(each) : each)),
                      i,
                    )
                  }
                >
                  {area.round ? (
                    <CircleOff aria-hidden className="i" size={17} />
                  ) : (
                    <Circle aria-hidden className="i" size={17} />
                  )}
                </button>
                <button
                  type="button"
                  className="n-btn n-btn-ghost n-btn-sm n-btn-icon"
                  title="Put it behind the others"
                  aria-label={`Put ${names[i]} behind the others`}
                  disabled={i === 0}
                  onClick={() => change([area, ...areas.filter((_, j) => j !== i)], 0)}
                >
                  <SendToBack aria-hidden className="i" size={17} />
                </button>
                <button
                  type="button"
                  className="n-btn n-btn-ghost n-btn-sm n-btn-icon"
                  title="Take it out"
                  aria-label={`Take out ${names[i]}`}
                  onClick={() =>
                    change(
                      areas.filter((_, j) => j !== i),
                      null,
                    )
                  }
                >
                  <Trash2 aria-hidden className="i" size={17} />
                </button>
              </li>
            ))}
        </ul>
        {!areas.length && <p className="n-hint">Add at least one of these to save it.</p>}
      </section>
      <Recording
        layout={layout}
        clip={now}
        onChange={(part, rect, key) =>
          session.changeMaking(
            { layout: { ...layout, cuts: { ...layout.cuts, [part]: rect } } },
            `cut:${part}:${key}`,
          )
        }
        onDone={() => session.settleMaking()}
      />
    </>
  );
}

/** What is where, as boxes for the preview. Their ids are their places in the list. */
const boxesOf = (areas: readonly Area[]): Box[] => {
  const names = areaNames(areas);
  return areas.map(({ of, round, x, y, w, h }, i) => ({
    id: String(i),
    of,
    name: names[i]!,
    rect: { x, y, w, h },
    round,
  }));
};

/** The boxes of the layout the video has, over the preview: what is where can be changed right there. */
export function LayoutBoxes() {
  const { session, state } = useEditor();
  const now = useNow();
  const [at, setAt] = useState<number | null>(null);
  const doc = state.history.now;
  const { w, h } = SIZE[doc.shape];
  const empty = !videosOf(doc).length;
  const areas = now || empty ? (layoutOf(doc, now)?.areas ?? []) : [];
  if (!areas.length) return null;
  const line = session.selected?.line;
  const put = (to: Area[], key: string) => session.placeAreas(now?.id ?? null, to, key);
  /** What was selected on the timeline isn't what the keys are for now. */
  const pick = () => {
    if (now && session.choosingOne) {
      if (!state.picked.includes(now.id)) session.select(now.id);
    } else if (line && line !== 'video') session.select(null);
  };
  return (
    <Boxes
      lines
      filled={empty}
      ratio={w / h}
      boxes={boxesOf(areas)}
      selected={at === null || (line && line !== 'video') ? null : String(at)}
      onSelect={(id) => {
        setAt(Number(id));
        pick();
      }}
      onChange={(id, rect, key, how) => {
        const i = Number(id);
        const to =
          how === 'size' ? { areas: sizeArea(areas, i, rect), at: i } : putArea(areas, i, rect);
        setAt(to.at);
        put(to.areas, `${id}:${key}`);
      }}
      onDone={() => session.settle()}
      splits={splitsOf(areas)}
      onSplit={(split, to, key) => {
        pick();
        put(moveSplit(areas, split, to), `line:${key}`);
      }}
    />
  );
}

/** The boxes of the layout that is being made, over the preview. */
export function MakingBoxes({ filled }: { filled: boolean }) {
  const { session, state } = useEditor();
  const making = state.making!;
  const { layout, shape, at } = making;
  const { w, h } = SIZE[shape];
  const put = (areas: Area[], key: string) =>
    session.changeMaking({ layout: { ...layout, areas } }, key);
  return (
    <Boxes
      lines
      filled={filled}
      ratio={w / h}
      boxes={boxesOf(layout.areas)}
      selected={at === null ? null : String(at)}
      onSelect={(id) => session.changeMaking({ at: Number(id) })}
      onChange={(id, rect, key, how) =>
        put(
          how === 'size'
            ? sizeArea(layout.areas, Number(id), rect)
            : layout.areas.map((area, i) => (String(i) === id ? { ...area, ...rect } : area)),
          `area:${id}:${key}`,
        )
      }
      splits={splitsOf(layout.areas)}
      onSplit={(split, to, key) => put(moveSplit(layout.areas, split, to), `line:${key}`)}
      onDone={() => session.settleMaking()}
      onRemove={(id) =>
        session.changeMaking({
          layout: { ...layout, areas: layout.areas.filter((_, i) => String(i) !== id) },
          at: null,
        })
      }
    />
  );
}

export function LayoutContent() {
  const { session, state } = useEditor();
  const { showing, draft, set } = useShelf('layout');
  const now = useNow();
  const { many, one, piece, pieces, waits } = useFor();
  useEffect(() => {
    session.showMaking(true);
    return () => session.showMaking(false);
  }, [session]);
  const doc = state.history.now;
  const own = now?.layouts?.[doc.shape] ? now : null;
  const chosen = useMemo(() => layoutOf(doc, piece), [doc, piece]);
  const current = chosen?.areas ?? [];
  const places = Boolean((now || !videosOf(doc).length) && layoutOf(doc, now)?.areas.length);

  if (state.making) return <MakingContent />;

  const behind = backOf(chosen);
  const isOn = (shape: Doc['shape'], areas: readonly Area[], back = behind) =>
    !waits && doc.shape === shape && sameAreas(areas, current) && back === behind;
  const premade = (shape: Doc['shape']) => (
    <ul className="ed-grid" data-wide={shape === 'wide' ? '' : undefined}>
      {PREMADE.filter((each) => each.shape === shape).map(({ name, areas, back }) => (
        <li key={name}>
          <button
            type="button"
            className="ed-use"
            aria-pressed={isOn(shape, areas, back)}
            disabled={waits}
            onClick={() => session.useLayout(shape, { areas: [...areas], back }, pieces)}
          >
            <LayoutPicture shape={shape} areas={areas} back={back} />
            <span>{name}</span>
          </button>
        </li>
      ))}
    </ul>
  );
  const mine =
    showing && !draft
      ? showing.items.flatMap((id) => state.layouts.find((each) => each.id === id) ?? [])
      : state.layouts;
  const saved = (
    <section className="ed-sec">
      <h3>My layouts</h3>
      {!draft && <Chips tab="layout" count={state.layouts.length} />}
      {!draft && showing && <Showing tab="layout" collection={showing} />}
      {!state.layouts.length && (
        <p className="n-hint">
          Press Create a layout to place everything yourself. New projects can start with it.
        </p>
      )}
      {state.layouts.length > 0 && !mine.length && (
        <p className="n-hint">
          Nothing in here yet. Press Create a layout, or the three dots to choose from what you
          have.
        </p>
      )}
      {mine.length > 0 && (
        <ul className="ed-list ed-mines">
          {mine.map((each) => (
            <Mine
              key={each.id}
              saved={each}
              on={isOn(each.shape, each.layout.areas)}
              disabled={waits}
              onUse={() =>
                session.useLayout(each.shape, { ...each.layout, back: undefined }, pieces)
              }
              picking={
                draft && {
                  on: draft.items.includes(each.id),
                  toggle: () =>
                    set({
                      draft: {
                        ...draft,
                        items: draft.items.includes(each.id)
                          ? draft.items.filter((id) => id !== each.id)
                          : [...draft.items, each.id],
                      },
                    }),
                }
              }
            />
          ))}
        </ul>
      )}
    </section>
  );
  const others =
    state.layouts.some((each) => partsOf(each.layout).includes('other')) ||
    current.some((area) => area.of === 'other');
  // A collection is of your own layouts.
  if (draft) return saved;

  return (
    <>
      <Shapes
        label="Video shape"
        now={doc.shape}
        onPick={(shape) => session.apply(setShape(doc, shape))}
      />
      <Recording
        layout={layoutOf(doc, now)}
        clip={now}
        note={
          <>
            {places && (
              <p className="n-hint">
                On the big preview, drag the boxes to move them, or the line between them to give
                one more room.
              </p>
            )}
            {own && <p className="n-hint">This piece of video has a layout of its own.</p>}
          </>
        }
        onChange={(part, rect, key) => session.pointOut(now?.id ?? null, part, rect, key)}
        onDone={() => session.settle()}
      />
      {many && (
        <fieldset className="ed-choices ed-live">
          <legend>Choose a layout for</legend>
          <div>
            {(
              [
                [false, 'All videos'],
                [
                  true,
                  pieces && pieces.length > 1
                    ? `The ${pieces.length} selected pieces`
                    : 'Only the selected piece',
                ],
              ] as const
            ).map(([only, name]) => (
              <button
                key={name}
                type="button"
                className="n-pick"
                aria-pressed={one === only}
                onClick={() => session.onlyOne(only)}
              >
                {name}
              </button>
            ))}
          </div>
          {one && (
            <p className="n-hint">
              {waits
                ? 'Click a piece of video on the timeline first. Hold Shift to select more.'
                : 'Hold Shift and click to select more pieces.'}
            </p>
          )}
        </fieldset>
      )}
      <fieldset className="ed-choices ed-live">
        <legend>Background</legend>
        <div>
          {BACKS.map(({ back, name }) => (
            <button
              key={back}
              type="button"
              className="n-pick"
              aria-pressed={!waits && behind === back}
              disabled={waits}
              onClick={() => session.useBack(back, pieces)}
            >
              {name}
            </button>
          ))}
        </div>
        <p className="n-hint">
          {!waits && behind === 'clear'
            ? 'Exports a WebM file that is see-through where the squares show: for OBS, or to put over other videos. For TikTok or YouTube, choose Black or Blurred.'
            : 'What shows where the video leaves room.'}
        </p>
        {!waits && behind !== 'black' && covers(current) && (
          <p className="n-hint">
            This layout leaves no room now. Make a box on the preview smaller to see it.
          </p>
        )}
      </fieldset>
      <p className="ed-key">
        <span data-of="cam" /> Facecam <span data-of="game" /> Gameplay
        {others && (
          <>
            {' '}
            <span data-of="other" /> {PART_NAMES.other}
          </>
        )}
      </p>
      {saved}
      <section className="ed-sec">
        <h3>Vertical</h3>
        {premade('tall')}
      </section>
      <section className="ed-sec">
        <h3>Horizontal</h3>
        {premade('wide')}
      </section>
    </>
  );
}

/** One of your own layouts. */
function Mine({
  saved,
  on,
  disabled,
  onUse,
  picking,
}: {
  saved: SavedLayout;
  on: boolean;
  disabled: boolean;
  onUse: () => void;
  picking: { on: boolean; toggle: () => void } | null;
}) {
  const { session } = useEditor();
  const [asking, setAsking] = useState(false);
  const { id, name, shape, layout, main } = saved;
  const lit = picking ? picking.on : on;
  return (
    <li className="ed-mine" data-on={lit ? '' : undefined}>
      <button
        type="button"
        className="ed-use"
        aria-pressed={lit}
        aria-label={picking ? name : `Use ${name}`}
        disabled={disabled && !picking}
        onClick={picking ? picking.toggle : onUse}
      >
        <LayoutPicture shape={shape} areas={layout.areas} />
      </button>
      <span className="ed-about">
        <b className="cut" title={name}>
          {name}
        </b>
        {picking ? (
          <small>{shape === 'tall' ? 'Vertical' : 'Horizontal'}</small>
        ) : (
          <span className="ed-default">
            <button
              type="button"
              role="switch"
              aria-checked={main}
              aria-label={`Use ${name} as default`}
              title="New projects start with it"
              className="n-switch"
              onClick={() => void session.setMainLayout(id, !main)}
            />
            Use as default
          </span>
        )}
      </span>
      {picking ? (
        picking.on && (
          <span className="ed-picked">
            <Check aria-hidden className="i" size={16} />
          </span>
        )
      ) : (
        <Pop
          label={`More for ${name}`}
          className="n-btn n-btn-ghost n-btn-sm n-btn-icon"
          title="More"
          button={
            <>
              <EllipsisVertical aria-hidden className="i" size={17} />
              <span className="sr">More for {name}</span>
            </>
          }
        >
          {(close) => (
            <div className="ed-menu">
              <button
                type="button"
                onClick={() => {
                  close();
                  session.make({ id, name, shape, ...layout, isNew: false, use: 'all' });
                }}
              >
                <Pencil aria-hidden className="i" size={16} />
                Rename or change it
              </button>
              <button
                type="button"
                onClick={() => {
                  close();
                  setAsking(true);
                }}
              >
                <Trash2 aria-hidden className="i" size={16} />
                Delete
              </button>
            </div>
          )}
        </Pop>
      )}
      {asking && (
        <Confirm
          title="Delete this layout?"
          yes="Delete"
          onYes={() => {
            setAsking(false);
            void session.deleteLayout(id);
          }}
          onNo={() => setAsking(false)}
        >
          <p>
            “{name}” goes away from this list. Projects that use it stay exactly as they are.
            {main && ' New projects start with the whole picture again.'}
          </p>
        </Confirm>
      )}
    </li>
  );
}
