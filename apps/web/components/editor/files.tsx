'use client';

import { useEffect, useRef, useState, type DragEvent } from 'react';
import {
  AudioLines,
  Clapperboard,
  EllipsisVertical,
  FolderSearch,
  Pencil,
  Plus,
  RotateCw,
  Trash2,
  type LucideIcon,
} from 'lucide-react';
import { ACCEPT, pickFiles } from '../../lib/editor/handles';
import { ASSET_NAME_MAX, clock, TICKS, type Asset, type Kind } from '../../lib/editor/model';
import { show } from '../../lib/editor/still';
import { MOST_PIECES_MINUTES, wantedCells, type Session } from '../../lib/editor/session';
import { Confirm, NameField, Pop } from './parts';
import { ASSET_DRAG } from './timeline';
import { useEditor } from './use-editor';

export const readable = (bytes: number): string => {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
};

const ICONS: Record<Exclude<Kind, 'image'>, LucideIcon> = {
  video: Clapperboard,
  audio: AudioLines,
};

/** Shrinks a picture onto a small canvas. */
function shrink(
  el: HTMLCanvasElement | null,
  w: number,
  h: number,
  draw: (ctx: CanvasRenderingContext2D) => void,
): boolean {
  const ctx = el?.getContext('2d');
  if (!el || !ctx) return false;
  const scale = Math.min(1, 240 / Math.max(w, h));
  el.width = Math.max(1, Math.round(w * scale));
  el.height = Math.max(1, Math.round(h * scale));
  ctx.imageSmoothingQuality = 'high';
  ctx.scale(scale, scale);
  draw(ctx);
  return true;
}

/** A picture that moves: its first picture, and all of them while `play`. */
export function MovingThumb({ asset, play }: { asset: Asset; play: boolean }) {
  const { session } = useEditor();
  const canvas = useRef<HTMLCanvasElement>(null);
  const { id } = asset;
  const saved = session.savedUrl(asset);
  const local = saved ? undefined : session.sources.local(id);
  useEffect(() => {
    if (!local) return;
    let gone = false;
    void createImageBitmap(local).then(
      (picture) => {
        const { width: w, height: h } = picture;
        if (!gone) shrink(canvas.current, w, h, (ctx) => ctx.drawImage(picture, 0, 0));
        picture.close();
      },
      () => undefined,
    );
    return () => {
      gone = true;
    };
  }, [local]);
  useEffect(() => {
    if (!play) return;
    const over = new AbortController();
    const draw = (image: VideoFrame) => {
      const { displayWidth: w, displayHeight: h } = image;
      shrink(canvas.current, w, h, (ctx) => ctx.drawImage(image, 0, 0, w, h));
    };
    session.sources
      .small(id)
      .then((file) => show(file, draw, over.signal))
      .catch(() => undefined);
    return () => over.abort();
  }, [session, id, play]);
  return (
    <span className="ed-thumb" data-kind="image">
      <canvas ref={canvas} aria-hidden />
      {saved && (
        // Only for its first picture, when the tile comes into sight.
        <img
          src={saved}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          onLoad={({ currentTarget: img }) =>
            shrink(canvas.current, img.naturalWidth, img.naturalHeight, (ctx) =>
              ctx.drawImage(img, 0, 0),
            )
          }
        />
      )}
    </span>
  );
}

