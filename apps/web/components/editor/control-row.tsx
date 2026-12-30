import type { LucideIcon } from 'lucide-react';
import {
  ClipboardPaste,
  Copy,
  Headphones,
  Pause,
  Play,
  Scissors,
  SkipBack,
  SkipForward,
  Volume2,
} from 'lucide-react';
import { SAMPLE_AT, SAMPLE_SECONDS } from './sample';

export const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

function Soon({ icon: Icon, label, words }: { icon: LucideIcon; label: string; words?: boolean }) {
  return (
    <button
      type="button"
      className={`n-btn n-btn-ghost n-btn-sm ${words ? 'ed-worded' : 'n-btn-icon'}`}
      disabled
      aria-label={`${label}, coming soon`}
      title={`${label}: coming soon`}
    >
      <Icon aria-hidden className="i" size={18} />
      {words && <span>{label}</span>}
    </button>
  );
}

/** Right under the preview: edit on the left, play in the middle, what only she hears on the right. */
export function ControlRow() {
  return (
    <div className="ed-controls" role="group" aria-label="Controls">
      <div>
        <Soon icon={Copy} label="Copy" words />
        <Soon icon={ClipboardPaste} label="Paste" words />
        <Soon icon={Scissors} label="Cut" words />
        <button
          type="button"
          className="n-btn n-btn-ghost n-btn-sm ed-loud"
          disabled
          title="Clip volume (changes your export): coming soon"
          aria-label="Clip volume (changes your export), coming soon"
        >
          <Volume2 aria-hidden className="i" size={18} />
          <span>
            Clip volume
            <small>changes your export</small>
          </span>
        </button>
      </div>
      <div>
        <Soon icon={SkipBack} label="Skip to the beginning" />
        <Soon icon={Pause} label="Pause" />
        <Soon icon={Play} label="Play" />
        <Soon icon={SkipForward} label="Skip to the end" />
        <span className="ed-clock">
          {clock(SAMPLE_AT)} <span>/ {clock(SAMPLE_SECONDS)}</span>
        </span>
      </div>
      <div>
        <label className="ed-loud" title="Preview volume (only you hear this): coming soon">
          <Headphones aria-hidden className="i" size={18} />
          <span>
            Preview volume
            <small>only you hear this</small>
          </span>
          <input
            type="range"
            className="n-range"
            min={0}
            max={100}
            defaultValue={70}
            disabled
            aria-label="Preview volume (only you hear this), coming soon"
            style={{ '--v': '70%' } as React.CSSProperties}
          />
        </label>
      </div>
    </div>
  );
}
