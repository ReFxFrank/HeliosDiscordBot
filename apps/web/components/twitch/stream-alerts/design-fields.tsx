'use client';

import { useState, type ReactNode } from 'react';
import { Play, Plus, X } from 'lucide-react';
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
import { Chip } from '../ui';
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

/** A titled group of fields inside the designer. */
export function FormSection({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-3 border-t border-[var(--color-line)] pt-4 first:border-t-0 first:pt-0">
      <div>
        <h4 className="text-sm font-semibold text-[var(--color-fg)]">{title}</h4>
        {hint && <p className="text-xs text-[var(--color-fg-muted)]">{hint}</p>}
      </div>
      {children}
    </section>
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
    <div className="flex items-center justify-between gap-3 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface-sunken)] px-3 py-2">
      <div className="min-w-0">
        <p className="text-sm text-[var(--color-fg)]">{title}</p>
        {hint && <p className="text-xs text-[var(--color-fg-muted)]">{hint}</p>}
      </div>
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
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-medium text-[var(--color-fg)]">{label}</span>
      <div className="flex gap-2">
        <input
          type="color"
          aria-label={label}
          className="h-10 w-12 shrink-0 cursor-pointer rounded-lg border border-[var(--color-line)] bg-transparent p-1"
          value={(ok ? value.trim() : fallback).toLowerCase()}
          onChange={(e) => onChange(e.target.value.toUpperCase())}
        />
        <input
          className={`${inputClass} min-w-0 font-mono uppercase`}
          aria-label={`${label} code`}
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
  onChange,
}: {
  value: T;
  onChange: (change: Partial<TextStyle>) => void;
}) {
  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Font">
          <SelectBox
            value={value.font}
            options={STREAM_ALERT_FONTS}
            labels={STREAM_ALERT_FONT_LABELS}
            onChange={(font) => onChange({ font })}
          />
        </Field>
        <Field label="Size" hint="Pixels on a 1080p stream.">
          <NumberBox
            value={value.size}
            min={12}
            max={160}
            onChange={(size) => onChange({ size })}
          />
        </Field>
        <Field label="Weight">
          <select
            className={inputClass}
            value={value.weight}
            onChange={(e) => onChange({ weight: Number(e.target.value) as StreamAlertWeight })}
          >
            {STREAM_ALERT_WEIGHTS.map((weight) => (
              <option key={weight} value={weight}>
                {WEIGHT_LABELS[weight]}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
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
      </div>
      <p className="-mt-1 text-xs text-[var(--color-fg-muted)]">
        Names, numbers and other $(variables) show in the highlight colour.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Outline">
          <SelectBox
            value={value.outline}
            options={STREAM_ALERT_OUTLINES}
            labels={OUTLINE_LABELS}
            onChange={(outline) => onChange({ outline })}
          />
        </Field>
        <Field label="Line up">
          <SelectBox
            value={value.align}
            options={STREAM_ALERT_ALIGNS}
            labels={ALIGN_LABELS}
            onChange={(align) => onChange({ align })}
          />
        </Field>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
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
    <div className="grid w-fit grid-cols-3 gap-1" role="group" aria-label="Snap to a spot">
      {SNAP_POINTS.map((point) => (
        <button
          key={point}
          type="button"
          title={SNAP_LABELS[point]}
          aria-label={SNAP_LABELS[point]}
          aria-pressed={current === point}
          onClick={() => onSnap(snapPosition(point, position.width))}
          className={`grid h-8 w-11 place-items-center rounded-md border ${
            current === point
              ? 'border-[var(--color-accent-line)] bg-[var(--color-accent-soft)]'
              : 'border-[var(--color-line)] bg-[var(--color-surface-sunken)] hover:border-[var(--color-line-strong)]'
          }`}
        >
          <span
            className={`h-2 w-2 rounded-full ${current === point ? 'bg-[var(--color-accent)]' : 'bg-[var(--color-fg-subtle)]'}`}
          />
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
    <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
      <SnapGrid position={value} onSnap={onChange} />
      <div className="grid flex-1 grid-cols-2 gap-3 lg:grid-cols-4">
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
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <Field label="Comes in with">
        <SelectBox
          value={value.in}
          options={STREAM_ALERT_ANIMATIONS}
          labels={ANIMATION_LABELS}
          onChange={(next) => onChange({ in: next })}
        />
      </Field>
      <Field label="Entrance time (ms)">
        <NumberBox
          value={value.inMs}
          min={100}
          max={3000}
          step={50}
          onChange={(inMs) => onChange({ inMs })}
        />
      </Field>
      <Field label="While it’s up">
        <SelectBox
          value={value.idle}
          options={STREAM_ALERT_IDLE_ANIMATIONS}
          labels={IDLE_LABELS}
          onChange={(idle) => onChange({ idle })}
        />
      </Field>
      <Field label="Goes out with">
        <SelectBox
          value={value.out}
          options={STREAM_ALERT_ANIMATIONS}
          labels={ANIMATION_LABELS}
          onChange={(out) => onChange({ out })}
        />
      </Field>
      <Field label="Exit time (ms)">
        <NumberBox
          value={value.outMs}
          min={100}
          max={3000}
          step={50}
          onChange={(outMs) => onChange({ outMs })}
        />
      </Field>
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
    <div className="flex flex-wrap items-center gap-2">
      {value.map((color, index) => (
        <span
          key={index}
          className="flex items-center gap-1 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface-sunken)] p-1"
        >
          <input
            type="color"
            aria-label={`Effect colour ${index + 1}`}
            className="h-7 w-8 cursor-pointer rounded border-0 bg-transparent p-0"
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
            className="rounded p-0.5 text-[var(--color-fg-subtle)] hover:text-[var(--color-danger)]"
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
        <span className="text-xs text-[var(--color-fg-muted)]">
          None picked: the effect uses its own colours.
        </span>
      )}
    </div>
  );
}

/**
 * Every part of an alert's look, in the order the designer shows them:
 * Start from, Picture, Sound, Words, Style, Layout, Position, Animation,
 * Duration and Extras.
 */
export function DesignFields({
  guildId,
  design,
  vars,
  masterVolume,
  onChange,
}: {
  guildId: string;
  design: StreamAlertDesign;
  vars: readonly StreamAlertVarName[];
  masterVolume: number;
  onChange: (next: StreamAlertDesign) => void;
}) {
  const [preset, setPreset] = useState<DesignPresetId | ''>('');
  const set = <K extends Exclude<keyof StreamAlertDesign, 'layout'>>(
    key: K,
    change: Partial<StreamAlertDesign[K]>,
  ) => onChange({ ...design, [key]: { ...(design[key] as object), ...change } });
  const hasVideo = design.media.url?.endsWith('.webm') ?? false;

  return (
    <div className="flex flex-col gap-5">
      <FormSection
        title="Start from"
        hint="Changes the look only. Your picture, sound and words stay."
      >
        <div className="flex flex-wrap gap-2">
          {DESIGN_PRESETS.map((entry) => (
            <button
              key={entry.id}
              type="button"
              title={entry.description}
              onClick={() => {
                setPreset(entry.id);
                onChange(presetDesign(entry.id, design));
              }}
              className={buttonClass(preset === entry.id ? 'primary' : 'secondary', 'sm')}
            >
              {entry.label}
            </button>
          ))}
        </div>
      </FormSection>

      <FormSection
        title="Picture or video"
        hint="A PNG, JPEG, GIF or WebP, or a WebM video. Transparent WebMs work in OBS."
      >
        <MediaUploadField
          guildId={guildId}
          kind="visual"
          value={design.media.url}
          onChange={(url) => set('media', { url })}
          emptyText="No picture: the alert shows text only."
        />
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Picture size (%)" hint="Of the alert’s width.">
            <NumberBox
              value={design.media.scale}
              min={10}
              max={200}
              onChange={(scale) => set('media', { scale })}
            />
          </Field>
          {hasVideo && (
            <>
              <div className="flex flex-col justify-end">
                <SwitchRow
                  title="Play the video’s sound"
                  checked={design.media.videoSound}
                  onChange={(videoSound) => set('media', { videoSound })}
                />
              </div>
              <div className="flex flex-col justify-end">
                <SwitchRow
                  title="Loop the video"
                  checked={design.media.loop}
                  onChange={(loop) => set('media', { loop })}
                />
              </div>
            </>
          )}
        </div>
      </FormSection>

      <FormSection
        title="Sound"
        hint="With no upload, the built-in chime plays. Set the volume to 0 for silence."
      >
        <div className="flex flex-wrap items-start gap-2">
          <div className="min-w-0 flex-1">
            <MediaUploadField
              guildId={guildId}
              kind="sound"
              value={design.sound.url}
              onChange={(url) => set('sound', { url })}
              emptyText="The built-in chime."
            />
          </div>
          <SoundPlayButton sound={design.sound} masterVolume={masterVolume} />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Volume (%)">
            <NumberBox
              value={design.sound.volume}
              min={0}
              max={100}
              onChange={(volume) => set('sound', { volume })}
            />
          </Field>
          <Field label="Delay (ms)" hint="Wait this long after the alert appears.">
            <NumberBox
              value={design.sound.delayMs}
              min={0}
              max={5000}
              step={100}
              onChange={(delayMs) => set('sound', { delayMs })}
            />
          </Field>
        </div>
      </FormSection>

      <FormSection
        title="Words"
        hint="Click a chip to add it. Variables fill in when the alert plays."
      >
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
      </FormSection>

      <FormSection title="Text style">
        <TextStyleFields value={design.text} onChange={(change) => set('text', change)} />
      </FormSection>

      <FormSection title="Background">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Shape">
            <SelectBox
              value={design.backdrop.style}
              options={STREAM_ALERT_BACKDROPS}
              labels={BACKDROP_LABELS}
              onChange={(style) => set('backdrop', { style })}
            />
          </Field>
          {design.backdrop.style !== 'none' && (
            <>
              <ColorField
                label="Colour"
                value={design.backdrop.color}
                fallback="#9147FF"
                onChange={(color) => set('backdrop', { color })}
              />
              <Field label="Opacity (%)">
                <NumberBox
                  value={design.backdrop.opacity}
                  min={0}
                  max={100}
                  onChange={(opacity) => set('backdrop', { opacity })}
                />
              </Field>
              <Field label="Rounding">
                <NumberBox
                  value={design.backdrop.radius}
                  min={0}
                  max={48}
                  onChange={(radius) => set('backdrop', { radius })}
                />
              </Field>
            </>
          )}
        </div>
      </FormSection>

      <FormSection title="Layout">
        <Field label="Picture and text">
          <SelectBox
            value={design.layout}
            options={STREAM_ALERT_LAYOUTS}
            labels={LAYOUT_LABELS}
            onChange={(layout) => onChange({ ...design, layout })}
          />
        </Field>
      </FormSection>

      <FormSection title="Position" hint="Drag the alert in the preview, or snap it to a spot.">
        <PositionFields value={design.position} onChange={(change) => set('position', change)} />
      </FormSection>

      <FormSection title="Animation">
        <AnimationFields value={design.animation} onChange={(change) => set('animation', change)} />
      </FormSection>

      <FormSection title="How long it stays">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Stays up for">
            <SelectBox
              value={design.duration.mode}
              options={STREAM_ALERT_DURATION_MODES}
              labels={DURATION_LABELS}
              onChange={(mode) => set('duration', { mode })}
            />
          </Field>
          <Field
            label="Seconds"
            hint={
              design.duration.mode === 'media'
                ? `Used when there’s no video or uploaded sound. Never more than ${STREAM_ALERT_SECONDS.max} seconds.`
                : `${STREAM_ALERT_SECONDS.min} to ${STREAM_ALERT_SECONDS.max}.`
            }
          >
            <NumberBox
              value={design.duration.seconds}
              min={STREAM_ALERT_SECONDS.min}
              max={STREAM_ALERT_SECONDS.max}
              onChange={(seconds) => set('duration', { seconds })}
            />
          </Field>
        </div>
      </FormSection>

      <FormSection title="Extras">
        <Field label="Effect">
          <SelectBox
            value={design.extras.effect}
            options={STREAM_ALERT_EFFECTS}
            labels={EFFECT_LABELS}
            onChange={(effect) => set('extras', { effect })}
          />
        </Field>
        {design.extras.effect !== 'none' && design.extras.effect !== 'shake-screen' && (
          <EffectColors
            value={design.extras.effectColors}
            onChange={(effectColors) => set('extras', { effectColors })}
          />
        )}
      </FormSection>
    </div>
  );
}