/** A small picture of the file, when reading it costs nothing: it is on this computer, or tiny. */
export function Thumb({ asset }: { asset: Asset }) {
  const { session, state } = useEditor();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [shown, setShown] = useState(false);
  const { id, kind } = asset;
  const { duration } = asset.meta;
  const local = kind !== 'audio' && state.local.has(id);
  const saved = kind === 'image' ? session.savedUrl(asset) : null;
  useEffect(() => {
    if (!local) return;
    let gone = false;
    const show = (w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void) => {
      if (!gone && shrink(canvas.current, w, h, draw)) setShown(true);
    };
    const load = async () => {
      const file = session.sources.local(id);
      if (kind === 'image' && file) {
        const picture = await createImageBitmap(file);
        show(picture.width, picture.height, (ctx) => ctx.drawImage(picture, 0, 0));
        picture.close();
        return;
      }
      const time = Math.min(2, duration / 2);
      const { media } = await session.sources.at(id, time);
      const sample = await media.frameAt(time);
      if (!sample) return;
      const { displayWidth: w, displayHeight: h } = sample;
      show(w, h, (ctx) => sample.draw(ctx, 0, 0, w, h));
      sample.close();
    };
    load().catch(() => undefined);
    return () => {
      gone = true;
    };
  }, [session, id, kind, duration, local]);
  const Icon = kind === 'image' ? null : ICONS[kind];
  return (
    <span className="ed-thumb" data-kind={kind}>
      {saved ? (
        <img src={saved} alt="" loading="lazy" decoding="async" draggable={false} />
      ) : (
        <canvas ref={canvas} hidden={!shown} aria-hidden />
      )}
      {!saved && !shown && Icon && <Icon aria-hidden className="i" size={20} />}
    </span>
  );
}

/** Gets a file going again: by itself when the browser still knows where it is, else it is picked. */
export async function findFile(session: Session, asset: Asset, lost: boolean): Promise<void> {
  const found = lost ? await session.findAgain(asset.id) : await session.retry(asset.id);
  if (!found) await session.reconnect(asset.id, (await pickFiles(ACCEPT[asset.kind], false))[0]);
}

export function Status({ asset }: { asset: Asset }) {
  const { session, state } = useEditor();
  const job = state.jobs.get(asset.id);
  const lost = session.needsFile(asset);

  if (lost || job?.state === 'stopped') {
    return (
      <span className="ed-stopped">
        {job?.message ??
          (asset.stored === 'whole'
            ? 'This file wasn’t completely saved.'
            : 'Part of this recording is only on the computer it came from.')}
        <button
          type="button"
          className="n-btn n-btn-sm"
          onClick={() => void findFile(session, asset, lost)}
        >
          {lost ? (
            <FolderSearch aria-hidden className="i" size={15} />
          ) : (
            <RotateCw aria-hidden className="i" size={15} />
          )}
          {lost ? 'Find the file' : 'Try again'}
        </button>
      </span>
    );
  }
  if (job) {
    const percent = Math.floor((job.done / job.size) * 100);
    return (
      <span className="ed-sending">
        <progress max={100} value={percent} aria-label={`Saving ${asset.name}`} />
        {job.state === 'sending' ? `Saving ${percent}%` : 'Waiting to save'}
      </span>
    );
  }
  if (asset.stored === 'parts') {
    const { cells, tooMuch } = wantedCells(state.history.now, asset);
    return (
      <small>
        {tooMuch
          ? `Stays on this computer. Cut it down to under ${MOST_PIECES_MINUTES} minutes and the parts you use are saved too.`
          : cells.length
            ? 'The parts you use are saved. The rest stays on this computer.'
            : 'Too big to save whole, so only the parts you use are saved.'}
      </small>
    );
  }
  return null;
}

/** Lets a file be dragged out of its list, onto the video or the timeline. */
export const dragOut = (id: string) => ({
  draggable: true,
  onDragStart: (event: DragEvent) => {
    event.dataTransfer.setData(ASSET_DRAG, id);
    event.dataTransfer.effectAllowed = 'copy';
  },
});

/** The file's name, or a field to change it. */
export function FileName({
  asset,
  naming,
  onNamed,
}: {
  asset: Asset;
  naming: boolean;
  onNamed: () => void;
}) {
  const { session } = useEditor();
  if (!naming) {
    return (
      <b className="cut" title={asset.name}>
        {asset.name}
      </b>
    );
  }
  return (
    <NameField
      label="File name"
      name={asset.name}
      max={ASSET_NAME_MAX}
      onDone={(now, byKey) => {
        // Back to where Rename was chosen, instead of nowhere.
        const row = byKey ? document.activeElement?.closest('li') : null;
        setTimeout(() => row?.querySelector<HTMLElement>('.ed-dots')?.focus());
        onNamed();
        if (now !== null) void session.renameAsset(asset.id, now);
      }}
    />
  );
}

