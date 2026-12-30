import type { CSSProperties } from 'react';
import {
  AudioLines,
  Bell,
  Captions,
  Clapperboard,
  Drum,
  Plus,
  Sticker,
  Volume2,
  VolumeX,
  WandSparkles,
  ZoomIn,
  type LucideIcon,
} from 'lucide-react';
import { SAMPLE_AT, SAMPLE_LINES, SAMPLE_SECONDS, type LineKind } from './sample';
import { clock } from './control-row';

const ICONS: Record<LineKind, LucideIcon> = {
  captions: Captions,
  effects: WandSparkles,
  elements: Sticker,
  alerts: Bell,
  video: Clapperboard,
  'video-sound': Volume2,
  audios: AudioLines,
  sounds: Drum,
};

const at = (seconds: number) => `${(seconds / SAMPLE_SECONDS) * 100}%`;
const TICKS = Array.from({ length: Math.floor(SAMPLE_SECONDS / 5) + 1 }, (_, i) => i * 5);

/** One line for each kind of thing, under a ruler. The lines with sound have a volume of their own. */
export function Timeline() {
  return (
    <section className="ed-time" aria-label="Timeline">
      <div className="ed-time-top">
        <button
          type="button"
          className="n-btn n-btn-sm"
          disabled
          title="Import: coming soon"
          aria-label="Import, coming soon"
        >
          <Plus aria-hidden className="i" size={16} />
          Import
        </button>
        <label className="ed-zoom" title="Timeline zoom: coming soon">
          <ZoomIn aria-hidden className="i" size={16} />
          <input
            type="range"
            className="n-range"
            defaultValue={0}
            disabled
            aria-label="Timeline zoom, coming soon"
            style={{ '--v': '0%' } as CSSProperties}
          />
        </label>
      </div>
      <div className="ed-ruler" aria-hidden>
        {TICKS.map((tick) => (
          <span key={tick} style={{ left: at(tick) }}>
            {clock(tick)}
          </span>
        ))}
      </div>

      {SAMPLE_LINES.map((line) => {
        const Icon = ICONS[line.kind];
        return (
          <div className="ed-line" key={line.kind} data-kind={line.kind}>
            <div className="ed-line-name">
              <Icon aria-hidden className="i" size={15} />
              <span className="cut">{line.label}</span>
              {line.heard && (
                <>
                  <input
                    type="range"
                    className="n-range"
                    defaultValue={50}
                    disabled
                    title={`${line.label} volume (changes your export): coming soon`}
                    aria-label={`${line.label} volume (changes your export), coming soon`}
                    style={{ '--v': '50%' } as CSSProperties}
                  />
                  <button
                    type="button"
                    className="n-btn n-btn-icon ed-mute"
                    disabled
                    title={`Mute ${line.label.toLowerCase()}: coming soon`}
                    aria-label={`Mute ${line.label.toLowerCase()}, coming soon`}
                  >
                    <VolumeX aria-hidden className="i" size={14} />
                  </button>
                </>
              )}
            </div>
            <ul className="ed-lane" aria-label={line.label}>
              {line.items.map((item) => (
                <li
                  key={item.name}
                  className="ed-item"
                  style={{ left: at(item.from), width: at(item.to - item.from) }}
                  title={item.name}
                >
                  <span className="cut">{item.name}</span>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      <div className="ed-head" aria-hidden>
        <i style={{ left: at(SAMPLE_AT) }} />
      </div>
    </section>
  );
}
