'use client';

import { useEffect, useRef, useState } from 'react';
import {
  AudioLines,
  Clapperboard,
  FolderSearch,
  Plus,
  RotateCw,
  Trash2,
  type LucideIcon,
} from 'lucide-react';
import { ACCEPT, pickFiles } from '../../lib/editor/handles';
import { clock, isComplete, TICKS, type Asset, type Kind } from '../../lib/editor/model';
import { MOST_PIECES_MINUTES, wantedCells, type Session } from '../../lib/editor/session';
import { Confirm } from './parts';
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

/** A small picture of the file, when reading it costs nothing: it is on this computer, or tiny. */
function Thumb({ asset }: { asset: Asset }) {
  const { session, state } = useEditor();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [shown, setShown] = useState(false);
  const local = state.local.has(asset.id);
  const { id, kind } = asset;
  const { duration } = asset.meta;
  const can = kind === 'image' ? local || asset.files.some(isComplete) : kind === 'video' && local;
  useEffect(() => {
    if (!can) return;
    let gone = false;
    const show = (w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void) => {
      const el = canvas.current;
      const ctx = el?.getContext('2d');
      if (gone || !el || !ctx) return;
      const scale = 160 / Math.max(w, h);
      el.width = Math.max(1, Math.round(w * scale));
      el.height = Math.max(1, Math.round(h * scale));
      ctx.scale(scale, scale);
      draw(ctx);
      setShown(true);
    };
    const load = async () => {
      if (kind === 'image') {
        const picture = await session.sources.picture(id);
        show(picture.width, picture.height, (ctx) => ctx.drawImage(picture, 0, 0));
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
  }, [session, id, kind, duration, can]);
  const Icon = kind === 'image' ? null : ICONS[kind];
  return (
    <span className="ed-thumb" data-kind={kind}>
      <canvas ref={canvas} hidden={!shown} aria-hidden />
      {!shown && Icon && <Icon aria-hidden className="i" size={20} />}
    </span>
  );
}

/** Gets a file going again: by itself when the browser still knows where it is, else it is picked. */
export async function findFile(session: Session, asset: Asset, lost: boolean): Promise<void> {
  const found = lost ? await session.findAgain(asset.id) : await session.retry(asset.id);
  if (!found) await session.reconnect(asset.id, (await pickFiles(ACCEPT[asset.kind], false))[0]);
}

function Status({ asset }: { asset: Asset }) {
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

function Row({ asset }: { asset: Asset }) {
  const { session } = useEditor();
  const [asking, setAsking] = useState<{ id: string; name: string }[] | null>(null);
  const { duration } = asset.meta;

  const remove = async (sure: boolean) => {
    const uses = await session.deleteAsset(asset.id, sure);
    setAsking(uses);
  };

  return (
    <li
      draggable
      onDragStart={(event) => {
        event.dataTransfer.setData(ASSET_DRAG, asset.id);
        event.dataTransfer.effectAllowed = 'copy';
      }}
    >
      <Thumb asset={asset} />
      <span className="ed-about">
        <b className="cut" title={asset.name}>
          {asset.name}
        </b>
        <small className="num">
          {asset.kind !== 'image' && `${clock(duration * TICKS, duration < 10)} · `}
          {readable(asset.size)}
        </small>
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
      <button
        type="button"
        className="n-btn n-btn-ghost n-btn-sm n-btn-icon"
        title="Delete"
        aria-label={`Delete ${asset.name}`}
        onClick={() => setAsking([])}
      >
        <Trash2 aria-hidden className="i" size={16} />
      </button>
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
    </li>
  );
}

/** The imported files of one kind: add one with +, or drag it onto the timeline. */
export function Files({ kind, none }: { kind: Kind; none: string }) {
  const { state } = useEditor();
  const files = [...state.assets.values()].filter((asset) => asset.kind === kind);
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

const day = (iso: string): string => {
  const then = new Date(iso);
  const days = Math.round(
    (new Date().setHours(0, 0, 0, 0) - new Date(iso).setHours(0, 0, 0, 0)) / 86_400_000,
  );
  if (days <= 0) return 'Edited today';
  if (days === 1) return 'Edited yesterday';
  return `Edited ${then.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;
};

export function Projects() {
  const { session, state } = useEditor();
  const [asking, setAsking] = useState<{ id: string; name: string } | null>(null);
  return (
    <ul className="ed-list ed-files">
      {state.projects.map((project) => {
        const open = project.id === state.id;
        return (
          <li key={project.id} data-on={open ? '' : undefined}>
            <button
              type="button"
              className="ed-about ed-open"
              aria-current={open ? 'true' : undefined}
              onClick={() => void session.open(project.id)}
            >
              <b className="cut">{open ? state.name : project.name}</b>
              <small>{open ? 'Open now' : day(project.updatedAt)}</small>
            </button>
            <button
              type="button"
              className="n-btn n-btn-ghost n-btn-sm n-btn-icon"
              title="Delete"
              aria-label={`Delete the project ${project.name}`}
              onClick={() => setAsking(project)}
            >
              <Trash2 aria-hidden className="i" size={16} />
            </button>
          </li>
        );
      })}
      {asking && (
        <Confirm
          title="Delete this project?"
          yes="Delete"
          onYes={() => {
            void session.deleteProject(asking.id);
            setAsking(null);
          }}
          onNo={() => setAsking(null)}
        >
          <p>“{asking.name}” is gone for good. The videos and sounds in it stay in the editor.</p>
        </Confirm>
      )}
    </ul>
  );
}
