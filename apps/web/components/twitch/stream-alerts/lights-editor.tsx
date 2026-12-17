'use client';

import { useState } from 'react';
import { AlertTriangle, Plus, X } from 'lucide-react';
import {
  LIGHT_COVERAGES,
  LIGHT_EFFECTS,
  LIGHT_EFFECT_LABELS,
  LIGHT_PALETTES,
  STREAM_ALERT_COLOR,
  STROBE_MAX_HZ,
  STROBE_MAX_INTENSITY,
  STROBE_MIN_HZ,
  STROBE_WARNING,
  lightPaletteColors,
  type LightCoverage,
  type LightPaletteName,
  type RaidPartyLights,
} from '@refx/shared';
import { Field } from '../../ui/form';
import { Switch } from '../../ui/switch';
import { buttonClass } from '../../ui/button';
import { ColorField, NumberBox, SelectBox } from './design-fields';
import { paletteName, presetPalette, strobeRedNote, toggleLightEffect } from './stream-alerts-form';

/**
 * The Raid Party's on-screen lights: effect chips, palette, speed, strength,
 * where they show, and the strobe. Turning the strobe on asks for the
 * photosensitivity warning to be ticked first, every time (it isn't stored).
 */

const COVERAGE_LABELS: Record<LightCoverage, string> = {
  edges: 'Round the edges',
  full: 'The whole screen',
};

/** The effects shown as chips; the strobe has its own card below. */
const CHIP_EFFECTS = LIGHT_EFFECTS.filter((effect) => effect !== 'strobe');

function Palette({
  value,
  onChange,
}: {
  value: RaidPartyLights['palette'];
  onChange: (next: RaidPartyLights['palette']) => void;
}) {
  const current = paletteName(value);
  const colors = value === 'rainbow' ? null : value;
  return (
    <div className="flex flex-col gap-2">
      <span className="text-sm font-medium text-[var(--color-fg)]">Colours</span>
      <div className="flex flex-wrap gap-2">
        {(Object.keys(LIGHT_PALETTES) as LightPaletteName[]).map((name) => (
          <button
            key={name}
            type="button"
            aria-pressed={current === name}
            onClick={() => onChange(presetPalette(name))}
            className={`flex items-center gap-2 rounded-lg border px-2 py-1.5 text-xs ${
              current === name
                ? 'border-[var(--color-accent-line)] bg-[var(--color-accent-soft)] text-[var(--color-fg)]'
                : 'border-[var(--color-line)] bg-[var(--color-surface-sunken)] text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]'
            }`}
          >
            <span className="flex">
              {LIGHT_PALETTES[name].colors.map((color) => (
                <span
                  key={color}
                  className="-ml-1 h-4 w-4 rounded-full border border-black/40 first:ml-0"
                  style={{ background: color }}
                />
              ))}
            </span>
            {LIGHT_PALETTES[name].label}
          </button>
        ))}
        <button
          type="button"
          aria-pressed={current === 'custom'}
          onClick={() => {
            if (current !== 'custom') onChange(lightPaletteColors(value).slice(0, 4));
          }}
          className={`rounded-lg border px-2 py-1.5 text-xs ${
            current === 'custom'
              ? 'border-[var(--color-accent-line)] bg-[var(--color-accent-soft)] text-[var(--color-fg)]'
              : 'border-[var(--color-line)] bg-[var(--color-surface-sunken)] text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]'
          }`}
        >
          My own colours
        </button>
      </div>
      {colors && (
        <div className="flex flex-wrap items-center gap-2">
          {colors.map((color, index) => (
            <span
              key={index}
              className="flex items-center gap-1 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface-sunken)] p-1"
            >
              <input
                type="color"
                aria-label={`Light colour ${index + 1}`}
                className="h-7 w-8 cursor-pointer rounded border-0 bg-transparent p-0"
                value={STREAM_ALERT_COLOR.test(color) ? color.toLowerCase() : '#ffffff'}
                onChange={(e) =>
                  onChange(
                    colors.map((entry, i) => (i === index ? e.target.value.toUpperCase() : entry)),
                  )
                }
              />
              {colors.length > 2 && (
                <button
                  type="button"
                  aria-label={`Remove light colour ${index + 1}`}
                  className="rounded p-0.5 text-[var(--color-fg-subtle)] hover:text-[var(--color-danger)]"
                  onClick={() => onChange(colors.filter((_, i) => i !== index))}
                >
                  <X className="h-3.5 w-3.5" aria-hidden />
                </button>
              )}
            </span>
          ))}
          {colors.length < 8 && (
            <button
              type="button"
              className={buttonClass('ghost', 'sm')}
              onClick={() => onChange([...colors, '#FFFFFF'])}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden /> Colour
            </button>
          )}
          <span className="text-xs text-[var(--color-fg-muted)]">2 to 8 colours.</span>
        </div>
      )}
    </div>
  );
}

