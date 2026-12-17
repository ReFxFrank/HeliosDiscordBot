'use client';

import {
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { Play, Square } from 'lucide-react';
import {
  STROBE_WARNING,
  type RaidPartyConfig,
  type StreamAlertDesign,
  type StreamAlertTrigger,
  type StreamAlertVarName,
  type StreamAlertVars,
} from '@refx/shared';
import { inputClass } from '../../ui/form';
import { buttonClass } from '../../ui/button';
import { Switch } from '../../ui/switch';
import { unlockStreamAlertAudio } from '../../../lib/stream-alert-audio';
import { StreamAlertStyles, StreamAlertView, useStreamAlertCycle } from './alert-view';
import { RaidPartyView, useRaidPartyCycle } from './party-view';
import {
  SAMPLE_NAME,
  SAMPLE_VIEWERS,
  dragPosition,
  dragWidth,
  nudgePosition,
  sampleVars,
  varsForTrigger,
} from './stream-alerts-form';

/**
 * The live previews: a 16:9 checkerboard (like OBS shows a see-through
 * source) rendering the real alert or party, with handles to drag things into
 * place and to set their width. The overlay is never iframed here (its CSP
 * forbids that); the same React components render directly.
 */

/** Something on the canvas that can be dragged: its centre and width, in %. */
export interface StageBox {
  id: string;
  label: string;
  x: number;
  y: number;
  width: number;
  minWidth: number;
}

type Drag =
  | { id: string; mode: 'move'; startX: number; startY: number; from: { x: number; y: number } }
  | { id: string; mode: 'resize' };

/** How close to a box's dot a finger must press to move it (px). */
const TOUCH_GRAB_PX = 28;

const CHECKER = {
  dark: {
    backgroundColor: '#2a2a31',
    backgroundImage:
      'linear-gradient(45deg,#33333b 25%,transparent 25%),linear-gradient(-45deg,#33333b 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#33333b 75%),linear-gradient(-45deg,transparent 75%,#33333b 75%)',
  },
  light: {
    backgroundColor: '#d9dadf',
    backgroundImage:
      'linear-gradient(45deg,#c7c8ce 25%,transparent 25%),linear-gradient(-45deg,#c7c8ce 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#c7c8ce 75%),linear-gradient(-45deg,transparent 75%,#c7c8ce 75%)',
  },
} as const;

/**
 * The 16:9 canvas. Pressing anywhere picks the nearest box and drags it; the
 * square at a box's right end sets its width. The centre dot also takes the
 * arrow keys (Shift for bigger steps).
 */
export function PreviewStage({
  boxes,
  selected,
  light = false,
  onSelect,
  onMove,
  onResize,
  children,
}: {
  boxes: readonly StageBox[];
  selected?: string | null;
  light?: boolean;
  onSelect?: (id: string) => void;
  onMove: (id: string, at: { x: number; y: number }) => void;
  onResize: (id: string, width: number) => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [dragging, setDragging] = useState(false);

  const rect = () => ref.current?.getBoundingClientRect() ?? null;
  const pointerPct = (event: PointerEvent, box: DOMRect) => ({
    x: ((event.clientX - box.left) / box.width) * 100,
    y: ((event.clientY - box.top) / box.height) * 100,
  });
  const nearest = (at: { x: number; y: number }, area: DOMRect): StageBox | null => {
    let best: StageBox | null = null;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const box of boxes) {
      const dx = ((box.x - at.x) / 100) * area.width;
      const dy = ((box.y - at.y) / 100) * area.height;
      // The selected box wins ties, so overlapping boxes stay easy to grab.
      const distance = Math.hypot(dx, dy) - (box.id === selected ? 24 : 0);
      if (distance < bestDistance) {
        best = box;
        bestDistance = distance;
      }
    }
    return best;
  };

  const start = (event: PointerEvent<HTMLDivElement>, next: Drag) => {
    drag.current = next;
    setDragging(true);
    event.currentTarget.setPointerCapture(event.pointerId);
    onSelect?.(next.id);
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const area = rect();
    if (!area) return;
    const at = pointerPct(event, area);
    const box = nearest(at, area);
    if (!box) return;
    // A finger anywhere else on the preview scrolls the page; only a press on
    // (or right by) a box's dot moves it. A mouse can grab from anywhere.
    if (event.pointerType !== 'mouse') {
      const dx = ((box.x - at.x) / 100) * area.width;
      const dy = ((box.y - at.y) / 100) * area.height;
      if (Math.hypot(dx, dy) > TOUCH_GRAB_PX) return;
    }
    start(event, {
      id: box.id,
      mode: 'move',
      startX: event.clientX,
      startY: event.clientY,
      from: { x: box.x, y: box.y },
    });
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    const area = rect();
    if (!current || !area) return;
    if (current.mode === 'move') {
      onMove(
        current.id,
        dragPosition(
          current.from,
          event.clientX - current.startX,
          event.clientY - current.startY,
          area,
        ),
      );
      return;
    }
    const box = boxes.find((entry) => entry.id === current.id);
    if (box) onResize(box.id, dragWidth(box.x, pointerPct(event, area).x, box.minWidth));
  };

  const end = () => {
    drag.current = null;
    setDragging(false);
  };

  const onKey = (box: StageBox) => (event: KeyboardEvent<HTMLButtonElement>) => {
    const at = nudgePosition(box, event.key, event.shiftKey);
    if (!at) return;
    event.preventDefault();
    onSelect?.(box.id);
    onMove(box.id, at);
  };

  return (
    <div
      ref={ref}
      className="relative w-full touch-pan-y overflow-hidden rounded-lg border border-[var(--color-line)] select-none"
      style={{
        aspectRatio: '16 / 9',
        ...CHECKER[light ? 'light' : 'dark'],
        backgroundSize: '20px 20px',
        backgroundPosition: '0 0,0 10px,10px -10px,-10px 0',
        cursor: dragging ? 'grabbing' : 'grab',
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerCancel={end}
    >
      {children}
      {boxes.map((box) => {
        const active = box.id === selected;
        const color = active ? 'var(--color-accent)' : 'rgb(255 255 255 / 0.55)';
        const left = Math.max(0, box.x - box.width / 2);
        const right = Math.min(100, box.x + box.width / 2);
        // The name sits beside the box (left, else right) so it never covers
        // the alert's words; only a box spanning the whole width gets it on top.
        const labelStyle: CSSProperties =
          left >= 10
            ? {
                left: `calc(${left}% - 8px)`,
                top: `${box.y}%`,
                transform: 'translate(-100%, -50%)',
              }
            : right <= 90
              ? {
                  left: `calc(${right}% + 10px)`,
                  top: `${box.y}%`,
                  transform: 'translate(0, -50%)',
                }
              : { left: `${box.x}%`, top: '6px', transform: 'translate(-50%, 0)' };
        return (
          <div key={box.id} className="pointer-events-none absolute inset-0">
            <div
              className="absolute border-t border-dashed"
              style={{
                left: `${left}%`,
                width: `${right - left}%`,
                top: `${box.y}%`,
                borderColor: color,
              }}
            />
            <span
              className="absolute rounded px-1 text-2xs font-medium whitespace-nowrap text-black"
              style={{
                ...labelStyle,
                background: active ? 'var(--color-accent)' : 'rgb(255 255 255 / 0.75)',
              }}
            >
              {box.label}
            </span>
            <button
              type="button"
              aria-label={`Move ${box.label}. Arrow keys nudge it.`}
              onKeyDown={onKey(box)}
              onFocus={() => onSelect?.(box.id)}
              className="pointer-events-auto absolute h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 touch-none rounded-full border-2 border-black/60 outline-none before:absolute before:-inset-3 before:content-[''] focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
              style={{ left: `${box.x}%`, top: `${box.y}%`, background: color }}
            />
            <div
              role="presentation"
              title={`Drag to set the width of ${box.label}`}
              onPointerDown={(event) => {
                if (event.button !== 0) return;
                event.stopPropagation();
                start(event, { id: box.id, mode: 'resize' });
              }}
              className="pointer-events-auto absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize touch-none border-2 border-black/60 before:absolute before:-inset-2.5 before:content-['']"
              style={{ left: `${right}%`, top: `${box.y}%`, background: color }}
            />
          </div>
        );
      })}
    </div>
  );
}

/** The bar under a preview: play, and switches for sound, motion and background. */
function PreviewControls({
  playing,
  onPlay,
  onStop,
  playLabel,
  sound,
  onSound,
  reduceMotion,
  onReduceMotion,
  light,
  onLight,
  children,
}: {
  playing: boolean;
  onPlay: () => void;
  onStop: () => void;
  playLabel: string;
  sound: boolean;
  onSound: (next: boolean) => void;
  reduceMotion: boolean;
  onReduceMotion: (next: boolean) => void;
  light: boolean;
  onLight: (next: boolean) => void;
  children?: ReactNode;
}) {
  const toggle = (label: string, checked: boolean, onChange: (next: boolean) => void) => (
    <span className="flex items-center gap-2 text-xs text-[var(--color-fg-muted)]">
      <Switch checked={checked} onChange={onChange} label={label} />
      {label}
    </span>
  );
  return (
    <div className="flex flex-wrap items-center gap-3">
      {playing ? (
        <button type="button" className={buttonClass('secondary', 'sm')} onClick={onStop}>
          <Square className="h-3.5 w-3.5" aria-hidden /> Stop
        </button>
      ) : (
        <button
          type="button"
          className={buttonClass('secondary', 'sm')}
          onClick={() => {
            unlockStreamAlertAudio();
            onPlay();
          }}
        >
          <Play className="h-3.5 w-3.5" aria-hidden /> {playLabel}
        </button>
      )}
      {children}
      {toggle('Sound', sound, onSound)}
      {toggle('Reduce motion in preview', reduceMotion, onReduceMotion)}
      {toggle('Light background', light, onLight)}
    </div>
  );
}

/** Sample values typed by the streamer, as numbers where they look like one. */
export function mergeVars(base: StreamAlertVars, typed: Record<string, string>): StreamAlertVars {
  const vars: StreamAlertVars = { ...base };
  for (const [name, text] of Object.entries(typed)) {
    const key = name as StreamAlertVarName;
    const trimmed = text.trim();
    if (!trimmed) continue;
    vars[key] = /^\d{1,12}$/.test(trimmed) ? Number(trimmed) : trimmed;
  }
  return vars;
}

/**
 * The designer's live preview: the alert held on screen so it can be dragged,
 * ▶ Replay to watch it come in, stay and go, and editable sample values.
 */
export function AlertPreview({
  design,
  trigger,
  name,
  masterVolume,
  onPosition,
  typed: typedProp,
  onTyped,
}: {
  design: StreamAlertDesign;
  trigger: StreamAlertTrigger;
  /** The alert's name (fills $(goal) in the sample). */
  name: string;
  masterVolume: number;
  onPosition: (change: Partial<StreamAlertDesign['position']>) => void;
  /** Sample values typed in, when the parent keeps them (so the OBS test uses them too). */
  typed?: Record<string, string>;
  onTyped?: (typed: Record<string, string>) => void;
}) {
  const [play, setPlay] = useState<number | null>(null);
  const [sound, setSound] = useState(true);
  const [reduceMotion, setReduceMotion] = useState(false);
  const [light, setLight] = useState(false);
  const [ownTyped, setOwnTyped] = useState<Record<string, string>>({});
  const typed = typedProp ?? ownTyped;
  const setTyped = (update: (prev: Record<string, string>) => Record<string, string>) => {
    const next = update(typed);
    if (onTyped) onTyped(next);
    else setOwnTyped(next);
  };
  const cycle = useStreamAlertCycle(design, play ?? 'hold', () => setPlay(null));
  const playing = play !== null;
  const base = sampleVars(trigger, name);
  const vars = mergeVars(base, typed);
  const names = varsForTrigger(trigger);

  return (
    <div className="flex flex-col gap-3">
      <StreamAlertStyles />
      <PreviewStage
        light={light}
        selected="alert"
        boxes={[{ id: 'alert', label: 'Alert', ...design.position, minWidth: 5 }]}
        onMove={(_, at) => onPosition(at)}
        onResize={(_, width) => onPosition({ width })}
      >
        <StreamAlertView
          key={playing ? `play-${play}` : 'hold'}
          design={design}
          vars={vars}
          phase={playing ? cycle.phase : 'shown'}
          playKey={play ?? 'hold'}
          muted={!sound}
          reduceMotion={reduceMotion}
          preview
          masterVolume={masterVolume}
          onPhaseEnd={playing ? cycle.onPhaseEnd : undefined}
          onMediaEnd={playing ? cycle.onMediaEnd : undefined}
        />
      </PreviewStage>
      <PreviewControls
        playing={playing}
        onPlay={() => setPlay(Date.now())}
        onStop={() => setPlay(null)}
        playLabel="Replay"
        sound={sound}
        onSound={setSound}
        reduceMotion={reduceMotion}
        onReduceMotion={setReduceMotion}
        light={light}
        onLight={setLight}
      />
      {names.length > 0 && (
        <details className="rounded-lg border border-[var(--color-line)] bg-[var(--color-surface-sunken)] px-3 py-2">
          <summary className="cursor-pointer text-sm text-[var(--color-fg)] select-none">
            Sample values
          </summary>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {names.map((varName) => (
              <label key={varName} className="flex flex-col gap-1">
                <span className="font-mono text-xs text-[var(--color-fg-muted)]">{`$(${varName})`}</span>
                <input
                  className={inputClass}
                  value={typed[varName] ?? ''}
                  placeholder={base[varName] === undefined ? '' : String(base[varName])}
                  maxLength={200}
                  onChange={(e) => setTyped((prev) => ({ ...prev, [varName]: e.target.value }))}
                />
              </label>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}

/** Which part of the party is being dragged: the text block or a picture by id. */
export type PartyTarget = 'text' | string;

/**
 * The Raid Party preview: held in full swing so the text and pictures can be
 * dragged, or played through (5 seconds of party, or its full length). The
 * strobe only flashes here after a confirm.
 */
export function PartyPreview({
  party,
  masterVolume,
  selected,
  onSelect,
  onTextPosition,
  onItemPosition,
}: {
  party: RaidPartyConfig;
  masterVolume: number;
  selected: PartyTarget | null;
  onSelect: (target: PartyTarget) => void;
  onTextPosition: (change: Partial<RaidPartyConfig['text']['position']>) => void;
  onItemPosition: (id: string, change: { x?: number; y?: number; width?: number }) => void;
}) {
  const [play, setPlay] = useState<number | null>(null);
  const [full, setFull] = useState(false);
  const [sound, setSound] = useState(false);
  const [reduceMotion, setReduceMotion] = useState(false);
  const [light, setLight] = useState(false);
  const [strobeOk, setStrobeOk] = useState(false);
  const cycle = useRaidPartyCycle(play ?? 'hold', () => setPlay(null));
  const playing = play !== null;
  const strobeOn = party.lights.strobe.enabled;
  // Rows still waiting for an upload are left out; the quick preview plays 5 seconds of party.
  const ready: RaidPartyConfig = {
    ...party,
    music: { ...party.music, tracks: party.music.tracks.filter((track) => track.url) },
    items: party.items.filter((item) => item.url),
  };
  const shown: RaidPartyConfig =
    playing && !full ? { ...ready, durationSeconds: 5, endWithTrack: false } : ready;

  const boxes: StageBox[] = [
    { id: 'text', label: 'Text', ...party.text.position, minWidth: 5 },
    ...party.items.map((item, index) => ({
      id: item.id,
      label: `Picture ${index + 1}`,
      x: item.x,
      y: item.y,
      width: item.width,
      minWidth: 2,
    })),
  ];

  return (
    <div className="flex flex-col gap-3">
      <StreamAlertStyles />
      <PreviewStage
        light={light}
        boxes={boxes}
        selected={selected}
        onSelect={onSelect}
        onMove={(id, at) => (id === 'text' ? onTextPosition(at) : onItemPosition(id, at))}
        onResize={(id, width) =>
          id === 'text' ? onTextPosition({ width }) : onItemPosition(id, { width })
        }
      >
        <RaidPartyView
          key={playing ? `play-${play}` : 'hold'}
          party={shown}
          raider={{ name: SAMPLE_NAME, login: 'froggofan', avatar: null }}
          viewers={SAMPLE_VIEWERS}
          phase={playing ? cycle.phase : 'main'}
          playKey={play ?? 'hold'}
          muted={!sound || !playing}
          reduceMotion={reduceMotion}
          preview
          strobeAllowed={strobeOn && strobeOk}
          masterVolume={masterVolume}
          onPhaseEnd={playing ? cycle.onPhaseEnd : undefined}
        />
      </PreviewStage>
      <PreviewControls
        playing={playing}
        onPlay={() => setPlay(Date.now())}
        onStop={() => (playing ? cycle.stop() : undefined)}
        playLabel={full ? 'Play the whole party' : 'Play 5 seconds'}
        sound={sound}
        onSound={setSound}
        reduceMotion={reduceMotion}
        onReduceMotion={setReduceMotion}
        light={light}
        onLight={setLight}
      >
        <span className="flex items-center gap-2 text-xs text-[var(--color-fg-muted)]">
          <Switch checked={full} onChange={setFull} label="Full length" />
          Full length
        </span>
      </PreviewControls>
      {strobeOn && (
        <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--color-fg-muted)]">
          {strobeOk ? (
            <>
              <span>The strobe flashes in this preview.</span>
              <button
                type="button"
                className={buttonClass('ghost', 'sm')}
                onClick={() => setStrobeOk(false)}
              >
                Hide the strobe
              </button>
            </>
          ) : (
            <>
              <span>The strobe is hidden in this preview.</span>
              <button
                type="button"
                className={buttonClass('secondary', 'sm')}
                onClick={() => {
                  if (window.confirm(`${STROBE_WARNING}\n\nShow the strobe in this preview?`)) {
                    setStrobeOk(true);
                  }
                }}
              >
                Show the strobe
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
