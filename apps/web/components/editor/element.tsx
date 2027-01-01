'use client';

import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { Hex } from '../../lib/editor/colour';
import { canPlace } from '../../lib/editor/draw';
import {
  FIGURE_COLOUR,
  FIGURE_GROUPS,
  figureOf,
  outlined,
  type FigureKind,
} from '../../lib/editor/figures';
import { MAX_OUTLINE, type Clip, type FigureLook } from '../../lib/editor/model';
import { FIGURE_DRAG } from '../../lib/editor/session';
import { ColourPicker } from './colour-picker';
import { dragOut } from './files';
import { canCutOut } from './menu';
import { Choices, Slider, Switched } from './parts';
import { useEditor } from './use-editor';

/** In the Elements tab: the ready-made shapes, and the settings of what is selected. */

/** A colour as a button; its wheel opens under it. */
function ColourButton({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (colour: Hex) => void;
}) {
  const { session } = useEditor();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="n-btn n-btn-sm ed-which"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <span aria-hidden className="ed-swatch" style={{ background: value }} />
        {label}
        <ChevronDown aria-hidden className="i" size={15} />
      </button>
      {open && (
        <ColourPicker
          label={label}
          value={value as Hex}
          onChange={onChange}
          onDone={() => session.settle()}
        />
      )}
    </>
  );
}

/** With more shapes selected, all of them get the same; it shows the last one. */
function FigureSettings({ clips }: { clips: readonly Clip[] }) {
  const { session, state } = useEditor();
  const clip = clips.find((each) => each.id === state.selected) ?? clips[0]!;
  const look = clip.figure!;
  const { name, long } = figureOf(look.kind);
  const ids = clips.map((each) => each.id);
  const change = (patch: Partial<FigureLook>, key?: string) =>
    session.changeFigure(ids, patch, key ?? null);
  const { fill, line, see = 1 } = look;
  const outline = line ?? { colour: '#1b1c1f', w: 10 };
  return (
    <section className="ed-sec ed-own" aria-label="What is selected">
      <h3>{clips.length > 1 ? `These ${clips.length} shapes` : name}</h3>
      {fill !== undefined && (
        <ColourButton
          label="Colour"
          value={fill}
          onChange={(colour) => change({ fill: colour }, 'fill')}
        />
      )}
      {long && clip.locked && <p className="n-hint">Unlock it to change its thickness.</p>}
      {long && !clip.locked && clip.place?.h !== undefined && (
        <Slider
          label="Thickness"
          value={Math.round(clip.place.h)}
          shown={String(Math.round(clip.place.h))}
          min={4}
          max={160}
          onChange={(h) => session.thicken(ids, h)}
        />
      )}
      <Slider
        label="Transparency"
        value={Math.round((1 - see) * 100)}
        shown={`${Math.round((1 - see) * 100)}%`}
        min={0}
        max={95}
        onChange={(value) => change({ see: value ? 1 - value / 100 : undefined }, 'see')}
      />
      <Switched
        name="Outline"
        about="A line around it in a colour of its own."
        on={line !== undefined}
        onTurn={(on) => session.outline(ids, on ? outline : undefined)}
      >
        {line && (
          <>
            <ColourButton
              label="Outline colour"
              value={line.colour}
              onChange={(colour) => change({ line: { ...line, colour } }, 'line')}
            />
            <Slider
              label="Outline thickness"
              value={line.w}
              shown={String(Math.round(line.w))}
              min={2}
              max={MAX_OUTLINE}
              onChange={(w) => change({ line: { ...line, w } }, 'thick')}
            />
            {!long && (
              <Choices
                label="Inside"
                options={[
                  ['full', 'Filled'],
                  ['empty', 'Only the outline'],
                ]}
                on={fill === undefined ? 'empty' : 'full'}
                onPick={(id) =>
                  change({ fill: id === 'full' ? (fill ?? FIGURE_COLOUR) : undefined })
                }
              />
            )}
          </>
        )}
      </Switched>
    </section>
  );
}

