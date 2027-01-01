'use client';

import { useRef } from 'react';
import { Eraser } from 'lucide-react';
import { isHex, type Hex } from '../../lib/editor/colour';
import { covers, type Back } from '../../lib/editor/layouts';
import { canvasOf, type Area, type Clip } from '../../lib/editor/model';
import { ColourPicker } from './colour-picker';
import { useEditor } from './use-editor';
import { useTools } from './tools';

/** What is behind the videos, and taking away the background a recording has of its own. */

const BACKS = [
  { back: 'black', name: 'Black' },
  { back: 'blur', name: 'Blurred' },
  { back: 'clear', name: 'Transparent' },
] as const;
/** What Colour begins with. */
const FIRST: Hex = '#2e8b57';

export function Background({
  behind,
  areas,
  now,
  pieces,
  waits,
}: {
  behind: Back;
  areas: readonly Area[];
  /** The piece of video at the playhead. */
  now: Clip | null;
  /** Only for these, or for all. */
  pieces: readonly string[] | null;
  /** A piece has to be selected first. */
  waits: boolean;
}) {
  const { session, state } = useEditor();
  const open = useTools();
  const onRemove = () => open('back');
  const doc = state.history.now;
  const tinted = !waits && isHex(behind) ? behind : null;
  // Another background was tried in between: back to the colour it was.
  const last = useRef<Hex>(FIRST);
  if (tinted) last.current = tinted;

  const asset = now ? state.assets.get(now.asset) : undefined;
  const key = now ? doc.keys?.[now.asset] : undefined;
  const { w, h } = canvasOf(doc);
  const meta = asset?.meta;
  /** Nothing of what is behind can be seen now. */
  const full =
    !key &&
    (areas.length
      ? covers(areas)
      : Boolean(meta?.height) && Math.abs(meta!.width / meta!.height - w / h) < 0.01);
  return (
    <>
      <fieldset className="ed-choices ed-live">
        <legend>Background</legend>
        <div>
          {BACKS.map(({ back, name }) => (
            <button
              key={back}
              type="button"
              className="n-pick"
              aria-pressed={!waits && behind === back}
              disabled={waits}
              onClick={() => session.useBack(back, pieces)}
            >
              {name}
            </button>
          ))}
          <button
            type="button"
            className="n-pick"
            aria-pressed={tinted !== null}
            disabled={waits}
            onClick={() => session.useBack(last.current, pieces)}
          >
            <span aria-hidden className="ed-swatch" style={{ background: last.current }} />
            Colour
          </button>
        </div>
        <p className="n-hint">
          {!waits && behind === 'clear'
            ? session.asPicture
              ? 'The PNG is see-through where the squares show.'
              : 'Exports a WebM file that is see-through where the squares show: for OBS, or to put over other videos. For TikTok or YouTube, choose another background.'
            : doc.shape === 'picture'
              ? 'What shows where nothing lies on it.'
              : 'What shows where the video leaves room.'}
        </p>
        {!waits && behind !== 'black' && full && (
          <p className="n-hint">
            {asset
              ? `Your recording fills the whole picture, so its own background hides this one. Take that away with the button below, or ${areas.length ? 'make a box on the preview smaller' : 'choose a layout that leaves room'}.`
              : 'This layout leaves no room now. Make a box on the preview smaller to see it.'}
          </p>
        )}
      </fieldset>
      {tinted && (
        <ColourPicker
          label="Background colour"
          value={tinted}
          onChange={(colour) => session.tintBack(colour, pieces)}
          onDone={() => session.settle()}
        />
      )}
      {now && asset && asset.meta.width > 0 && (
        <button
          type="button"
          className="n-btn n-btn-sm ed-which"
          onClick={() => {
            session.select(now.id);
            onRemove();
          }}
        >
          <Eraser aria-hidden className="i" size={16} />
          {key ? 'Change how its own background goes' : 'Remove the recording’s own background'}
        </button>
      )}
    </>
  );
}