/** The strobe: off until the warning is ticked, then its speed, colour and strength. */
function StrobeCard({
  strobe,
  coverage,
  onChange,
}: {
  strobe: RaidPartyLights['strobe'];
  coverage: LightCoverage;
  onChange: (change: Partial<RaidPartyLights['strobe']>) => void;
}) {
  const [asking, setAsking] = useState(false);
  const [ticked, setTicked] = useState(false);
  const redNote = strobeRedNote(strobe.color);

  const flip = (on: boolean) => {
    if (!on) {
      setAsking(false);
      setTicked(false);
      onChange({ enabled: false });
      return;
    }
    // Ask every time; the tick is never stored.
    setTicked(false);
    setAsking(true);
  };

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-[var(--color-warning)]/30 bg-[var(--color-warning)]/5 p-3">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-sm font-medium text-[var(--color-fg)]">Strobe</p>
          <p className="text-xs text-[var(--color-fg-muted)]">
            Quick white or coloured flashes. At most {STROBE_MAX_HZ} a second, always.
          </p>
        </div>
        <Switch checked={strobe.enabled || asking} onChange={flip} label="Strobe" />
      </div>

      {asking && !strobe.enabled && (
        <div className="flex flex-col gap-3 rounded-lg border border-[var(--color-warning)]/40 bg-[var(--color-surface-sunken)] p-3">
          <p className="flex gap-2 text-sm text-[var(--color-warning)]">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            {STROBE_WARNING}
          </p>
          <label className="flex cursor-pointer items-center gap-2 text-sm text-[var(--color-fg)]">
            <input
              type="checkbox"
              className="h-4 w-4 accent-[var(--color-warning)]"
              checked={ticked}
              onChange={(e) => setTicked(e.target.checked)}
            />
            I understand
          </label>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={!ticked}
              className={buttonClass('primary', 'sm')}
              onClick={() => {
                setAsking(false);
                setTicked(false);
                onChange({ enabled: true });
              }}
            >
              Turn on strobe
            </button>
            <button
              type="button"
              className={buttonClass('ghost', 'sm')}
              onClick={() => {
                setAsking(false);
                setTicked(false);
              }}
            >
              Leave it off
            </button>
          </div>
        </div>
      )}

      {strobe.enabled && (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Flashes a second" hint={`${STROBE_MIN_HZ} to ${STROBE_MAX_HZ}.`}>
              <NumberBox
                value={strobe.hz}
                min={STROBE_MIN_HZ}
                max={STROBE_MAX_HZ}
                step={0.5}
                onChange={(hz) => onChange({ hz })}
              />
            </Field>
            <ColorField
              label="Colour"
              value={strobe.color}
              onChange={(color) => onChange({ color })}
            />
            <Field
              label="Strength (%)"
              hint={`Up to ${STROBE_MAX_INTENSITY}${coverage === 'full' ? ', also over the whole screen' : ''}.`}
            >
              <NumberBox
                value={strobe.intensity}
                min={0}
                max={STROBE_MAX_INTENSITY}
                onChange={(intensity) => onChange({ intensity })}
              />
            </Field>
          </div>
          {redNote && <p className="text-xs text-[var(--color-warning)]">{redNote}</p>}
        </>
      )}
    </div>
  );
}

export function LightsEditor({
  lights,
  onChange,
}: {
  lights: RaidPartyLights;
  onChange: (next: RaidPartyLights) => void;
}) {
  const set = (change: Partial<RaidPartyLights>) => onChange({ ...lights, ...change });
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <span className="text-sm font-medium text-[var(--color-fg)]">Effects</span>
        <div className="flex flex-wrap gap-2">
          {CHIP_EFFECTS.map((effect) => {
            const on = lights.effects.includes(effect);
            return (
              <button
                key={effect}
                type="button"
                aria-pressed={on}
                onClick={() => set({ effects: toggleLightEffect(lights.effects, effect) })}
                className={`rounded-lg border px-2.5 py-1 text-sm ${
                  on
                    ? 'border-[var(--color-accent-line)] bg-[var(--color-accent-soft)] text-[var(--color-accent)]'
                    : 'border-[var(--color-line)] bg-[var(--color-surface-sunken)] text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]'
                }`}
              >
                {LIGHT_EFFECT_LABELS[effect]}
              </button>
            );
          })}
        </div>
        <p className="text-xs text-[var(--color-fg-muted)]">
          Colour changes are slow and smooth; beams and spotlights turn gently. Nothing but the
          strobe flashes.
        </p>
      </div>

      <Palette value={lights.palette} onChange={(palette) => set({ palette })} />

      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Speed" hint="1 (slow) to 10.">
          <NumberBox value={lights.speed} min={1} max={10} onChange={(speed) => set({ speed })} />
        </Field>
        <Field label="Strength (%)" hint="Even 100 % keeps your stream visible.">
          <NumberBox
            value={lights.intensity}
            min={0}
            max={100}
            onChange={(intensity) => set({ intensity })}
          />
        </Field>
        <Field
          label="Where"
          hint={
            lights.coverage === 'edges' ? 'Keeps your face cam clear.' : 'Over your face cam too.'
          }
        >
          <SelectBox
            value={lights.coverage}
            options={LIGHT_COVERAGES}
            labels={COVERAGE_LABELS}
            onChange={(coverage) => set({ coverage })}
          />
        </Field>
      </div>

      <StrobeCard
        strobe={lights.strobe}
        coverage={lights.coverage}
        onChange={(change) => {
          const strobe = { ...lights.strobe, ...change };
          // The strobe chip follows the switch (the schema does the same on save).
          const effects = [
            ...lights.effects.filter((effect) => effect !== 'strobe'),
            ...(strobe.enabled ? (['strobe'] as const) : []),
          ];
          set({ strobe, effects });
        }}
      />
    </div>
  );
}