/** The three dots of a file: its name, and deleting it. */
export function FileMenu({ asset, onRename }: { asset: Asset; onRename: () => void }) {
  const { session } = useEditor();
  const [asking, setAsking] = useState<{ id: string; name: string }[] | null>(null);
  const remove = async (sure: boolean) => setAsking(await session.deleteAsset(asset.id, sure));
  return (
    <>
      <Pop
        label={`More for ${asset.name}`}
        className="n-btn n-btn-ghost n-btn-sm n-btn-icon ed-dots"
        title="More"
        button={
          <>
            <EllipsisVertical aria-hidden className="i" size={17} />
            <span className="sr">More for {asset.name}</span>
          </>
        }
      >
        {(close) => (
          <div className="ed-menu">
            <button
              type="button"
              onClick={() => {
                close();
                onRename();
              }}
            >
              <Pencil aria-hidden className="i" size={16} />
              Rename
            </button>
            <button
              type="button"
              onClick={() => {
                close();
                setAsking([]);
              }}
            >
              <Trash2 aria-hidden className="i" size={16} />
              Delete
            </button>
          </div>
        )}
      </Pop>
      {asking && (
        <Confirm
          key={asking.length}
          title={asking.length ? 'A project uses this file' : 'Delete this file?'}
          yes={asking.length ? 'Delete it anyway' : 'Delete'}
          onYes={() => void remove(asking.length > 0)}
          onNo={() => setAsking(null)}
        >
          {asking.length ? (
            <p>
              “{asset.name}” is used in {asking.map((project) => `“${project.name}”`).join(', ')}.
              It would be missing there, and this can’t be undone.
            </p>
          ) : (
            <p>
              “{asset.name}” is removed from the editor. The original on your computer stays where
              it is.
            </p>
          )}
        </Confirm>
      )}
    </>
  );
}

function Row({ asset }: { asset: Asset }) {
  const { session } = useEditor();
  const [naming, setNaming] = useState(false);
  const duration = asset.meta.pick?.length ?? asset.meta.duration;
  return (
    <li {...(naming ? {} : dragOut(asset.id))}>
      <Thumb asset={asset} />
      <span className="ed-about">
        <FileName asset={asset} naming={naming} onNamed={() => setNaming(false)} />
        <small className="num">
          {clock(duration * TICKS, duration < 10)} · {readable(asset.size)}
        </small>
        {asset.vod && (
          <small className="cut" title={asset.vod.title}>
            From “{asset.vod.title}”
          </small>
        )}
        <Status asset={asset} />
      </span>
      <button
        type="button"
        className="n-btn n-btn-ghost n-btn-sm n-btn-icon"
        title="Add to the timeline"
        aria-label={`Add ${asset.name} to the timeline`}
        onClick={() => session.add(asset.id)}
      >
        <Plus aria-hidden className="i" size={17} />
      </button>
      <FileMenu asset={asset} onRename={() => setNaming(true)} />
    </li>
  );
}

/** The imported videos: add one with +, or drag it onto the timeline. */
export function Files({ none }: { none: string }) {
  const { state } = useEditor();
  const files = [...state.assets.values()].filter((asset) => asset.kind === 'video');
  if (!files.length) return <p className="n-hint">{none}</p>;
  return (
    <ul className="ed-list ed-files">
      {files.map((asset) => (
        <Row key={asset.id} asset={asset} />
      ))}
    </ul>
  );
}

/** How much of the editor's room on the server is used. */
export function Room() {
  const { state } = useEditor();
  if (!state.limit) return null;
  const percent = Math.min(100, (state.used / state.limit) * 100);
  return (
    <p className="ed-room">
      <progress max={100} value={percent} aria-label="Storage used" />
      {readable(state.used)} of {readable(state.limit)} used
    </p>
  );
}
