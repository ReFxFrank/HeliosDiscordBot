'use client';

import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { Hex } from '../../lib/editor/colour';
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
import { Choices, Slider, Switched } from './parts';
import { useEditor } from './use-editor';

/** In the Elements tab: the ready-made shapes, and the settings of what is selected. */

/** A colour as a button; its wheel opens under it. */
export function ColourButton({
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
  const { fill, line } = look;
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

/** What can be set of the shape that is selected; the rest is in the bar over the preview. */
export function SelectedElement() {
  const { session } = useEditor();
  const clip = session.selected;
  if (!clip?.figure) return null;
  return <FigureSettings key={clip.id} clips={session.picked.filter((each) => each.figure)} />;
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
