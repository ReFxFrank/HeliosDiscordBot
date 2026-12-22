'use client';

import { useId, useState, type CSSProperties, type ReactNode } from 'react';
import { ChevronDown, Play, Plus, X } from 'lucide-react';
import {
  STREAM_ALERT_ALIGNS,
  STREAM_ALERT_ANIMATIONS,
  STREAM_ALERT_BACKDROPS,
  STREAM_ALERT_COLOR,
  STREAM_ALERT_DURATION_MODES,
  STREAM_ALERT_EFFECTS,
  STREAM_ALERT_EFFECT_COLORS_MAX,
  STREAM_ALERT_FONTS,
  STREAM_ALERT_FONT_LABELS,
  STREAM_ALERT_IDLE_ANIMATIONS,
  STREAM_ALERT_LAYOUTS,
  STREAM_ALERT_MESSAGE_MAX,
  STREAM_ALERT_OUTLINES,
  STREAM_ALERT_SECONDS,
  STREAM_ALERT_TITLE_MAX,
  STREAM_ALERT_WEIGHTS,
  type StreamAlertAlign,
  type StreamAlertAnimation,
  type StreamAlertBackdrop,
  type StreamAlertDesign,
  type StreamAlertDurationMode,
  type StreamAlertEffect,
  type StreamAlertFont,
  type StreamAlertIdleAnimation,
  type StreamAlertLayout,
  type StreamAlertOutline,
  type StreamAlertVarName,
  type StreamAlertWeight,
} from '@refx/shared';
import { Field, inputClass } from '../../ui/form';
import { Switch } from '../../ui/switch';
import { buttonClass } from '../../ui/button';
import { MediaUploadField } from '../../ui/media-upload-field';
import { BrandIcon } from '../../pond/brand-icon';
import { Chip } from '../ui';
import { stickerLook } from './sticker-look';
import { wearsStickers } from './stickers';
import { streamAlertFontFamily } from '../../../lib/stream-alert-fonts';
import { playStreamAlertSound, unlockStreamAlertAudio } from '../../../lib/stream-alert-audio';
import {
  DESIGN_PRESETS,
  SNAP_LABELS,
  SNAP_POINTS,
  VAR_HINTS,
  presetDesign,
  snapPointOf,
  snapPosition,
  type DesignPresetId,
} from './stream-alerts-form';

/**
 * The form side of the alert designer, and the small field pieces the raid
 * party editor reuses (colours, text style, position, animation).
 */

// ── Labels ──────────────────────────────────────────────────────────────────

export const LAYOUT_LABELS: Record<StreamAlertLayout, string> = {
  'stack-image-top': 'Picture above the text',
  'stack-image-bottom': 'Picture below the text',
  'side-image-left': 'Picture on the left',
  'side-image-right': 'Picture on the right',
  'text-over-image': 'Text over the picture',
  'image-only': 'Picture only',
  'text-only': 'Text only',
};

export const ANIMATION_LABELS: Record<StreamAlertAnimation, string> = {
  fade: 'Fade',
  'slide-up': 'Slide up',
  'slide-down': 'Slide down',
  'slide-left': 'Slide left',
  'slide-right': 'Slide right',
  zoom: 'Zoom',
  pop: 'Pop',
  bounce: 'Bounce',
  drop: 'Drop',
  spin: 'Spin',
  flip: 'Flip',
  none: 'None',
};

const IDLE_LABELS: Record<StreamAlertIdleAnimation, string> = {
  none: 'Stay still',
  float: 'Float',
  pulse: 'Pulse',
  wiggle: 'Wiggle',
  shake: 'Shake',
};

const EFFECT_LABELS: Record<StreamAlertEffect, string> = {
  none: 'None',
  confetti: 'Confetti',
  sparkles: 'Sparkles',
  glow: 'Glow',
  'shake-screen': 'Shake the screen',
};

const BACKDROP_LABELS: Record<StreamAlertBackdrop, string> = {
  none: 'None',
  card: 'Card',
  pill: 'Pill',
  glass: 'Glass',
};

