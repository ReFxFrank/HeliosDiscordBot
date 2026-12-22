'use client';

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { Play, Square, Sun, Volume2, VolumeX, ZapOff } from 'lucide-react';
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
import { Art } from '../../pond/art';
import { pond } from '../../pond/pond';
import { phaseMs, streamAlertTiming } from '../../../lib/stream-alert-motion';
import { unlockStreamAlertAudio } from '../../../lib/stream-alert-audio';
import { StreamAlertStyles, StreamAlertView, useStreamAlertCycle } from './alert-view';
import { MoreFields } from './design-fields';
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
 * The live previews: a 16:9 window onto a pretend stream (a campfire at night,
 * or a bright one to check the words stay readable) rendering the real alert or party, with handles to drag things into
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

/** Moved further than this in one go (% of the canvas), an alert hops to its new place. */
const HOP_FROM = 2.5;

/**
 * The 16:9 canvas. Pressing anywhere picks the nearest box and drags it; the
 * square at a box's right end sets its width. The centre dot also takes the
 * arrow keys (Shift for bigger steps).
 */
export function PreviewStage({
  boxes,
  selected,
  light = false,
  happy = false,
  hopTo,
  badge,
  onSelect,
  onMove,
  onResize,
  children,
}: {
  boxes: readonly StageBox[];
  selected?: string | null;
  light?: boolean;
  /** The frog on camera likes what is playing. */
  happy?: boolean;
  /** Where the one thing on the canvas sits: it hops there when that changes by a snap. */
  hopTo?: { x: number; y: number };
  /** Something to say over the picture. */
  badge?: ReactNode;
  onSelect?: (id: string) => void;
  onMove: (id: string, at: { x: number; y: number }) => void;
  onResize: (id: string, width: number) => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [dragging, setDragging] = useState(false);
  const show = useRef<HTMLDivElement>(null);
  const was = useRef(hopTo);

  useLayoutEffect(() => {
    const from = was.current;
    was.current = hopTo;
    if (!from || !hopTo || drag.current || pond.still()) return;
    const dx = from.x - hopTo.x;
    const dy = from.y - hopTo.y;
    if (!(Math.hypot(dx, dy) > HOP_FROM)) return;
    show.current?.animate(
      [
        { translate: `${dx}% ${dy}%` },
        { translate: `${dx / 2}% ${dy / 2 - 9}%`, easing: 'cubic-bezier(.4,0,.9,.6)' },
        { translate: '0% 0%' },
      ],
      { duration: 460, easing: 'cubic-bezier(.1,.6,.4,1)' },
    );
    // Only the place counts, not the object it comes in.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hopTo?.x, hopTo?.y]);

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
      className="n-screen show"
      data-bright={light || undefined}
      data-held={dragging || undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerCancel={end}
    >
      <Art n="forest" />
      <span className="host">
        <Art n="frog" wear="headphones" mood={happy ? 'happy' : undefined} />
      </span>
      <div ref={show} className="show-in">
        {children}
      </div>
      {badge}
      {dragging &&
        boxes.map((box) =>
          box.id === selected ? (
            <span key={box.id} aria-hidden>
              {Math.abs(box.x - 50) < 0.6 && <span className="guide guide-x" />}
              {Math.abs(box.y - 50) < 0.6 && <span className="guide guide-y" />}
            </span>
          ) : null,
        )}
      {boxes.map((box) => {
        const active = box.id === selected;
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
          <div key={box.id} className="grip" data-on={active || undefined}>
            <div
              className="grip-line"
              style={{ left: `${left}%`, width: `${right - left}%`, top: `${box.y}%` }}
            />
            <span className="grip-name" style={labelStyle}>
              {box.label}
            </span>
            <button
              type="button"
              aria-label={`Move ${box.label}. Arrow keys nudge it.`}
              onKeyDown={onKey(box)}
              onFocus={() => onSelect?.(box.id)}
              className="grip-dot"
              style={{ left: `${box.x}%`, top: `${box.y}%` }}
            />
            <div
              role="presentation"
              title={`Drag to set the width of ${box.label}`}
              onPointerDown={(event) => {
                if (event.button !== 0) return;
                event.stopPropagation();
                start(event, { id: box.id, mode: 'resize' });
              }}
              className="grip-end"
              style={{ left: `${right}%`, top: `${box.y}%` }}
            />
          </div>
        );
      })}
    </div>
  );
}

/** How a preview is shown: with sound, without motion, on a bright picture. */
interface PreviewLook {
  sound: boolean;
  reduceMotion: boolean;
  light: boolean;
}

function PreviewSwitches({
  look,
  onLook,
}: {
  look: PreviewLook;
  onLook: (change: Partial<PreviewLook>) => void;
}) {
  const toggle = (label: string, on: boolean, icon: ReactNode, change: Partial<PreviewLook>) => (
    <button
      type="button"
      className="n-btn n-btn-icon peek-set"
      aria-pressed={on}
      aria-label={label}
      title={label}
      onClick={() => onLook(change)}
    >
      {icon}
    </button>
  );
  const Speaker = look.sound ? Volume2 : VolumeX;
  return (
    <span className="peek-sets" role="group" aria-label="In the preview">
      {toggle('Sound in the preview', look.sound, <Speaker className="i" size={17} aria-hidden />, {
        sound: !look.sound,
      })}
      {toggle(
        'Reduce motion in preview',
        look.reduceMotion,
        <ZapOff className="i" size={17} aria-hidden />,
        { reduceMotion: !look.reduceMotion },
      )}
      {toggle('Light background', look.light, <Sun className="i" size={17} aria-hidden />, {
        light: !look.light,
      })}
    </span>
  );
}

function PlayButton({
  playing,
  label,
  onPlay,
  onStop,
}: {
  playing: boolean;
  label: string;
  onPlay: () => void;
  onStop: () => void;
}) {
  return (
    <button
      type="button"
      className={buttonClass('primary', 'md', 'play')}
      onClick={() => {
        if (playing) {
          onStop();
          return;
        }
        unlockStreamAlertAudio();
        onPlay();
      }}
    >
      {playing ? (
        <Square className="i" size={14} fill="currentColor" aria-hidden />
      ) : (
        <Play className="i" size={15} fill="currentColor" aria-hidden />
      )}
      {playing ? 'Stop' : label}
    </button>
  );
}

/** "0.5 s", "6 s". */
const secondsText = (ms: number) => `${Math.round(ms / 100) / 10} s`;

/**
 * An alert's life from left to right: in, up, out. The marker runs along it
 * while the preview plays.
 */
function AlertLane({
  design,
  phase,
  playKey,
}: {
  design: StreamAlertDesign;
  /** The part playing now, or null at rest. */
  phase: 'in' | 'shown' | 'out' | null;
  playKey: number | null;
}) {
  const { animation } = design;
  const inMs = phaseMs(animation.in, 'in', animation.inMs, false);
  const outMs = phaseMs(animation.out, 'out', animation.outMs, false);
  const { shownMs, waitForMedia, maxShownMs } = streamAlertTiming(design);
  const total = inMs + shownMs + outMs;
  // The ends stay wide enough to read, however short they are.
  const share = (ms: number) => Math.min(28, Math.max(13, (ms / total) * 100));
  const a = share(inMs);
  const b = 100 - share(outMs);
  const run = {
    in: { from: 0, to: a, ms: inMs },
    shown: { from: a, to: b, ms: waitForMedia ? maxShownMs : shownMs },
    out: { from: b, to: 100, ms: outMs },
  };
  const now = phase ? run[phase] : null;
  return (
    <div
      className="lane"
      role="img"
      aria-label={`Comes in over ${secondsText(inMs)}, stays ${waitForMedia ? 'until its video or sound ends' : secondsText(shownMs)}, goes out over ${secondsText(outMs)}`}
    >
      <span className="lane-in" style={{ width: `${a}%` }} data-on={phase === 'in' || undefined}>
        In
      </span>
      <span className="lane-up" data-on={phase === 'shown' || undefined}>
        {waitForMedia ? 'Until it ends' : `Stays ${secondsText(shownMs)}`}
      </span>
      <span
        className="lane-out"
        style={{ width: `${100 - b}%` }}
        data-on={phase === 'out' || undefined}
      >
        Out
      </span>
      {now && (
        <i
          key={`${playKey}-${phase}`}
          className="lane-head"
          style={
            {
              '--a': `${now.from}%`,
              '--b': `${now.to}%`,
              '--ms': `${Math.max(1, now.ms)}ms`,
            } as CSSProperties
          }
        />
      )}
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

/** The values the preview and the OBS test fill into an alert's words. */
export function SampleValues({
  trigger,
  name,
  typed,
  onTyped,
}: {
  trigger: StreamAlertTrigger;
  /** The alert's name (fills $(goal) in the sample). */
  name: string;
  typed: Record<string, string>;
  onTyped: (typed: Record<string, string>) => void;
}) {
  const names = varsForTrigger(trigger);
  const base = sampleVars(trigger, name);
  if (names.length === 0) return null;
  return (
    <MoreFields title="Sample values" hint="What the preview and the test fill in">
      <p className="n-hint">
        “Send test to OBS” sends the alert as it is here, saved or not, with these values. It plays
        even while alerts are switched off.
      </p>
      <div className="three">
        {names.map((varName) => (
          <label key={varName} className="n-field">
            <span className="n-hint">
              <code>{`$(${varName})`}</code>
            </span>
            <input
              className={inputClass}
              value={typed[varName] ?? ''}
              placeholder={base[varName] === undefined ? '' : String(base[varName])}
              maxLength={200}
              onChange={(e) => onTyped({ ...typed, [varName]: e.target.value })}
            />
          </label>
        ))}
      </div>
    </MoreFields>
  );
}

/**
 * The designer's live preview: the alert held on screen so it can be dragged,
 * and a strip under it to play it through and send it to OBS.
 */
export function AlertPreview({
  design,
  trigger,
  name,
  masterVolume,
  onPosition,
  typed,
  cue = 0,
  children,
}: {
  design: StreamAlertDesign;
  trigger: StreamAlertTrigger;
  /** The alert's name (fills $(goal) in the sample). */
  name: string;
  masterVolume: number;
  onPosition: (change: Partial<StreamAlertDesign['position']>) => void;
  /** Sample values typed in. */
  typed: Record<string, string>;
  /** Goes up when a choice is best seen by playing the alert (without its sound). */
  cue?: number;
  /** The test button, at the end of the strip. */
  children?: ReactNode;
}) {
  const [play, setPlay] = useState<number | null>(null);
  const [quiet, setQuiet] = useState(false);
  const [look, setLook] = useState<PreviewLook>({ sound: true, reduceMotion: false, light: false });
  const cycle = useStreamAlertCycle(design, play ?? 'hold', () => setPlay(null));
  const playing = play !== null;
  const vars = mergeVars(sampleVars(trigger, name), typed);

  const seen = useRef(cue);
  useEffect(() => {
    if (seen.current === cue) return;
    seen.current = cue;
    if (pond.still()) return;
    setQuiet(true);
    setPlay(Date.now());
  }, [cue]);

  return (
    <div className="view">
      <StreamAlertStyles />
      <PreviewStage
        light={look.light}
        happy={playing}
        selected="alert"
        boxes={[{ id: 'alert', label: 'Alert', ...design.position, minWidth: 5 }]}
        hopTo={design.position}
        onMove={(_, at) => onPosition(at)}
        onResize={(_, width) => onPosition({ width })}
      >
        <StreamAlertView
          key={playing ? `play-${play}` : 'hold'}
          design={design}
          vars={vars}
          phase={playing ? cycle.phase : 'shown'}
          playKey={play ?? 'hold'}
          muted={!look.sound || quiet}
          reduceMotion={look.reduceMotion}
          preview
          masterVolume={masterVolume}
          onPhaseEnd={playing ? cycle.onPhaseEnd : undefined}
          onMediaEnd={playing ? cycle.onMediaEnd : undefined}
        />
      </PreviewStage>
      <div className="reel">
        <PlayButton
          playing={playing}
          label="Play"
          onPlay={() => {
            setQuiet(false);
            setPlay(Date.now());
          }}
          onStop={() => setPlay(null)}
        />
        <AlertLane design={design} phase={playing ? cycle.phase : null} playKey={play} />
        <PreviewSwitches
          look={look}
          onLook={(change) => setLook((prev) => ({ ...prev, ...change }))}
        />
        {children}
      </div>
    </div>
  );
}

/** Which part of the party is being dragged: the text block or a picture by id. */
export type PartyTarget = 'text' | string;

/** The party preview's own state, shared by the stage, its buttons and the timeline. */
export function usePartyPreview(party: RaidPartyConfig) {
  const [play, setPlay] = useState<number | null>(null);
  const [full, setFull] = useState(false);
  const [strobeOk, setStrobeOk] = useState(false);
  const [look, setLook] = useState<PreviewLook>({
    sound: false,
    reduceMotion: false,
    light: false,
  });
  const cycle = useRaidPartyCycle(play ?? 'hold', () => setPlay(null));
  // Rows still waiting for an upload are left out; the quick preview plays 5 seconds of party.
  const ready: RaidPartyConfig = {
    ...party,
    music: { ...party.music, tracks: party.music.tracks.filter((track) => track.url) },
    items: party.items.filter((item) => item.url),
  };
  const playing = play !== null;
  const shown: RaidPartyConfig =
    playing && !full ? { ...ready, durationSeconds: 5, endWithTrack: false } : ready;
  return {
    play,
    playing,
    phase: cycle.phase,
    onPhaseEnd: cycle.onPhaseEnd,
    start: () => setPlay(Date.now()),
    stop: () => (playing ? cycle.stop() : undefined),
    full,
    setFull,
    strobeOk,
    setStrobeOk,
    look,
    setLook,
    shown,
  };
}
export type PartyPreviewState = ReturnType<typeof usePartyPreview>;

/**
 * The Raid Party's stage: held in full swing so the text and pictures can be
 * dragged, or played through (5 seconds of party, or its full length).
 */
export function PartyPreview({
  party,
  preview,
  masterVolume,
  selected,
  running,
  onSelect,
  onTextPosition,
  onItemPosition,
}: {
  party: RaidPartyConfig;
  preview: PartyPreviewState;
  masterVolume: number;
  selected: PartyTarget | null;
  /** A party is on stream right now. */
  running: boolean;
  onSelect: (target: PartyTarget) => void;
  onTextPosition: (change: Partial<RaidPartyConfig['text']['position']>) => void;
  onItemPosition: (id: string, change: { x?: number; y?: number; width?: number }) => void;
}) {
  const { play, playing, look } = preview;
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
    <>
      <StreamAlertStyles />
      <PreviewStage
        light={look.light}
        happy
        boxes={boxes}
        selected={selected}
        badge={
          running && (
            <span className="n-badge is-live on-stage" data-in="pop">
              <span className="n-dot n-dot-live" aria-hidden />
              Party on stream
            </span>
          )
        }
        onSelect={onSelect}
        onMove={(id, at) => (id === 'text' ? onTextPosition(at) : onItemPosition(id, at))}
        onResize={(id, width) =>
          id === 'text' ? onTextPosition({ width }) : onItemPosition(id, { width })
        }
      >
        <RaidPartyView
          key={playing ? `play-${play}` : 'hold'}
          party={preview.shown}
          raider={{ name: SAMPLE_NAME, login: 'froggofan', avatar: null }}
          viewers={SAMPLE_VIEWERS}
          phase={playing ? preview.phase : 'main'}
          playKey={play ?? 'hold'}
          muted={!look.sound || !playing}
          reduceMotion={look.reduceMotion}
          preview
          strobeAllowed={party.lights.strobe.enabled && preview.strobeOk}
          masterVolume={masterVolume}
          onPhaseEnd={playing ? preview.onPhaseEnd : undefined}
        />
      </PreviewStage>
    </>
  );
}

/**
 * The buttons under the party's stage: play it here, how it's shown, and the
 * test button. The strobe only flashes in the preview after a confirm.
 */
export function PartyPreviewControls({
  party,
  preview,
  children,
}: {
  party: RaidPartyConfig;
  preview: PartyPreviewState;
  /** The test button, at the end of the row. */
  children?: ReactNode;
}) {
  return (
    <div className="onair">
      <PlayButton
        playing={preview.playing}
        label="Play"
        onPlay={preview.start}
        onStop={preview.stop}
      />
      <div className="n-seg" role="group" aria-label="How much of the party to play here">
        <span className="marker" data-marker="on" aria-hidden />
        <button
          type="button"
          aria-pressed={!preview.full}
          aria-label="5 seconds"
          onClick={() => preview.setFull(false)}
        >
          5 s
        </button>
        <button
          type="button"
          aria-pressed={preview.full}
          aria-label="The whole party"
          onClick={() => preview.setFull(true)}
        >
          All
        </button>
      </div>
      <PreviewSwitches
        look={preview.look}
        onLook={(change) => preview.setLook((prev) => ({ ...prev, ...change }))}
      />
      {children}
      {party.lights.strobe.enabled && (
        <p className="n-hint strobe-peek">
          {preview.strobeOk
            ? 'The strobe flashes in this preview.'
            : 'The strobe is hidden in this preview.'}
          <button
            type="button"
            className="link"
            onClick={() => {
              if (preview.strobeOk) {
                preview.setStrobeOk(false);
              } else if (window.confirm(`${STROBE_WARNING}\n\nShow the strobe in this preview?`)) {
                preview.setStrobeOk(true);
              }
            }}
          >
            {preview.strobeOk ? 'Hide the strobe' : 'Show the strobe'}
          </button>
        </p>
      )}
    </div>
  );
}
