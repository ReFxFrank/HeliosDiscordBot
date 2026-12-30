'use client';

import { useEffect, useState } from 'react';
import { CircleCheck, Download, FolderSearch, TriangleAlert, X } from 'lucide-react';
import {
  clock,
  docEnd,
  SIDES,
  SPEEDS,
  type Asset,
  type Doc,
  type Quality,
} from '../../lib/editor/model';
import { setQuality } from '../../lib/editor/ops';
import {
  bytesOf,
  canMake,
  originalOf,
  pixels,
  qualityOf,
  sideName,
} from '../../lib/editor/quality';
import { findFile, readable } from './files';
import { Confirm } from './parts';
import { useEditor } from './use-editor';

/** The Quality and Export tabs. */

/** Which of the choices this browser can make; everything until that is known. */
function useMakeable(shape: Doc['shape']): (quality: Quality) => boolean {
  const [not, setNot] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    let gone = false;
    const all = SIDES.flatMap((side) => SPEEDS.map((fps) => ({ side, fps })));
    void Promise.all(
      all.map(async (each) => ((await canMake(shape, each)) ? '' : `${each.side}:${each.fps}`)),
    ).then((found) => !gone && setNot(new Set(found)));
    return () => {
      gone = true;
    };
  }, [shape]);
  return ({ side, fps }) => !not.has(`${side}:${fps}`);
}

export function QualityPanel() {
  const { session, state } = useEditor();
  const doc = state.history.now;
  const quality = qualityOf(doc);
  const can = useMakeable(doc.shape);
  const [speed, setSpeed] = useState(0);
  // Only another file or another first piece can change it.
  const videos = doc.clips.filter((clip) => clip.line === 'video').map((clip) => clip.asset);
  const key = [...new Set(videos)].join();
  useEffect(() => {
    let gone = false;
    void session.originalSpeed().then((found) => !gone && setSpeed(found));
    return () => {
      gone = true;
    };
  }, [session, key, state.local]);

  const choose = (change: Partial<Quality>) =>
    session.apply(setQuality(doc, { ...quality, ...change }));
  const pick = (on: boolean, able: boolean, label: string, change: Partial<Quality>) => (
    <button
      key={label}
      type="button"
      className="n-pick"
      aria-pressed={on}
      disabled={!able && !on}
      title={able ? undefined : 'This computer can’t make videos of this quality.'}
      onClick={() => choose(change)}
    >
      {label}
    </button>
  );
  const original = originalOf(doc, state.assets);
  const bigger =
    original.side > 0 && quality.side > original.side && quality.side > original.enough;
  const faster = speed > 0 && quality.fps > speed + 2;
  const { w, h } = pixels(doc.shape, quality.side);
  return (
    <>
      <fieldset className="ed-choices ed-live">
        <legend>Resolution</legend>
        <div>
          {SIDES.map((side) =>
            pick(side === quality.side, can({ ...quality, side }), sideName(side), { side }),
          )}
        </div>
      </fieldset>
      <fieldset className="ed-choices ed-live">
        <legend>Frame rate</legend>
        <div>
          {SPEEDS.map((fps) =>
            pick(fps === quality.fps, can({ ...quality, fps }), `${fps} fps`, { fps }),
          )}
        </div>
      </fieldset>
      <p className="n-hint">
        Your video will be {w} × {h}. 1080p at 60 fps suits TikTok and YouTube.
      </p>
      {bigger && (
        <p className="ed-warn">
          Your original video is {sideName(original.side)}. {sideName(quality.side)} makes a bigger
          file, but doesn’t add detail.
        </p>
      )}
      {faster && (
        <p className="ed-warn">
          Your original video has {Math.round(speed)} frames a second. {quality.fps} makes a bigger
          file, but doesn’t make it smoother.
        </p>
      )}
      {!can(quality) && (
        <p className="ed-warn">
          This computer can’t make videos of this quality. Choose a lower one.
        </p>
      )}
    </>
  );
}

const wait = (seconds: number): string =>
  seconds < 5
    ? 'a few seconds left'
    : seconds < 55
      ? `about ${Math.ceil(seconds / 5) * 5} seconds left`
      : seconds < 90
        ? 'about a minute left'
        : `about ${Math.round(seconds / 60)} minutes left`;

function Progress() {
  const { session, state } = useEditor();
  const now = state.exporting;
  if (!now) return null;
  const percent = Math.floor(now.done * 100);
  return (
    <div className="ed-export">
      <b>Making {now.file}</b>
      <progress max={100} value={percent} aria-label="Making your video" />
      <span className="num">
        {percent}%{now.left !== null && `, ${wait(now.left)}`}
      </span>
      <button type="button" className="n-btn n-btn-sm" onClick={() => session.cancelExport()}>
        <X aria-hidden className="i" size={16} />
        Cancel
      </button>
      <p className="n-hint">
        Keep this tab open and in front until it’s done. You can go on editing, but what you change
        now isn’t in this video.
      </p>
    </div>
  );
}