const OUTLINE_LABELS: Record<StreamAlertOutline, string> = {
  none: 'None',
  thin: 'Thin',
  thick: 'Thick',
};

const ALIGN_LABELS: Record<StreamAlertAlign, string> = {
  left: 'Left',
  center: 'Centre',
  right: 'Right',
};

const WEIGHT_LABELS: Record<StreamAlertWeight, string> = {
  400: 'Regular',
  600: 'Semibold',
  800: 'Bold',
};

const DURATION_LABELS: Record<StreamAlertDurationMode, string> = {
  fixed: 'A set time',
  media: 'Until the video or sound ends',
};

// ── Small fields ────────────────────────────────────────────────────────────

/** How full a slider is, for its green part. */
const fill = (value: number, min: number, max: number) =>
  ({
    '--v': `${Number.isFinite(value) ? Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100)) : 0}%`,
  }) as CSSProperties;

/** A number to drag or to type: the slider and its box set the same value. */
export function DialField({
  label,
  hint,
  value,
  min,
  max,
  step = 1,
  unit,
  onChange,
}: {
  label: string;
  hint?: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit: string;
  onChange: (next: number) => void;
}) {
  const id = useId();
  return (
    <div className="n-field">
      <label htmlFor={id}>{label}</label>
      <div className="dial">
        <input
          type="range"
          className="n-range"
          aria-label={`${label}, slider`}
          min={min}
          max={max}
          step={step}
          value={Number.isFinite(value) ? value : min}
          style={fill(value, min, max)}
          onChange={(e) => onChange(Number(e.target.value))}
        />
        <span className="n-unit unit">
          <input
            id={id}
            type="number"
            className="n-input num"
            min={min}
            max={max}
            step={step}
            value={Number.isFinite(value) ? value : ''}
            onChange={(e) => onChange(e.target.value === '' ? Number.NaN : Number(e.target.value))}
          />
          <span>{unit}</span>
        </span>
      </div>
      {hint && <span className="n-hint">{hint}</span>}
    </div>
  );
}

/** One of a few short choices, all in sight. */
export function SegField<T extends string | number>({
  label,
  hint,
  value,
  options,
  labels,
  onChange,
}: {
  label: string;
  hint?: string;
  value: T;
  options: readonly T[];
  labels: Record<T, string>;
  onChange: (next: T) => void;
}) {
  return (
    <div className="n-field">
      <span className="n-label">{label}</span>
      <div className="n-seg" role="group" aria-label={label}>
        <span className="marker" data-marker="on" aria-hidden />
        {options.map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={value === option}
            onClick={() => onChange(option)}
          >
            {labels[option]}
          </button>
        ))}
      </div>
      {hint && <span className="n-hint">{hint}</span>}
    </div>
  );
}