/** Taking the background of a picture away, and how. */
function CutOut({ clip }: { clip: Clip }) {
  const { session, state } = useEditor();
  const asset = state.assets.get(clip.asset)!;
  const key = state.history.now.keys?.[asset.id];
  const isPicture = asset.kind === 'image';
  return (
    <section className="ed-sec ed-own" aria-label="What is selected">
      <h3 className="cut" title={asset.name}>
        {asset.name}
      </h3>
      <Switched
        name="Remove background"
        about={
          isPicture
            ? 'Takes away what is around it. Works best on a plain or softly shaded background.'
            : 'Takes one colour, like a green screen, out of it.'
        }
        on={Boolean(key)}
        onTurn={(on) => void session.cutOut(clip, on)}
      >
        {key && (
          <>
            {isPicture && (
              <Choices
                label="What goes"
                options={[
                  ['edges', 'What is around it'],
                  ['all', 'One colour everywhere'],
                ]}
                on={key.edges ? 'edges' : 'all'}
                onPick={(id) => {
                  session.changeKey(asset.id, { edges: id === 'edges' || undefined });
                  session.settle();
                }}
              />
            )}
            {!key.edges && (
              <ColourButton
                label="Colour to remove"
                value={key.colour}
                onChange={(colour) => session.changeKey(asset.id, { colour })}
              />
            )}
            <Slider
              label="How much goes"
              value={Math.round(key.by * 100)}
              shown={`${Math.round(key.by * 100)}%`}
              min={5}
              max={100}
              onChange={(value) => session.changeKey(asset.id, { by: value / 100 })}
            />
            <p className="n-hint">
              Turn it down if parts of it disappear too, and up if some of the background stays.
            </p>
          </>
        )}
      </Switched>
    </section>
  );
}

/** What can be set of the sticker, alert or shape that is selected. */
export function SelectedElement() {
  const { session, state } = useEditor();
  const clip = session.selected;
  if (!clip || !canPlace(clip)) return null;
  if (clip.figure) {
    return <FigureSettings key={clip.id} clips={session.picked.filter((each) => each.figure)} />;
  }
  if (!canCutOut(clip, state.assets.get(clip.asset)?.meta.width)) return null;
  return <CutOut key={clip.id} clip={clip} />;
}

const TILE = 48;
/** A shape as it looks when it is added, all in the same size and colour. */
function FigureTile({ kind }: { kind: FigureKind }) {
  const { session } = useEditor();
  const { name, w, h, path, long, hollow } = figureOf(kind);
  // A line is shown shorter, so its ends can be made out.
  const scale = TILE / Math.max(long ? Math.min(w, h * 7) : w, h);
  const [tw, th] = [long ? TILE : w * scale, h * scale];
  const thin = long && th < 4 ? 4 / th : 1;
  const thick = hollow ? 4 : 0;
  const { inset, stroke } = outlined(tw, th * thin, thick, false);
  return (
    <li {...dragOut(`${FIGURE_DRAG}${kind}`)}>
      <button
        type="button"
        className="ed-figure"
        aria-label={`Add ${name} to the video`}
        title={name}
        onClick={() => session.addFigure(kind)}
      >
        <svg
          aria-hidden
          width={TILE}
          height={TILE}
          viewBox={`${(tw - TILE) / 2} ${(th * thin - TILE) / 2} ${TILE} ${TILE}`}
        >
          {hollow ? (
            <path
              d={path(tw - 2 * inset, th - 2 * inset)}
              transform={`translate(${inset} ${inset})`}
              fill="none"
              stroke="currentColor"
              strokeWidth={stroke}
            />
          ) : (
            <path d={path(tw, th * thin)} fill="currentColor" />
          )}
        </svg>
      </button>
    </li>
  );
}

export function Figures() {
  return (
    <>
      <p className="n-hint">
        Click one to add it, or drag it onto the video. Then give it any size and colour.
      </p>
      {FIGURE_GROUPS.map(({ title, kinds }) => (
        <section key={title} className="ed-sec">
          <h3>{title}</h3>
          <ul className="ed-figures">
            {kinds.map((kind) => (
              <FigureTile key={kind} kind={kind} />
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}
