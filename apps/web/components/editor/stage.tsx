'use client';

import { useEffect, useRef, useState } from 'react';
import { FolderSearch, LoaderCircle, Plus, TriangleAlert } from 'lucide-react';
import { seenAt } from '../../lib/editor/draw';
import { ACCEPT, pickFiles } from '../../lib/editor/handles';
import { clock } from '../../lib/editor/model';
import { findFile } from './files';
import { Hands } from './hands';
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
export function Stage() {
  const { session, state } = useEditor();
  const canvas = useRef<HTMLCanvasElement>(null);
  const { shape, clips } = state.history.now;

  useEffect(() => (canvas.current ? session.attach(canvas.current) : undefined), [session]);

  return (
    <div className="ed-stage">
      <div className="ed-frame" data-wide={shape === 'wide' ? '' : undefined}>
        <canvas
          ref={canvas}
          role="img"
          aria-label={`Preview, ${shape === 'wide' ? 'horizontal 16:9' : 'vertical 9:16'}`}
        />
        {clips.length > 0 && <Hands />}
        {state.phase === 'ready' && clips.length === 0 && (
          <div className="ed-blank">
            <b>Drop a video here</b>
            <span>or choose one from this computer</span>
            <button
              type="button"
              className="n-btn n-btn-go n-btn-sm"
              onClick={() =>
                void pickFiles(ACCEPT.video).then((files) =>
                  session.import(files, { line: null, at: null }),
                )
              }
            >
              <Plus aria-hidden className="i" size={16} />
              Import a video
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
        {state.missing && clips.length > 0 && <Missing />}
        {(state.phase === 'loading' || state.waiting || state.importing > 0) && (
          <p className="ed-wait" role="status">
            <LoaderCircle aria-hidden className="i" size={18} />
            {state.importing > 0 ? 'Opening the file…' : 'Loading…'}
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
