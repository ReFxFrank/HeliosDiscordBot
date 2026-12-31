'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { LucideIcon } from 'lucide-react';
import {
  ClipboardPaste,
  Copy,
  CopyPlus,
  Headphones,
  Pause,
  Play,
  Scissors,
  SkipBack,
  SkipForward,
  Sparkles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { TOO_LOUD } from '../../lib/editor/mix';
import { clock, docEnd, isHeard, type Clip } from '../../lib/editor/model';
import { cutTargets, patchClip } from '../../lib/editor/ops';
import { hasEffects } from './effects';
import { Pop } from './parts';
import { useEditor } from './use-editor';

function Control({
  icon: Icon,
  label,
  keys,
  words,
  disabled,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  keys?: string;
  words?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={`n-btn n-btn-ghost n-btn-sm ${words ? 'ed-worded' : 'n-btn-icon'}`}
      disabled={disabled}
      aria-label={label}
      title={keys ? `${label} (${keys})` : label}
      onClick={onClick}
    >
      <Icon aria-hidden className="i" size={18} />
      {words && <span>{label}</span>}
    </button>
  );
}

/**
 * The volume a slider stands for. Dragged near 100% it stays there, so the
 * original level is easy to find back; the arrow keys go one by one.
 */
export const volumeOf = (slider: HTMLInputElement): number => {
  const percent = Number(slider.value);
  return slider.matches(':active') && Math.abs(percent - 100) < 4 ? 1 : percent / 100;
};

const LABEL = 'Clip volume (changes your export)';

/**
 * The volume of what is selected: 0 to 200%, mute, and back to how it was
 * recorded. With more than one, all get what is set; it shows the first.
 */
function ClipVolume({ clips }: { clips: readonly Clip[] }) {
  const { session, state } = useEditor();
  const doc = state.history.now;
  const [peak, setPeak] = useState(0);
  const clip = clips[0]!;
  const { id, asset, in: from, len } = clip;
  const patch = (to: Parameters<typeof patchClip>[2]) =>
    clips.reduce((next, each) => patchClip(next, each.id, to), session.doc);

  // Goes through the clip's sound once, to tell whether this volume is too much for it.
  const current = useRef(clip);
  current.current = clip;
  useEffect(() => {
    const stop = new AbortController();
    setPeak(0);
    session.loudest(current.current, stop.signal, setPeak);
    return () => stop.abort();
  }, [session, id, asset, from, len]);

  const percent = Math.round(clip.volume * 100);
  const line = isHeard(clip.line) ? doc.levels[clip.line].volume : 0;
  const loud = !clip.muted && clip.volume * line * peak > TOO_LOUD;
  return (
    <div className="ed-vol">
      <p>
        <b>{clips.length > 1 ? `Volume of ${clips.length} clips (changes your export)` : LABEL}</b>
        <span className="num">{clip.muted ? 'Muted' : `${percent}%`}</span>
      </p>
      <input
        type="range"
        className="n-range"
        min={0}
        max={200}
        value={percent}
        aria-label={LABEL}
        aria-valuetext={`${percent}%`}
        style={{ '--v': `${percent / 2}%` } as CSSProperties}
        onChange={(event) =>
          session.apply(
            patch({ volume: volumeOf(event.target), muted: false }),
            `volume:${clips.map((each) => each.id).join()}`,
          )
        }
        onPointerUp={() => session.settle()}
        onBlur={() => session.settle()}
      />
      <p className="ed-marks" aria-hidden>
        <span>0%</span>
        <span>100% is the original</span>
        <span>200%</span>
      </p>
      {loud && (
        <p className="ed-warn" role="status">
          This is so loud that parts will distort in your video.
        </p>
      )}
      <div className="ed-row">
        <button
          type="button"
          className="n-btn n-btn-sm"
          aria-pressed={clip.muted}
          onClick={() => session.apply(patch({ muted: !clip.muted }))}
        >
          <VolumeX aria-hidden className="i" size={16} />
          {clip.muted ? 'Unmute' : 'Mute'}
        </button>
        <button
          type="button"
          className="n-btn n-btn-sm"
          disabled={clips.every((each) => each.volume === 1 && !each.muted)}
          onClick={() => session.apply(patch({ volume: 1, muted: false }))}
        >
          Reset to 100%
        </button>
      </div>
    </div>
  );
}

const PREVIEW_VOLUME = 'video-editor:preview-volume';

function PreviewVolume() {
  const { session } = useEditor();
  const [percent, setPercent] = useState(80);
  useEffect(() => {
    try {
      const saved = Number(localStorage.getItem(PREVIEW_VOLUME) ?? 80);
      if (saved >= 0 && saved <= 100) setPercent(saved);
    } catch {
      // It starts at 80 again.
    }
  }, []);
  useEffect(() => session.setPreviewVolume((percent / 100) ** 2), [session, percent]);
  return (
    <label className="ed-loud" title="Preview volume (only you hear this)">
      <Headphones aria-hidden className="i" size={18} />
      <span>
        Preview volume
        <small>(only you hear this)</small>
      </span>
      <input
        type="range"
        className="n-range"
        min={0}
        max={100}
        value={percent}
        aria-label="Preview volume (only you hear this)"
        aria-valuetext={`${percent}%`}
        style={{ '--v': `${percent}%` } as CSSProperties}
        onChange={(event) => {
          setPercent(Number(event.target.value));
          try {
            localStorage.setItem(PREVIEW_VOLUME, event.target.value);
          } catch {
            // Only for this visit then.
          }
        }}
      />
    </label>
  );
}

/** The playhead's time, written straight into the page so playing doesn't redraw the editor. */
function Clock({ end }: { end: number }) {
  const { session } = useEditor();
  const text = useRef<HTMLSpanElement>(null);
  useEffect(
    () =>
      session.onTick((tick) => {
        if (text.current) text.current.textContent = clock(tick, true);
      }),
    [session],
  );
  return (
    <span className="ed-clock">
      <span ref={text} className="ed-now">
        0:00.0
      </span>{' '}
      <span>/ {clock(end, true)}</span>
    </span>
  );
}

/** Whether Cut has something to cut, kept up to date while the playhead moves. */
function useCanCut(): boolean {
  const { session, state } = useEditor();
  const [can, setCan] = useState(false);
  const doc = state.history.now;
  const { picked } = state;
  useEffect(
    () => session.onTick((tick) => setCan(cutTargets(doc, picked, tick).length > 0)),
    [session, doc, picked],
  );
  return can;
}

/** Right under the preview: edit on the left, play in the middle, what only she hears on the right. */
export function ControlRow({ onEffects }: { onEffects: () => void }) {
  const { session, state } = useEditor();
  const canCut = useCanCut();
  const doc = state.history.now;
  const end = docEnd(doc);
  const any = state.picked.length > 0;
  const heard = session.picked.filter(
    (each) => isHeard(each.line) && state.assets.get(each.asset)?.meta.sound === true,
  );
  return (
    <div className="ed-controls" role="group" aria-label="Controls">
      <div>
        <Control
          icon={Copy}
          label="Copy"
          keys="Ctrl+C"
          words
          disabled={!any}
          onClick={() => session.copy()}
        />
        <Control
          icon={ClipboardPaste}
          label="Paste"
          keys="Ctrl+V"
          words
          disabled={!state.copied.length}
          onClick={() => session.paste()}
        />
        <Control
          icon={CopyPlus}
          label="Duplicate"
          keys="Ctrl+D"
          words
          disabled={!any}
          onClick={() => session.again()}
        />
        <Control
          icon={Scissors}
          label="Cut"
          words
          disabled={!canCut}
          onClick={() => session.cut()}
        />
        <Control
          icon={Sparkles}
          label="Effects"
          words
          disabled={!session.picked.some((clip) => hasEffects(clip, state.assets))}
          onClick={onEffects}
        />
        <Pop
          label={LABEL}
          className="n-btn n-btn-ghost n-btn-sm ed-loud"
          disabled={!heard.length}
          title={heard.length ? LABEL : `${LABEL}: select something with sound first`}
          button={
            <>
              {heard[0]?.muted ? (
                <VolumeX aria-hidden className="i" size={18} />
              ) : (
                <Volume2 aria-hidden className="i" size={18} />
              )}
              <span>
                Clip volume
                <small>(changes your export)</small>
              </span>
            </>
          }
        >
          {heard.length > 0 && <ClipVolume clips={heard} />}
        </Pop>
      </div>
      <div>
        <Control
          icon={SkipBack}
          label="Skip to the beginning"
          keys="Home"
          disabled={!end}
          onClick={() => session.seek(0)}
        />
        <Control
          icon={Pause}
          label="Pause"
          keys="Space"
          disabled={!state.playing}
          onClick={() => session.pause()}
        />
        <Control
          icon={Play}
          label="Play"
          keys="Space"
          disabled={!end || state.playing}
          onClick={() => session.play()}
        />
        <Control
          icon={SkipForward}
          label="Skip to the end"
          keys="End"
          disabled={!end}
          onClick={() => session.seek(end)}
        />
        <Clock end={end} />
      </div>
      <div>
        <PreviewVolume />
      </div>
    </div>
  );
}
