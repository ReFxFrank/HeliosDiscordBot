'use client';

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type PointerEvent as PointerDown,
} from 'react';
import {
  AudioLines,
  Bell,
  Captions,
  Clapperboard,
  Drum,
  LockKeyhole,
  Plus,
  Repeat,
  Shapes,
  Sparkles,
  Sticker,
  Volume2,
  VolumeX,
  WandSparkles,
  ZoomIn,
  type LucideIcon,
} from 'lucide-react';
import { ACCEPT, dropped, pickFiles } from '../../lib/editor/handles';
import {
  clock,
  docEnd,
  endOf,
  isHeard,
  lastEnd,
  lineClips,
  MIN_LEN,
  newId,
  TAKES,
  TICKS,
  type Clip,
  type Line,
} from '../../lib/editor/model';
import {
  closeGap,
  gaps,
  moveAll,
  patchLevel,
  rowsOf,
  snap,
  toLine,
  toRow,
  trim,
} from '../../lib/editor/ops';
import { inAt } from '../../lib/editor/loop';
import type { Session } from '../../lib/editor/session';
import { volumeOf } from './control-row';
import { follow } from './drag';
import { EFFECT_ICONS, effectName, nameOf } from './effects';
import { useClipMenu } from './menu';
import { Pop } from './parts';
import { useEditor } from './use-editor';

interface Lane {
  kind: string;
  label: string;
  icon: LucideIcon;
  /** Not there yet for captions. */
  line?: Line;
  /** Shows the videos' own sound: the same clips again. */
  sound?: boolean;
}
const LANES: readonly Lane[] = [
  { kind: 'captions', label: 'Captions', icon: Captions },
  { kind: 'effects', label: 'Effects', icon: WandSparkles, line: 'effect' },
  { kind: 'elements', label: 'Elements', icon: Sticker, line: 'element' },
  { kind: 'alerts', label: 'Alerts', icon: Bell, line: 'alert' },
  { kind: 'video', label: 'Video', icon: Clapperboard, line: 'video' },
  { kind: 'video-sound', label: 'Video sound', icon: Volume2, line: 'video', sound: true },
  { kind: 'audios', label: 'Audios', icon: AudioLines, line: 'audio' },
  { kind: 'sounds', label: 'Sounds', icon: Drum, line: 'sound' },
];
const IMPORTS = [
  { label: 'Video', line: 'video', accept: ACCEPT.video, icon: Clapperboard },
  { label: 'Sticker or picture', line: 'element', accept: ACCEPT.image, icon: Sticker },
  { label: 'Alert', line: 'alert', accept: ACCEPT.alert, icon: Bell },
  { label: 'Audio or music', line: 'audio', accept: ACCEPT.audio, icon: AudioLines },
  { label: 'Sound effect', line: 'sound', accept: ACCEPT.audio, icon: Drum },
] as const;

/** What a file from the editor's own lists carries while it's dragged. */
export const ASSET_DRAG = 'application/x-editor-file';

/** Pixels per second the timeline can be zoomed in to. */
const CLOSEST = 300;
const RULER = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];
/** Lengths, in seconds, the unzoomed timeline steps through, so it doesn't resize with every edit. */
const SPANS = RULER.slice(6).flatMap((s) => [s, s * 1.5]);

const spanFor = (end: number): number => {
  const seconds = (end / TICKS) * 1.04;
  return (SPANS.find((span) => span >= seconds) ?? seconds) * TICKS;
};

type Mode = 'move' | 'start' | 'end';
/** What is under the mouse. `row`: which of the video lines, where those can be told apart. */
interface Spot {
  line: Line | null;
  row?: number;
}

/** From the top to the bottom. */
const ORDER = [...new Set(LANES.flatMap((lane) => lane.line ?? []))];
type Held = { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean };
/** With Shift a click selects everything up to there, with Ctrl it adds only that one. */
const isMore = (event: Held) => event.shiftKey || event.ctrlKey || event.metaKey;
const more = (session: Session, event: Held, id: string) =>
  event.shiftKey ? session.selectTo(id, ORDER) : session.selectMore(id);

