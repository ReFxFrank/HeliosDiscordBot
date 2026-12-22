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
import { Switch } from '../../ui/switch';
import { buttonClass } from '../../ui/button';
import { ColorField, DialField, SegField } from './design-fields';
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
    <div className="n-field">
      <span className="n-label">Colours</span>
      <div className="n-picks" role="group" aria-label="Colours">
        {(Object.keys(LIGHT_PALETTES) as LightPaletteName[]).map((name) => (
          <button
            key={name}
            type="button"
            aria-pressed={current === name}
            onClick={() => onChange(presetPalette(name))}
            className="n-pick"
          >
            <span className="pal" aria-hidden>
              {LIGHT_PALETTES[name].colors.map((color) => (
                <i key={color} style={{ background: color }} />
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
          className="n-pick"
        >
          My own colours
        </button>
      </div>
      {colors && (
        <div className="cols" data-in="fade">
          {colors.map((color, index) => (
            <span key={index} className="col">
              <input
                type="color"
                aria-label={`Light colour ${index + 1}`}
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
          <span className="n-hint">2 to 8 colours.</span>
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
    <div className="strobe">
      <div className="line">
        <span>
          <b>Strobe</b>
          <span className="n-hint">
            Quick white or coloured flashes. At most {STROBE_MAX_HZ} a second, always.
          </span>
        </span>
        <Switch checked={strobe.enabled || asking} onChange={flip} label="Strobe" />
      </div>

      {asking && !strobe.enabled && (
        <div className="strobe-ask" data-in="drop">
          <p className="past">
            <AlertTriangle className="i" size={17} aria-hidden />
            {STROBE_WARNING}
          </p>
          <label className="tick">
            <input type="checkbox" checked={ticked} onChange={(e) => setTicked(e.target.checked)} />
            I understand
          </label>
          <div className="n-picks">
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
          <div className="two">
            <DialField
              label="Flashes a second"
              value={strobe.hz}
              min={STROBE_MIN_HZ}
              max={STROBE_MAX_HZ}
              step={0.5}
              unit="/s"
              onChange={(hz) => onChange({ hz })}
            />
            <DialField
              label="Flash strength"
              hint={`Up to ${STROBE_MAX_INTENSITY}${coverage === 'full' ? ', also over the whole screen' : ''}.`}
              value={strobe.intensity}
              min={0}
              max={STROBE_MAX_INTENSITY}
              unit="%"
              onChange={(intensity) => onChange({ intensity })}
            />
            <ColorField
              label="Flash colour"
              value={strobe.color}
              onChange={(color) => onChange({ color })}
            />
          </div>
          {redNote && <p className="past">{redNote}</p>}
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
    <div className="part">
      <div className="n-field">
        <span className="n-label">Effects</span>
        <div className="n-picks" role="group" aria-label="Effects">
          {CHIP_EFFECTS.map((effect) => {
            const on = lights.effects.includes(effect);
            return (
              <button
                key={effect}
                type="button"
                aria-pressed={on}
                onClick={() => set({ effects: toggleLightEffect(lights.effects, effect) })}
                className="n-pick"
              >
                {LIGHT_EFFECT_LABELS[effect]}
              </button>
            );
          })}
        </div>
        <p className="n-hint">
          Colour changes are slow and smooth; beams and spotlights turn gently. Nothing but the
          strobe flashes.
        </p>
      </div>

      <Palette value={lights.palette} onChange={(palette) => set({ palette })} />

      <SegField
        label="Where"
        hint={
          lights.coverage === 'edges' ? 'Keeps your face cam clear.' : 'Over your face cam too.'
        }
        value={lights.coverage}
        options={LIGHT_COVERAGES}
        labels={COVERAGE_LABELS}
        onChange={(coverage) => set({ coverage })}
      />

      <div className="two">
        <DialField
          label="Speed"
          hint="1 is slow, 10 is quick."
          value={lights.speed}
          min={1}
          max={10}
          unit="/ 10"
          onChange={(speed) => set({ speed })}
        />
        <DialField
          label="Strength"
          hint="Even 100% keeps your stream visible."
          value={lights.intensity}
          min={0}
          max={100}
          unit="%"
          onChange={(intensity) => set({ intensity })}
        />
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
