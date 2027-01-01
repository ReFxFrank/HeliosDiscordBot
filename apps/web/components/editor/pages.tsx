'use client';

import { useEffect, useState } from 'react';
import { Copy, EllipsisVertical, File, Plus, Trash2 } from 'lucide-react';
import { canvasOf, docEnd, type Page } from '../../lib/editor/model';
import { pageOf, pagesOf } from '../../lib/editor/pages';
import { Pop } from './parts';
import { useEditor } from './use-editor';

/** The pages of the project: each is a canvas with its own timeline, and only the open one shows. */

/** What the + does. */
export function AddPage({ first }: { first?: boolean }) {
  const { session, state } = useEditor();
  const doc = state.history.now;
  const last = pagesOf(doc).length - 1;
  return (
    <Pop
      className={first ? 'ed-tool ed-addpage' : 'ed-newpage'}
      label="Add a page"
      title="Add a page"
      disabled={state.phase !== 'ready'}
      button={
        <>
          <Plus aria-hidden className="i" size={first ? 16 : 20} />
          <span className={first ? undefined : 'sr'}>Add page</span>
        </>
      }
    >
      {(close) => (
        <div className="ed-menu">
          <button
            type="button"
            onClick={() => {
              close();
              session.addPage(pageOf(doc), 'copy');
            }}
          >
            <Copy aria-hidden className="i" size={16} />
            Duplicate this page
          </button>
          <button
            type="button"
            onClick={() => {
              close();
              session.addPage(last, 'empty');
            }}
          >
            <File aria-hidden className="i" size={16} />
            Empty page
          </button>
        </div>
      )}
    </Pop>
  );
}

/** A small picture of it: of the open one what the preview shows, a moment later. */
function Shot({ page, open }: { page: Page; open: boolean }) {
  const { session, state } = useEditor();
  const [shot, setShot] = useState<string | null>(null);
  const { w, h } = canvasOf(page);
  const empty = docEnd(page) === 0;
  const doc = state.history.now;
  const { busy, playing } = state;
  useEffect(() => {
    if (!open || playing) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = session.onTick(() => {
      clearTimeout(timer);
      timer = setTimeout(() => setShot(session.shotNow()), 300);
    });
    return () => {
      clearTimeout(timer);
      stop();
    };
  }, [session, open, doc, busy, playing]);
  useEffect(() => {
    if (open || empty) return;
    let gone = false;
    void session.shotOf(page).then(
      (made) => !gone && setShot(made),
      () => undefined,
    );
    return () => {
      gone = true;
    };
  }, [session, page, open, empty]);
  return (
    <span className="ed-shot" style={{ aspectRatio: `${w} / ${h}` }}>
      {shot && !empty && <img src={shot} alt="" draggable={false} />}
    </span>
  );
}

export function Pages() {
  const { session, state } = useEditor();
  const doc = state.history.now;
  if (!doc.pages) return null;
  const at = pageOf(doc);
  return (
    <div className="ed-pages" role="group" aria-label="Pages">
      <ol>
        {pagesOf(doc).map((page, i) => (
          <li key={i} data-on={i === at ? '' : undefined}>
            <button
              type="button"
              className="ed-page"
              aria-label={`Page ${i + 1}`}
              aria-current={i === at ? 'page' : undefined}
              onClick={() => session.openPage(i)}
            >
              <Shot page={page} open={i === at} />
              <b className="num">{i + 1}</b>
            </button>
            <Pop
              label={`More for page ${i + 1}`}
              className="ed-page-more"
              title="More"
              button={
                <>
                  <EllipsisVertical aria-hidden className="i" size={15} />
                  <span className="sr">More for page {i + 1}</span>
                </>
              }
            >
              {(close) => (
                <div className="ed-menu">
                  <button
                    type="button"
                    onClick={() => {
                      close();
                      session.addPage(i, 'copy');
                    }}
                  >
                    <Copy aria-hidden className="i" size={16} />
                    Duplicate
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      close();
                      session.removePage(i);
                    }}
                  >
                    <Trash2 aria-hidden className="i" size={16} />
                    Delete
                  </button>
                </div>
              )}
            </Pop>
          </li>
        ))}
      </ol>
      <AddPage />
    </div>
  );
}