/** One line for each kind of thing, under a ruler. The lines with sound have a volume of their own. */
export function Timeline({
  onEffect,
  onElement,
  onAnimate,
}: {
  onEffect: () => void;
  onElement: () => void;
  onAnimate: () => void;
}) {
  const { session, state } = useEditor();
  const { open: openMenu, menu } = useClipMenu(onElement, onAnimate);
  const doc = state.history.now;
  const box = useRef<HTMLElement>(null);
  const names = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLElement>(null);
  const [room, setRoom] = useState(800);
  const [left, setLeft] = useState(0);
  const [zoom, setZoom] = useState(0);
  /** While something is dragged the scale stays as it is. */
  const [held, setHeld] = useState<number | null>(null);
  /** The click that ends a drag selects nothing. */
  const dragged = useRef(false);
  /** And no line gets lower: the ones under it would come up to the mouse. */
  const most = useRef(new Map<string, number>());
  const [over, setOver] = useState<(Spot & { at: number }) | null>(null);

  const span = held ?? spanFor(lastEnd(doc));
  const fit = room / span;
  const px = fit * Math.max(1, CLOSEST / TICKS / fit) ** (zoom / 100);
  const width = span * px;

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
      setRoom(Math.max(100, el.clientWidth - (names.current?.offsetWidth ?? 208) - 14));
    };
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  // The playhead moves without redrawing anything, and the timeline follows it.
  const scale = useRef(px);
  useEffect(
    () =>
      session.onTick((tick) => {
        const x = tick * scale.current;
        if (head.current) head.current.style.transform = `translateX(${x}px)`;
        const el = box.current;
        if (!el) return;
        const view = el.clientWidth - (names.current?.offsetWidth ?? 208) - 14;
        if (x > el.scrollLeft + view + 1 || x < el.scrollLeft - 1) {
          el.scrollLeft = Math.max(0, x - view * 0.1);
        }
      }),
    [session],
  );
  // Zooming keeps the playhead where it is on the screen.
  useLayoutEffect(() => {
    const was = scale.current;
    scale.current = px;
    const el = box.current;
    if (!el || was === px) return;
    if (head.current) head.current.style.transform = `translateX(${session.tick * px}px)`;
    el.scrollLeft += session.tick * (px - was);
  }, [px, session]);

  /** The tick under a point of the screen. */
  const tickAt = (x: number): number => {
    const el = box.current;
    if (!el) return 0;
    const start = el.getBoundingClientRect().left + (names.current?.offsetWidth ?? 208);
    return Math.max(0, Math.round((x - start + el.scrollLeft) / px));
  };
  /** `lines`: of the videos as they were, for during a drag they change under the mouse. */
  const spotAt = (y: number, lines = videoLines()): Spot => {
    for (const lane of box.current?.querySelectorAll<HTMLElement>('.ed-lane[data-line]') ?? []) {
      const { top, bottom } = lane.getBoundingClientRect();
      if (y < top || y >= bottom) continue;
      const line = lane.dataset.line as Line;
      if (line !== 'video') return { line };
      // On their sound, which is right under them: a new line there.
      if (lane.dataset.sound !== undefined) return { line, row: lines.none ? 0 : -lines.below - 1 };
      const from = Math.floor(((y - top) / (bottom - top)) * lines.rows);
      return { line, row: lines.rows - 1 - from - lines.below };
    }
    return { line: null };
  };

  const videoLines = () => {
    const { rows, below, none } =
      box.current?.querySelector<HTMLElement>('.ed-lane[data-rows]')?.dataset ?? {};
    return { rows: Number(rows ?? 1), below: Number(below ?? 0), none: none !== undefined };
  };
  /** Above or below the videos: how far a video is from the line it is on. */
  const isAbove = (y: number): boolean => {
    const lane = box.current?.querySelector<HTMLElement>('.ed-lane[data-rows]');
    return lane ? y < lane.getBoundingClientRect().top : false;
  };

  const scrub = (event: PointerDown) => {
    if (event.button !== 0) return;
    session.seek(tickAt(event.clientX));
    follow(
      (at) => session.seek(tickAt(at.clientX)),
      () => undefined,
    );
  };

  const drag = (event: PointerDown, clip: Clip, mode: Mode) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    dragged.current = false;
    if (isMore(event)) {
      more(session, event, clip.id);
      return;
    }
    // One of several takes the others along; a click without moving selects only that one.
    if (!session.state.picked.includes(clip.id)) session.select(clip.id);
    const base = session.doc;
    const picked = new Set(session.state.picked);
    // What moves along is nothing to line up with.
    const still = {
      ...base,
      clips: base.clips.filter((each) => each.id === clip.id || !picked.has(each.id)),
    };
    const key = `drag:${newId()}`;
    const cutId = newId();
    const from = { x: event.clientX, y: event.clientY, tick: tickAt(event.clientX) };
    const kind = state.assets.get(clip.asset)?.kind;
    const fileLen = session.fileLength(clip);
    const ownRow = clip.line === 'video' ? rowsOf(base, 'video').rows.get(clip.id) : undefined;
    const lone = lineClips(base, 'video').every((each) => each.id === clip.id);
    const were = videoLines();
    // By its sound: as long as the mouse stays on those it only moves in time.
    const sounds = (event.currentTarget as Element).closest('.ed-lane[data-sound]');
    let moving = false;
    follow(
      (at) => {
        if (!moving) {
          if (Math.abs(at.clientX - from.x) < 4 && Math.abs(at.clientY - from.y) < 8) return;
          moving = true;
          dragged.current = true;
          session.hold();
          setHeld(span);
        }
        const el = box.current;
        if (el) {
          const { left: a, right: b } = el.getBoundingClientRect();
          if (at.clientX > b - 24) el.scrollLeft += 14;
          else if (at.clientX < a + (names.current?.offsetWidth ?? 208) + 24) el.scrollLeft -= 14;
        }
        const by = tickAt(at.clientX) - from.tick;
        const reach = Math.round(8 / px);
        if (mode === 'move') {
          let to = clip.start + by;
          to += snap(still, clip.id, [to, to + clip.len], session.tick, reach);
          let { line, row } = spotAt(at.clientY, were);
          const beside = sounds?.getBoundingClientRect();
          if (beside && at.clientY >= beside.top && at.clientY < beside.bottom) row = ownRow;
          if (clip.line === 'video' && line && line !== 'video') {
            // A video stays one: past the videos it gets a new line there.
            row = isAbove(at.clientY) ? were.rows : -were.below - 1;
            line = 'video';
          }
          const fits = picked.size < 2 && line && kind && TAKES[line].includes(kind);
          // The only video has nothing to be over or under.
          const toOther =
            line === 'video' && row !== undefined && row !== ownRow && !(lone && ownRow === 0);
          session.apply(
            fits && toOther
              ? toRow(base, clip.id, row!, to, cutId)
              : fits && line && line !== clip.line
                ? toLine(base, clip.id, line, to, cutId)
                : moveAll(base, picked, clip.id, to),
            key,
          );
        } else {
          let to = (mode === 'start' ? clip.start : endOf(clip)) + by;
          const loops = kind === 'video' && fileLen - clip.in >= MIN_LEN;
          // Where the file ends, or starts over, it holds on for a moment.
          const { from: begins, len: each } = clip.loop ?? {
            from: clip.in,
            len: Math.max(1, fileLen - clip.in),
          };
          const first = clip.start - (clip.in - begins);
          const seam = first + Math.max(1, Math.round((to - first) / each)) * each;
          if (mode === 'end' && loops && Math.abs(seam - to) <= reach) to = seam;
          else to += snap(base, clip.id, [to], session.tick, reach);
          session.apply(trim(base, clip.id, mode, to, fileLen, loops), key);
        }
      },
      (cancelled) => {
        if (cancelled && moving) session.apply(base, key);
        session.settle();
        session.letGo();
        setHeld(null);
        const now = session.doc.clips.find((each) => each.id === clip.id);
        const [was, is] = [clip, now].map((each) => (each?.over ?? 0) < 0);
        if (moving && is && !was) session.isUnder(clip.id);
        // What it said about that isn't true any more.
        if (moving && was && !is) session.hush();
      },
    );
  };

  const isFiles = (event: DragEvent) => event.dataTransfer.types.includes('Files');
  const isAsset = (event: DragEvent) => event.dataTransfer.types.includes(ASSET_DRAG);
  const dragOver = (event: DragEvent) => {
    if (!isFiles(event) && !isAsset(event)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'copy';
    const next = { ...spotAt(event.clientY), at: tickAt(event.clientX) };
    if (next.line !== over?.line || next.row !== over.row || next.at !== over.at) setOver(next);
  };
  const drop = (event: DragEvent) => {
    if (!isFiles(event) && !isAsset(event)) return;
    event.preventDefault();
    event.stopPropagation();
    setOver(null);
    // Dropping the very first thing: it starts at the beginning, not somewhere in the empty space.
    const first = docEnd(session.doc) === 0;
    const where = { ...spotAt(event.clientY), at: first ? 0 : tickAt(event.clientX) };
    if (isAsset(event)) session.add(event.dataTransfer.getData(ASSET_DRAG), where);
    else void dropped(event.dataTransfer).then((files) => session.import(files, where));
  };

  const step = (RULER.find((s) => s * TICKS * px >= 64) ?? 3600) * TICKS;
  const firstMark = Math.floor(left / px / step);
  const marks = Array.from(
    { length: Math.ceil(room / px / step) + 2 },
    (_, i) => (firstMark + i) * step,
  ).filter((mark) => mark * px <= width - 20);

  const isVideo = (clip: Clip) => clip.line === 'video';
  const hasSound = (clip: Clip) =>
    isVideo(clip) && state.assets.get(clip.asset)?.meta.sound !== false;
  const empty = gaps(doc);
  if (held === null) most.current.clear();
  const lanes = LANES.map((lane) => {
    const placed = lane.line ? rowsOf(doc, lane.line) : null;
    const rowOf = (id: string) => placed?.rows.get(id) ?? 0;
    const heardRows = lane.sound ? doc.clips.filter(hasSound).map((clip) => rowOf(clip.id)) : [];
    /** How many of its rows are under the main one. */
    const lowest = lane.sound ? Math.max(0, -Math.min(0, ...heardRows)) : (placed?.below ?? 0);
    const count = lane.sound
      ? 1 + Math.max(0, ...heardRows) + lowest
      : (placed?.count ?? 1) + lowest;
    // Over the videos there is always an empty line, to drag one to. During a
    // drag its room is used, also for a line under them, so no line changes
    // height and moves away under the mouse.
    const spare = lane.kind === 'video' && held === null && doc.clips.some(isVideo) ? 1 : 0;
    const had = most.current.get(lane.kind) ?? 1;
    // The timeline grows upwards, so a line that got higher under the videos
    // would push them away from the mouse: that waits until it lets go.
    const rows = lane.sound && held !== null ? had : Math.max(count + spare, had);
    most.current.set(lane.kind, rows);
    return {
      ...lane,
      rows,
      lowest,
      /** From the top; the front one is on top. */
      at: (row: number) => Math.min(rows - 1, Math.max(0, rows - 1 - row - lowest)),
      rowOf,
      free: lane.kind === 'video' && rows > count,
    };
  });
  const allRows = lanes.reduce((sum, lane) => sum + lane.rows, 0);

  const lines = (
    <section
      className="ed-time"
      aria-label="Timeline"
      ref={box}
      style={{ '--w': `${width}px`, '--all': allRows } as CSSProperties}
      onScroll={(event) => setLeft(event.currentTarget.scrollLeft)}
      onDragOver={dragOver}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(null);
      }}
      onDrop={drop}
    >
      <div className="ed-time-top" ref={names}>
        <Pop
          label="Import"
          className="n-btn n-btn-sm"
          button={
            <>
              <Plus aria-hidden className="i" size={16} />
              Import
            </>
          }
        >
          {(close) => (
            <ul className="ed-menu">
              {IMPORTS.map(({ label, line, accept, icon: Icon }) => (
                <li key={line}>
                  <button
                    type="button"
                    onClick={() => {
                      close();
                      void pickFiles(accept).then((files) =>
                        session.import(files, { line, at: null }),
                      );
                    }}
                  >
                    <Icon aria-hidden className="i" size={17} />
                    {label}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Pop>
        <label className="ed-zoom" title="Timeline zoom">
          <ZoomIn aria-hidden className="i" size={16} />
          <input
            type="range"
            className="n-range"
            min={0}
            max={100}
            value={zoom}
            aria-label="Timeline zoom"
            style={{ '--v': `${zoom}%` } as CSSProperties}
            onChange={(event) => setZoom(Number(event.target.value))}
          />
        </label>
      </div>
      <div className="ed-ruler" aria-hidden onPointerDown={scrub}>
        {marks.map((mark) => (
          <span key={mark} style={{ left: mark * px }}>
            {clock(mark, step < TICKS)}
          </span>
        ))}
      </div>

      {lanes.map((lane) => {
        const Icon = lane.icon;
        const { line } = lane;
        // The videos' sound has its volume on its own line, not on the pictures' one.
        const heard = line && isHeard(line) && (line !== 'video' || lane.sound) ? line : null;
        const level = heard && doc.levels[heard];
        const takes = over?.line === line && line !== undefined && TAKES[line].length > 0;
        return (
          <div
            className="ed-line"
            key={lane.kind}
            data-kind={lane.kind}
            style={{ '--rows': lane.rows } as CSSProperties}
          >
            <div className="ed-line-name">
              <Icon aria-hidden className="i" size={15} />
              <span className="cut">{lane.label}</span>
              {heard && level && (
                <>
                  <input
                    type="range"
                    className="n-range"
                    min={0}
                    max={200}
                    value={Math.round(level.volume * 100)}
                    title={`${lane.label} volume (changes your export): ${Math.round(level.volume * 100)}%. Double-click for 100%.`}
                    aria-label={`${lane.label} volume (changes your export)`}
                    aria-valuetext={`${Math.round(level.volume * 100)}%`}
                    data-mute={level.muted ? '' : undefined}
                    style={{ '--v': `${level.volume * 50}%` } as CSSProperties}
                    onChange={(event) =>
                      session.apply(
                        patchLevel(session.doc, heard, {
                          volume: volumeOf(event.target),
                          muted: false,
                        }),
                        `level:${heard}`,
                      )
                    }
                    onDoubleClick={() => session.apply(patchLevel(doc, heard, { volume: 1 }))}
                    onPointerUp={() => session.settle()}
                    onBlur={() => session.settle()}
                  />
                  <button
                    type="button"
                    className="n-btn n-btn-icon ed-mute"
                    aria-pressed={level.muted}
                    title={`${level.muted ? 'Unmute' : 'Mute'} ${lane.label.toLowerCase()} (changes your export)`}
                    aria-label={`Mute ${lane.label.toLowerCase()} (changes your export)`}
                    onClick={() => session.apply(patchLevel(doc, heard, { muted: !level.muted }))}
                  >
                    {level.muted ? (
                      <VolumeX aria-hidden className="i" size={15} />
                    ) : (
                      <Volume2 aria-hidden className="i" size={15} />
                    )}
                  </button>
                </>
              )}
            </div>
            {line ? (
              <ul
                className="ed-lane"
                aria-label={lane.label}
                data-line={line}
                // Only there can the lines be told apart.
                data-rows={lane.kind === 'video' ? lane.rows : undefined}
                data-below={lane.kind === 'video' ? lane.lowest : undefined}
                data-none={lane.kind === 'video' && !doc.clips.some(isVideo) ? '' : undefined}
                data-sound={lane.sound ? '' : undefined}
                data-over={takes && line !== 'video' ? '' : undefined}
                onPointerDown={(event) => {
                  if (event.button === 0 && !isMore(event)) session.select(null);
                  scrub(event);
                }}
              >
                {lane.kind === 'video' && takes && (
                  <li
                    className="ed-row-over"
                    aria-hidden
                    style={
                      { '--at': lane.rows - 1 - (over?.row ?? 0) - lane.lowest } as CSSProperties
                    }
                  />
                )}
                {lane.free && (
                  <li className="ed-row-free" aria-hidden>
                    <span>Drag a video up here, or under the others, for a line of its own</span>
                  </li>
                )}
                {lineClips(doc, line).map((clip) => {
                  const asset = state.assets.get(clip.asset);
                  if (lane.sound && asset && !asset.meta.sound) return null;
                  const name = effectName(clip) || (nameOf(clip, state.assets) ?? 'Deleted file');
                  const Mark = clip.effect
                    ? EFFECT_ICONS[clip.effect.kind]
                    : clip.fx && !lane.sound
                      ? Sparkles
                      : clip.figure
                        ? Shapes
                        : null;
                  const seams = clip.loop && !lane.sound ? clip.loop : null;
                  const quiet = clip.muted || Boolean(level?.muted);
                  const shows = line !== 'video' || lane.sound;
                  const changed = shows && isHeard(line) && clip.volume !== 1 && !clip.muted;
                  return (
                    <li
                      key={clip.id}
                      className="ed-item"
                      style={
                        {
                          left: clip.start * px,
                          width: Math.max(3, clip.len * px),
                          '--at': lane.at(lane.rowOf(clip.id)),
                          ...(seams && {
                            '--each': `${seams.len * px}px`,
                            '--first': `${(seams.len - (inAt(clip, 0) - seams.from)) * px}px`,
                          }),
                        } as CSSProperties
                      }
                      data-loop={seams ? '' : undefined}
                      data-on={state.picked.includes(clip.id) ? '' : undefined}
                      data-gone={session.sources.has(clip) ? undefined : ''}
                      data-mute={shows && quiet ? '' : undefined}
                    >
                      <button
                        type="button"
                        aria-pressed={state.picked.includes(clip.id)}
                        aria-label={`${name}, ${lane.label}, from ${clock(clip.start, true)} to ${clock(endOf(clip), true)}`}
                        title={
                          session.sources.has(clip)
                            ? `${name}. Ctrl-click to add one, Shift-click to select up to here.`
                            : `${name}: this file isn’t here`
                        }
                        onPointerDown={(event) => drag(event, clip, 'move')}
                        onContextMenu={(event) => openMenu(event, clip, 'timeline')}
                        // Or Shift marks the text of the page up to here.
                        onMouseDown={(event) => event.shiftKey && event.preventDefault()}
                        onClick={(event) => {
                          // With the keyboard; the mouse did it when it was pressed.
                          if (isMore(event)) {
                            if (!event.detail) more(session, event, clip.id);
                          } else if (!dragged.current || !event.detail) {
                            session.select(clip.id);
                            if (clip.effect) onEffect();
                          }
                        }}
                      >
                        <span>
                          {shows && clip.muted && <VolumeX aria-hidden className="i" size={13} />}
                          {Mark && <Mark aria-hidden className="i" size={13} />}
                          {clip.locked && <LockKeyhole aria-hidden className="i" size={12} />}
                          {seams && <Repeat aria-label="Starts over" className="i" size={13} />}
                          <span className="cut">{name}</span>
                          {changed && <small>{Math.round(clip.volume * 100)}%</small>}
                        </span>
                      </button>
                      <i data-edge="start" onPointerDown={(event) => drag(event, clip, 'start')} />
                      <i data-edge="end" onPointerDown={(event) => drag(event, clip, 'end')} />
                    </li>
                  );
                })}
                {lane.kind === 'video' &&
                  empty.map((gap) => (
                    <li
                      key={`gap${gap.start}`}
                      className="ed-gap"
                      style={
                        {
                          left: gap.start * px,
                          width: (gap.end - gap.start) * px,
                          '--at': lane.at(0),
                        } as CSSProperties
                      }
                    >
                      <button
                        type="button"
                        title="Close this gap"
                        aria-label={`Close the gap at ${clock(gap.start, true)}`}
                        onPointerDown={(event) => event.stopPropagation()}
                        onClick={() => session.apply(closeGap(doc, gap.start))}
                      >
                        Close gap
                      </button>
                    </li>
                  ))}
              </ul>
            ) : (
              <p className="ed-lane ed-later">
                <span>Coming soon</span>
              </p>
            )}
          </div>
        );
      })}
      <div className="ed-head" aria-hidden>
        <i ref={head} />
        {over && <b style={{ left: over.at * px }} />}
      </div>
    </section>
  );
  // Beside it: a press in the menu isn’t one on the timeline.
  return (
    <>
      {lines}
      {menu}
    </>
  );
}