function PutAway() {
  const { session } = useEditor();
  return (
    <button
      type="button"
      className="n-btn n-btn-ghost n-btn-sm n-btn-icon"
      aria-label="Close this message"
      onClick={() => session.clearExport()}
    >
      <X aria-hidden className="i" size={16} />
    </button>
  );
}

function Result() {
  const { session, state } = useEditor();
  const now = state.exporting;
  if (now?.phase === 'failed') {
    return (
      <div className="ed-export" role="alert">
        <PutAway />
        <b>
          <TriangleAlert aria-hidden className="i" size={18} />
          The video wasn’t made
        </b>
        <p>{now.file}</p>
        <p>{now.message}</p>
        <p className="n-hint">Your project is safe.</p>
      </div>
    );
  }
  if (now?.phase !== 'done') return null;
  return (
    <div className="ed-export" role="status">
      <PutAway />
      <b>
        <CircleCheck aria-hidden className="i" size={18} />
        Your video is ready
      </b>
      <p>
        {now.file} ({readable(now.size)}) is in your downloads.
      </p>
      {now.loud !== null && (
        <p className="ed-warn">
          The sound distorts at {clock(now.loud)}, because it is too loud there. Turn something down
          and export again to fix it.
        </p>
      )}
      <button type="button" className="n-btn n-btn-sm" onClick={() => session.downloadExport()}>
        <Download aria-hidden className="i" size={16} />
        Download it again
      </button>
    </div>
  );
}

function Lacking({ files }: { files: Asset[] }) {
  const { session } = useEditor();
  return (
    <div className="ed-export">
      <b>
        <TriangleAlert aria-hidden className="i" size={18} />
        Something is missing
      </b>
      <p>These are only on the computer they came from. Find them to export:</p>
      {files.map((asset) => (
        <button
          key={asset.id}
          type="button"
          className="n-btn n-btn-sm"
          onClick={() => void findFile(session, asset, true)}
        >
          <FolderSearch aria-hidden className="i" size={15} />
          <span className="cut">{asset.name}</span>
        </button>
      ))}
    </div>
  );
}

export function ExportPanel() {
  const { session, state } = useEditor();
  const [live, setLive] = useState<'no' | 'asking' | 'yes'>('no');
  const doc = state.history.now;
  const quality = qualityOf(doc);
  const can = useMakeable(doc.shape)(quality);
  const { w, h } = pixels(doc.shape, quality.side);
  const end = docEnd(doc);
  const running = state.exporting?.phase === 'running';
  const lacking = running ? [] : session.lacking;

  const press = async () => {
    setLive('asking');
    const now = await session.isLive();
    setLive(now ? 'yes' : 'no');
    if (!now) session.export();
  };
  return (
    <>
      <dl className="ed-facts">
        <div>
          <dt>Length</dt>
          <dd className="num">{clock(end)}</dd>
        </div>
        <div>
          <dt>Size</dt>
          <dd className="num">{end ? `About ${readable(bytesOf(doc))}` : '–'}</dd>
        </div>
        <div>
          <dt>Resolution</dt>
          <dd className="num">
            {w} × {h}
          </dd>
        </div>
        <div>
          <dt>Frame rate</dt>
          <dd className="num">{quality.fps} fps</dd>
        </div>
      </dl>
      {running ? (
        <Progress />
      ) : (
        <>
          {lacking.length > 0 && <Lacking files={lacking} />}
          <button
            type="button"
            className="n-btn n-btn-go"
            disabled={!end || lacking.length > 0 || !can || live !== 'no'}
            onClick={() => void press()}
          >
            <Download aria-hidden className="i" size={16} />
            Export video
          </button>
          <p className="n-hint">
            {!end
              ? 'Put a video on the timeline first.'
              : can
                ? 'The finished MP4 downloads to this computer. Change its size under Quality.'
                : 'This computer can’t make videos of this quality. Choose a lower one under Quality.'}
          </p>
          <Result />
        </>
      )}
      {live === 'yes' && (
        <Confirm
          title="You’re live right now"
          yes="Export anyway"
          no="Wait until later"
          onYes={() => {
            setLive('no');
            session.export();
          }}
          onNo={() => setLive('no')}
        >
          <p>
            Exporting uses the graphics card that your stream and game need, so your stream could
            stutter.
          </p>
        </Confirm>
      )}
    </>
  );
}
