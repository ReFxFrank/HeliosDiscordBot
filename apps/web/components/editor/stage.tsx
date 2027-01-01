'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { FolderSearch, LoaderCircle, Plus, TriangleAlert } from 'lucide-react';
import { seenAt } from '../../lib/editor/draw';
import { ACCEPT, pickFiles } from '../../lib/editor/handles';
import { canvasOf, clock, docEnd } from '../../lib/editor/model';
import { isClear, layoutOf } from '../../lib/editor/layouts';
import { Trace } from './animate';
import { Aim } from './effects';
import { findFile } from './files';
import { Hands } from './hands';
import { LayoutBoxes, MakingBoxes } from './layouts';
import { useEditor } from './use-editor';

/** Over the picture, when something that belongs there is only on another computer. */
function Missing() {
  const { session, state } = useEditor();
  const doc = state.history.now;
  const [id, setId] = useState<string | null>(null);
  // Follows the playhead: the next clip may be from another file.
  useEffect(
    () =>
      session.onTick((tick) =>
        setId(seenAt(doc, tick).find((each) => !session.sources.has(each))?.id ?? null),
      ),
    [session, doc, state.assets, state.local],
  );
  const clip = doc.clips.find((each) => each.id === id);
  if (!clip) return null;
  const asset = state.assets.get(clip.asset);
  if (!asset) return <p className="ed-gone">This file was deleted.</p>;
  return (
    <div className="ed-gone">
      <p>This part of “{asset.name}” is only on the computer it came from.</p>
      <button
        type="button"
        className="n-btn n-btn-sm"
        onClick={() => void findFile(session, asset, true)}
      >
        <FolderSearch aria-hidden className="i" size={15} />
        Find the file
      </button>
    </div>
  );
}

/** The preview: the whole picture at its own shape, as big as fits, never stretched or cut. */
export function Stage({ onElement, onAnimate }: { onElement: () => void; onAnimate: () => void }) {
  const { session, state } = useEditor();
  const canvas = useRef<HTMLCanvasElement>(null);
  const { clips } = state.history.now;
  /** Effects alone show nothing. */
  const any = docEnd(state.history.now) > 0;
  const { shown } = session;
  const { w, h } = canvasOf(shown);
  const isPicture = shown.shape === 'picture';
  const making = state.making !== null && state.makingShown;
  // The Layout tab is open. Playing, nothing is in the way of the picture.
  const placing = state.makingShown && !making && !state.playing && state.phase === 'ready';
  /** Chosen before there is a video: it shows where everything will go. */
  const areas = any ? [] : (layoutOf(shown, null)?.areas ?? []);

  const waits =
    state.phase === 'loading' ||
    state.waiting ||
    state.importing > 0 ||
    state.working !== null ||
    (state.busy && any);

  useEffect(() => (canvas.current ? session.attach(canvas.current) : undefined), [session]);

  return (
    <div className="ed-stage">
      <div
        className="ed-frame"
        data-wide={w > h ? '' : undefined}
        style={{ '--w': w, '--h': h } as CSSProperties}
        data-clear={isClear(shown) ? '' : undefined}
      >
        <canvas
          ref={canvas}
          role="img"
          aria-label={`Preview, ${isPicture ? `a picture of ${w} × ${h}` : w > h ? 'horizontal 16:9' : 'vertical 9:16'}`}
        />
        {making && <MakingBoxes filled={!clips.some((clip) => clip.line === 'video')} />}
        {any && !making && state.aiming === null && !state.tracing && (
          <Hands onElement={onElement} onAnimate={onAnimate}>
            {placing && <LayoutBoxes />}
          </Hands>
        )}
        {any && !making && state.tracing && <Trace key={state.tracing.id} />}
        {any && !making && state.aiming !== null && <Aim key={state.aiming} />}
        {!any && placing && <LayoutBoxes />}
        {!making && !placing && areas.length > 0 && (
          <div className="ed-plan" aria-hidden>
            {areas.map((area, i) => (
              <span
                key={i}
                data-of={area.of}
                data-round={area.round ? '' : undefined}
                style={{
                  left: `${area.x * 100}%`,
                  top: `${area.y * 100}%`,
                  width: `${area.w * 100}%`,
                  height: `${area.h * 100}%`,
                }}
              />
            ))}
          </div>
        )}
        {state.phase === 'ready' && !any && !making && (
          <div className="ed-blank" data-over={areas.length ? '' : undefined}>
            <b>Drop a {isPicture ? 'picture' : 'video'} here</b>
            <span>or choose one from this computer</span>
            <button
              type="button"
              className="n-btn n-btn-go n-btn-sm"
              onClick={() =>
                void pickFiles(isPicture ? ACCEPT.image : ACCEPT.video).then((files) =>
                  session.import(files, { line: null, at: null }),
                )
              }
            >
              <Plus aria-hidden className="i" size={16} />
              Import a {isPicture ? 'picture' : 'video'}
            </button>
          </div>
        )}
        {state.phase === 'failed' && (
          <div className="ed-blank" role="alert">
            <b>The editor couldn’t open</b>
            <span>{state.problem}</span>
            <button type="button" className="n-btn n-btn-sm" onClick={() => void session.start()}>
              Try again
            </button>
          </div>
        )}
        {state.missing && any && <Missing />}
        {waits && (
          <p className="ed-wait" role="status">
            <LoaderCircle aria-hidden className="i" size={44} strokeWidth={2.2} />
            {state.working ?? (state.importing > 0 ? 'Opening the file…' : 'Loading…')}
          </p>
        )}
      </div>
      {state.loud !== null && (
        <button type="button" className="ed-loudly" onClick={() => session.seek(state.loud ?? 0)}>
          <TriangleAlert aria-hidden className="i" size={16} />
          Too loud at {clock(state.loud)}, so it will distort. Turn something down.
        </button>
      )}
    </div>
  );
}