/** One of several choices, as chips. */
export function PickField<T extends string>({
  label,
  value,
  options,
  labels,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly T[];
  labels: Record<T, string>;
  onChange: (next: T) => void;
}) {
  return (
    <div className="n-field">
      <span className="n-label">{label}</span>
      <div className="n-picks" role="group" aria-label={label}>
        {options.map((option) => (
          <button
            key={option}
            type="button"
            className="n-pick"
            aria-pressed={value === option}
            onClick={() => onChange(option)}
          >
            {labels[option]}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Finer settings, folded under the ones that matter most. */
export function MoreFields({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <details className="more">
      <summary>
        <b>{title}</b>
        {hint && <small className="cut">{hint}</small>}
        <ChevronDown className="i" size={18} aria-hidden />
      </summary>
      <div className="more-in">{children}</div>
    </details>
  );
}

/** A number box that allows decimals when `step` does. Empty shows as NaN (caught before saving). */
export function NumberBox({
  value,
  onChange,
  min,
  max,
  step = 1,
  label,
}: {
  value: number;
  onChange: (next: number) => void;
  min: number;
  max: number;
  step?: number;
  label?: string;
}) {
  return (
    <input
      type="number"
      className={inputClass}
      value={Number.isFinite(value) ? value : ''}
      min={min}
      max={max}
      step={step}
      aria-label={label}
      onChange={(e) => onChange(e.target.value === '' ? Number.NaN : Number(e.target.value))}
    />
  );
}

/** A select over a list of options with labels. */
export function SelectBox<T extends string>({
  value,
  options,
  labels,
  onChange,
  label,
}: {
  value: T;
  options: readonly T[];
  labels: Record<T, string>;
  onChange: (next: T) => void;
  label?: string;
}) {
  return (
    <select
      className={inputClass}
      value={value}
      aria-label={label}
      onChange={(e) => onChange(e.target.value as T)}
    >
      {options.map((option) => (
        <option key={option} value={option}>
          {labels[option]}
        </option>
      ))}
    </select>
  );
}

/** A switch with its label, in a sunken row. */
export function SwitchRow({
  title,
  hint,
  checked,
  onChange,
}: {
  title: string;
  hint?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="line">
      <span>
        <b>{title}</b>
        {hint && <span className="n-hint">{hint}</span>}
      </span>
      <Switch checked={checked} onChange={onChange} label={title} />
    </div>
  );
}

/** A colour: the picker and the hex code side by side. */
export function ColorField({
  label,
  value,
  onChange,
  fallback = '#FFFFFF',
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
  fallback?: string;
}) {
  const ok = STREAM_ALERT_COLOR.test(value.trim());
  return (
    <div className="n-field">
      <span className="n-label">{label}</span>
      <div className="col">
        <input
          type="color"
          aria-label={label}
          value={(ok ? value.trim() : fallback).toLowerCase()}
          onChange={(e) => onChange(e.target.value.toUpperCase())}
        />
        <input
          className="n-input uppercase"
          aria-label={`${label} code`}
          aria-invalid={!ok || undefined}
          value={value}
          maxLength={7}
          placeholder={fallback}
          onChange={(e) => {
            const next = e.target.value.trim();
            onChange(next && !next.startsWith('#') ? `#${next}` : next);
          }}
        />
      </div>
      {!ok && (
        <span className="text-xs text-[var(--color-warning)]">
          Use # and six digits, like #9147FF.
        </span>
      )}
    </div>
  );
}

/** A text box for alert words, with clickable $(variable) chips under it. */
export function TemplateField({
  label,
  hint,
  value,
  max,
  vars,
  multiline = false,
  placeholder,
  onChange,
}: {
  label: string;
  hint?: string;
  value: string;
  max: number;
  vars: readonly StreamAlertVarName[];
  multiline?: boolean;
  placeholder?: string;
  onChange: (next: string) => void;
}) {
  const insert = (name: StreamAlertVarName) => {
    const token = `$(${name})`;
    const next = `${value}${value && !value.endsWith(' ') ? ' ' : ''}${token}`;
    if (next.length <= max) onChange(next);
  };
  return (
    <div className="flex flex-col gap-1.5">
      <Field label={label} hint={hint}>
        {multiline ? (
          <textarea
            className={`${inputClass} resize-y`}
            rows={2}
            value={value}
            maxLength={max}
            placeholder={placeholder}
            onChange={(e) => onChange(e.target.value)}
          />
        ) : (
          <input
            className={inputClass}
            value={value}
            maxLength={max}
            placeholder={placeholder}
            onChange={(e) => onChange(e.target.value)}
          />
        )}
      </Field>
      <div className="flex flex-wrap items-center gap-1.5">
        {vars.map((name) => (
          <span key={name} title={VAR_HINTS[name]}>
            <Chip onClick={() => insert(name)}>{`$(${name})`}</Chip>
          </span>
        ))}
        <span className="ml-auto text-xs text-[var(--color-fg-subtle)]">
          {value.length}/{max}
        </span>
      </div>
    </div>
  );
}

// ── Shared groups (alerts and the party's text) ─────────────────────────────

/** The style fields an alert's text and the party's text share. */
export interface TextStyle {
  font: StreamAlertFont;
  size: number;
  color: string;
  highlight: string;
  weight: StreamAlertWeight;
  outline: StreamAlertOutline;
  outlineColor: string;
  shadow: boolean;
  align: StreamAlertAlign;
  uppercase: boolean;
}

export function TextStyleFields<T extends TextStyle>({
  value,
  note,
  onChange,
}: {
  value: T;
  /** Something to know about the colours, under them. */
  note?: ReactNode;
  onChange: (change: Partial<TextStyle>) => void;
}) {
  return (
    <div className="part">
      <div className="two">
        <Field label="Font">
          <SelectBox
            value={value.font}
            options={STREAM_ALERT_FONTS}
            labels={STREAM_ALERT_FONT_LABELS}
            onChange={(font) => onChange({ font })}
          />
        </Field>
        <DialField
          label="Text size"
          hint="Pixels on a 1080p stream."
          value={value.size}
          min={12}
          max={160}
          unit="px"
          onChange={(size) => onChange({ size })}
        />
        <SegField
          label="Weight"
          value={value.weight}
          options={STREAM_ALERT_WEIGHTS}
          labels={WEIGHT_LABELS}
          onChange={(weight) => onChange({ weight })}
        />
        <SegField
          label="Line up"
          value={value.align}
          options={STREAM_ALERT_ALIGNS}
          labels={ALIGN_LABELS}
          onChange={(align) => onChange({ align })}
        />
      </div>
      <div className="three">
        <ColorField
          label="Text colour"
          value={value.color}
          onChange={(color) => onChange({ color })}
        />
        <ColorField
          label="Highlight colour"
          value={value.highlight}
          fallback="#A6F28B"
          onChange={(highlight) => onChange({ highlight })}
        />
        <ColorField
          label="Outline colour"
          value={value.outlineColor}
          fallback="#000000"
          onChange={(outlineColor) => onChange({ outlineColor })}
        />
        <p className="n-hint wide">
          Names, numbers and other $(variables) show in the highlight colour.
        </p>
      </div>
      {note}
      <div className="two">
        <SegField
          label="Outline"
          value={value.outline}
          options={STREAM_ALERT_OUTLINES}
          labels={OUTLINE_LABELS}
          onChange={(outline) => onChange({ outline })}
        />
        <div className="rows">
          <SwitchRow
            title="Shadow"
            checked={value.shadow}
            onChange={(shadow) => onChange({ shadow })}
          />
          <SwitchRow
            title="ALL CAPS"
            checked={value.uppercase}
            onChange={(uppercase) => onChange({ uppercase })}
          />
        </div>
      </div>
    </div>
  );
}

export interface CanvasPosition {
  x: number;
  y: number;
  width: number;
  rotate: number;
}

/** The 9-point snap buttons, as a 3 × 3 grid. */
export function SnapGrid({
  position,
  onSnap,
}: {
  position: CanvasPosition;
  onSnap: (at: { x: number; y: number }) => void;
}) {
  const current = snapPointOf(position);
  return (
    <div className="n-sunk snap" role="group" aria-label="Snap to a spot">
      {SNAP_POINTS.map((point) => (
        <button
          key={point}
          type="button"
          title={SNAP_LABELS[point]}
          aria-label={SNAP_LABELS[point]}
          aria-pressed={current === point}
          onClick={() => onSnap(snapPosition(point, position.width))}
        >
          <BrandIcon n="lily" size={22} />
        </button>
      ))}
    </div>
  );
}

/** Snap buttons plus the exact numbers; dragging in the preview sets the same values. */
export function PositionFields({
  value,
  minWidth = 5,
  onChange,
}: {
  value: CanvasPosition;
  minWidth?: number;
  onChange: (change: Partial<CanvasPosition>) => void;
}) {
  return (
    <div className="spot">
      <SnapGrid position={value} onSnap={onChange} />
      <div className="spot-n">
        <Field label="Across (%)">
          <NumberBox
            value={value.x}
            min={0}
            max={100}
            step={0.1}
            onChange={(x) => onChange({ x })}
          />
        </Field>
        <Field label="Down (%)">
          <NumberBox
            value={value.y}
            min={0}
            max={100}
            step={0.1}
            onChange={(y) => onChange({ y })}
          />
        </Field>
        <Field label="Width (%)">
          <NumberBox
            value={value.width}
            min={minWidth}
            max={100}
            step={0.1}
            onChange={(width) => onChange({ width })}
          />
        </Field>
        <Field label="Tilt (°)">
          <NumberBox
            value={value.rotate}
            min={-30}
            max={30}
            onChange={(rotate) => onChange({ rotate })}
          />
        </Field>
      </div>
    </div>
  );
}

export interface AnimationValue {
  in: StreamAlertAnimation;
  out: StreamAlertAnimation;
  inMs: number;
  outMs: number;
  idle: StreamAlertIdleAnimation;
}

export function AnimationFields({
  value,
  onChange,
}: {
  value: AnimationValue;
  onChange: (change: Partial<AnimationValue>) => void;
}) {
  return (
    <div className="part">
      <div className="two">
        <div className="duo">
          <Field label="Comes in with">
            <SelectBox
              value={value.in}
              options={STREAM_ALERT_ANIMATIONS}
              labels={ANIMATION_LABELS}
              onChange={(next) => onChange({ in: next })}
            />
          </Field>
          <Field label="Over (ms)">
            <NumberBox
              value={value.inMs}
              min={100}
              max={3000}
              step={50}
              label="Entrance time in milliseconds"
              onChange={(inMs) => onChange({ inMs })}
            />
          </Field>
        </div>
        <div className="duo">
          <Field label="Goes out with">
            <SelectBox
              value={value.out}
              options={STREAM_ALERT_ANIMATIONS}
              labels={ANIMATION_LABELS}
              onChange={(out) => onChange({ out })}
            />
          </Field>
          <Field label="Over (ms)">
            <NumberBox
              value={value.outMs}
              min={100}
              max={3000}
              step={50}
              label="Exit time in milliseconds"
              onChange={(outMs) => onChange({ outMs })}
            />
          </Field>
        </div>
      </div>
      <PickField
        label="While it’s up"
        value={value.idle}
        options={STREAM_ALERT_IDLE_ANIMATIONS}
        labels={IDLE_LABELS}
        onChange={(idle) => onChange({ idle })}
      />
    </div>
  );
}

// ── The alert design ────────────────────────────────────────────────────────

/** Play a sound as the alert will (the chime when none is uploaded). */
export function SoundPlayButton({
  sound,
  masterVolume,
}: {
  sound: StreamAlertDesign['sound'];
  masterVolume: number;
}) {
  return (
    <button
      type="button"
      className={buttonClass('secondary', 'sm')}
      aria-label="Play the sound"
      onClick={() => {
        unlockStreamAlertAudio();
        playStreamAlertSound(
          { url: sound.url, volume: Number.isFinite(sound.volume) ? sound.volume : 70, delayMs: 0 },
          { masterVolume },
        );
      }}
    >
      <Play className="h-3.5 w-3.5" aria-hidden /> Play
    </button>
  );
}

/** Extra effect colours, up to STREAM_ALERT_EFFECT_COLORS_MAX (none = the effect's own). */
function EffectColors({
  value,
  onChange,
}: {
  value: string[];
  onChange: (next: string[]) => void;
}) {
  return (
    <div className="cols">
      {value.map((color, index) => (
        <span key={index} className="col">
          <input
            type="color"
            aria-label={`Effect colour ${index + 1}`}
            value={STREAM_ALERT_COLOR.test(color) ? color.toLowerCase() : '#ffffff'}
            onChange={(e) =>
              onChange(
                value.map((entry, i) => (i === index ? e.target.value.toUpperCase() : entry)),
              )
            }
          />
          <button
            type="button"
            aria-label={`Remove effect colour ${index + 1}`}
            onClick={() => onChange(value.filter((_, i) => i !== index))}
          >
            <X className="h-3.5 w-3.5" aria-hidden />
          </button>
        </span>
      ))}
      {value.length < STREAM_ALERT_EFFECT_COLORS_MAX && (
        <button
          type="button"
          className={buttonClass('ghost', 'sm')}
          onClick={() => onChange([...value, '#A6F28B'])}
        >
          <Plus className="h-3.5 w-3.5" aria-hidden /> Colour
        </button>
      )}
      {value.length === 0 && (
        <span className="n-hint">None picked: the effect uses its own colours.</span>
      )}
    </div>
  );
}

/** The parts of the designer that change the alert's look, each on its own tab. */
export type DesignPart = 'look' | 'words' | 'motion' | 'sound';

/** Says whether the first look (the cream stickers) is on, with the way back when it isn't. */
export function StickerNote({
  children,
  onBack,
}: {
  children: ReactNode;
  /** Left out while the stickers are on, or can't be. */
  onBack?: () => void;
}) {
  return (
    <div className="n-sunk sticker-note">
      <p>{children}</p>
      {onBack && (
        <button type="button" className={buttonClass('secondary', 'sm')} onClick={onBack}>
          Back to the sticker look
        </button>
      )}
    </div>
  );
}

/** A small drawing of each layout: a pond pad for the picture, lines for the words. */
const LAYOUT_ART: Record<StreamAlertLayout, { pad?: [number, number, number]; lines?: string }> = {
  'stack-image-top': { pad: [17, 9, 6.5], lines: 'M8 21H26M12 26H22' },
  'stack-image-bottom': { pad: [17, 19, 6.5], lines: 'M8 3H26M12 8H22' },
  'side-image-left': { pad: [9, 14, 6.5], lines: 'M20 11H31M20 17H28' },
  'side-image-right': { pad: [25, 14, 6.5], lines: 'M3 11H14M6 17H14' },
  'text-over-image': { pad: [17, 14, 12], lines: 'M9 11.5H25M12 17H22' },
  'image-only': { pad: [17, 14, 9] },
  'text-only': { lines: 'M6 10H28M10 17H24' },
};

function LayoutPicks({
  value,
  onChange,
}: {
  value: StreamAlertLayout;
  onChange: (next: StreamAlertLayout) => void;
}) {
  return (
    <div className="n-field">
      <span className="n-label">Picture and text</span>
      <div className="lays" role="group" aria-label="Picture and text">
        {STREAM_ALERT_LAYOUTS.map((layout) => {
          const { pad, lines } = LAYOUT_ART[layout];
          return (
            <button
              key={layout}
              type="button"
              className="lay"
              aria-pressed={value === layout}
              aria-label={LAYOUT_LABELS[layout]}
              title={LAYOUT_LABELS[layout]}
              onClick={() => onChange(layout)}
            >
              <svg viewBox="0 0 34 28" fill="none" aria-hidden>
                {pad && <circle cx={pad[0]} cy={pad[1]} r={pad[2]} fill="currentColor" />}
                {lines && (
                  <path
                    d={lines}
                    stroke={layout === 'text-over-image' ? '#101113' : 'currentColor'}
                    strokeWidth="3"
                    strokeLinecap="round"
                  />
                )}
              </svg>
            </button>
          );
        })}
      </div>
      <span className="n-hint">{LAYOUT_LABELS[value]}</span>
    </div>
  );
}

/** What each starting look comes to, worked out once. */
const PRESET_LOOKS = DESIGN_PRESETS.map((entry) => {
  const design = presetDesign(entry.id);
  const { backdrop, text, position } = design;
  // A card in its first colours is drawn as one of the pond's stickers on stream.
  const style: CSSProperties = wearsStickers(design)
    ? {
        color: '#2b1a15',
        background: '#fffaf0',
        border: '2px solid #4a2c24',
        borderRadius: 10,
        boxShadow: '0 3px 0 #4a2c24',
      }
    : {
        color: text.color,
        fontSize: backdrop.style === 'none' ? 19 : text.font === 'press-start-2p' ? 9 : undefined,
        fontFamily: streamAlertFontFamily(text.font),
        textTransform: text.uppercase ? 'uppercase' : undefined,
        ...(backdrop.style === 'none'
          ? { textShadow: '0 2px 0 #000, 0 0 3px #000' }
          : {
              background: `color-mix(in srgb, ${backdrop.color} ${backdrop.opacity}%, transparent)`,
              borderRadius: backdrop.radius / 3,
              border: backdrop.style === 'glass' ? '1px solid rgb(255 255 255 / 0.45)' : undefined,
            }),
        ...(position.y > 70 ? { margin: 'auto auto 6px 6px' } : {}),
      };
  return { id: entry.id, label: entry.label, description: entry.description, style };
});

/**
 * One tab of an alert's design: its look (picture, layout, place, background),
 * its words and their style, how it moves, or its sound. `onShow` is called
 * when a choice is best seen by playing the alert.
 */
export function DesignFields({
  guildId,
  design,
  part,
  vars,
  masterVolume,
  samples,
  onChange,
  onShow,
}: {
  guildId: string;
  design: StreamAlertDesign;
  part: DesignPart;
  vars: readonly StreamAlertVarName[];
  masterVolume: number;
  /** The sample values the preview fills in, under the words. */
  samples?: ReactNode;
  /** Changes the design as it is by then: an upload can finish after later edits. */
  onChange: (edit: (now: StreamAlertDesign) => StreamAlertDesign) => void;
  onShow?: () => void;
}) {
  const [preset, setPreset] = useState<DesignPresetId | ''>('');
  const set = <K extends Exclude<keyof StreamAlertDesign, 'layout'>>(
    key: K,
    change: Partial<StreamAlertDesign[K]>,
  ) => onChange((now) => ({ ...now, [key]: { ...(now[key] as object), ...change } }));
  const hasVideo = design.media.url?.endsWith('.webm') ?? false;
  const stickers = wearsStickers(design);
  const stickerNote = (
    <StickerNote
      onBack={stickers || design.media.url ? undefined : () => onChange((now) => stickerLook(now))}
    >
      {stickers
        ? 'With its first colours this alert is drawn as a cream sticker card, not in the colours here. Change a colour, the outline, the shadow or the background and it is drawn as you set it.'
        : design.media.url
          ? 'An alert with a picture or video is drawn in the colours here, not as the cream sticker card.'
          : 'This alert is drawn in the colours here, not as the cream sticker card. Going back changes only its colours, outline, shadow and background.'}
    </StickerNote>
  );

  if (part === 'look')
    return (
      <div className="part">
        <div className="n-field">
          <span className="n-label">Start from</span>
          <div className="looks" role="group" aria-label="Start from">
            {PRESET_LOOKS.map((look) => (
              <button
                key={look.id}
                type="button"
                className="look"
                title={look.description}
                aria-pressed={preset === look.id}
                onClick={() => {
                  setPreset(look.id);
                  onChange((now) => presetDesign(look.id, now));
                  onShow?.();
                }}
              >
                <i aria-hidden>
                  <span style={look.style}>Ribbit!</span>
                </i>
                {look.label}
              </button>
            ))}
          </div>
          <span className="n-hint">Changes the look only. Your picture, sound and words stay.</span>
        </div>

        <div className="two">
          <div className="n-field">
            <span className="n-label">Picture or video</span>
            <div className="n-sunk file">
              <MediaUploadField
                guildId={guildId}
                kind="visual"
                value={design.media.url}
                onChange={(url) => set('media', { url })}
                emptyText="No picture yet."
              />
            </div>
            <span className="n-hint">Transparent WebMs work in OBS.</span>
          </div>
          <div className="part">
            <DialField
              label="Picture size"
              hint="Of the alert’s width."
              value={design.media.scale}
              min={10}
              max={200}
              unit="%"
              onChange={(scale) => set('media', { scale })}
            />
            {hasVideo && (
              <div className="rows">
                <SwitchRow
                  title="Play the video’s sound"
                  checked={design.media.videoSound}
                  onChange={(videoSound) => set('media', { videoSound })}
                />
                <SwitchRow
                  title="Loop the video"
                  checked={design.media.loop}
                  onChange={(loop) => set('media', { loop })}
                />
              </div>
            )}
          </div>
        </div>

        <LayoutPicks
          value={design.layout}
          onChange={(layout) => onChange((now) => ({ ...now, layout }))}
        />

        <div className="n-field">
          <span className="n-label">Where it sits</span>
          <PositionFields value={design.position} onChange={(change) => set('position', change)} />
          <span className="n-hint">Or drag the alert in the preview.</span>
        </div>

        <div className="part">
          <SegField
            label="Background"
            value={design.backdrop.style}
            options={STREAM_ALERT_BACKDROPS}
            labels={BACKDROP_LABELS}
            onChange={(style) => set('backdrop', { style })}
          />
          {design.backdrop.style !== 'none' && (
            <div className="three" data-in="fade">
              <ColorField
                label="Background colour"
                value={design.backdrop.color}
                fallback="#9147FF"
                onChange={(color) => set('backdrop', { color })}
              />
              <DialField
                label="Opacity"
                value={design.backdrop.opacity}
                min={0}
                max={100}
                unit="%"
                onChange={(opacity) => set('backdrop', { opacity })}
              />
              <DialField
                label="Rounding"
                value={design.backdrop.radius}
                min={0}
                max={48}
                unit="px"
                onChange={(radius) => set('backdrop', { radius })}
              />
            </div>
          )}
          {stickerNote}
        </div>
      </div>
    );

  if (part === 'words')
    return (
      <div className="part">
        <TemplateField
          label="Title"
          value={design.text.title}
          max={STREAM_ALERT_TITLE_MAX}
          vars={vars}
          onChange={(title) => set('text', { title })}
        />
        <TemplateField
          label="Message"
          hint="Optional. Shown under the title."
          value={design.text.message}
          max={STREAM_ALERT_MESSAGE_MAX}
          vars={vars}
          multiline
          onChange={(message) => set('text', { message })}
        />
        <p className="n-hint">
          Click a chip to add it. It fills in with the real thing when the alert plays.
        </p>
        <TextStyleFields
          value={design.text}
          note={stickerNote}
          onChange={(change) => set('text', change)}
        />
        {samples}
      </div>
    );

  if (part === 'motion')
    return (
      <div className="part">
        <AnimationFields
          value={design.animation}
          onChange={(change) => {
            set('animation', change);
            if (change.in || change.out || change.idle) onShow?.();
          }}
        />
        <div className="two">
          <SegField
            label="Stays up for"
            value={design.duration.mode}
            options={STREAM_ALERT_DURATION_MODES}
            labels={DURATION_LABELS}
            onChange={(mode) => set('duration', { mode })}
          />
          <DialField
            label="Seconds"
            hint={
              design.duration.mode === 'media'
                ? `Used when there’s no video or uploaded sound. Never more than ${STREAM_ALERT_SECONDS.max} seconds.`
                : undefined
            }
            value={design.duration.seconds}
            min={STREAM_ALERT_SECONDS.min}
            max={STREAM_ALERT_SECONDS.max}
            unit="s"
            onChange={(seconds) => set('duration', { seconds })}
          />
        </div>
        <PickField
          label="Effect"
          value={design.extras.effect}
          options={STREAM_ALERT_EFFECTS}
          labels={EFFECT_LABELS}
          onChange={(effect) => {
            set('extras', { effect });
            onShow?.();
          }}
        />
        {design.extras.effect !== 'none' && design.extras.effect !== 'shake-screen' && (
          <EffectColors
            value={design.extras.effectColors}
            onChange={(effectColors) => set('extras', { effectColors })}
          />
        )}
      </div>
    );

  return (
    <div className="part">
      <div className="n-field">
        <span className="n-label">Sound</span>
        <div className="n-sunk file">
          <MediaUploadField
            guildId={guildId}
            kind="sound"
            value={design.sound.url}
            onChange={(url) => set('sound', { url })}
            emptyText="The built-in chime."
          />
          <SoundPlayButton sound={design.sound} masterVolume={masterVolume} />
        </div>
        <span className="n-hint">
          With no upload, the built-in chime plays. Set the volume to 0 for silence.
        </span>
      </div>
      <div className="two">
        <DialField
          label="Volume"
          value={design.sound.volume}
          min={0}
          max={100}
          unit="%"
          onChange={(volume) => set('sound', { volume })}
        />
        <DialField
          label="Delay"
          hint="Wait this long after the alert appears."
          value={design.sound.delayMs}
          min={0}
          max={5000}
          step={100}
          unit="ms"
          onChange={(delayMs) => set('sound', { delayMs })}
        />
      </div>
    </div>
  );
}
