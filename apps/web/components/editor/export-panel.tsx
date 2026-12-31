'use client';

import { useEffect, useMemo, useState } from 'react';
import { CircleCheck, Download, FolderDown, FolderSearch, TriangleAlert, X } from 'lucide-react';
import {
  clock,
  docEnd,
  lineClips,
  SIDES,
  SPEEDS,
  type Asset,
  type Doc,
  type Quality,
} from '../../lib/editor/model';
import type { Made } from '../../lib/editor/exporter';
import { isClear } from '../../lib/editor/layouts';
import { canPickFile, canPickFolder } from '../../lib/editor/save';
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
function useMakeable(shape: Doc['shape'], clear: boolean): (quality: Quality) => boolean {
  const [not, setNot] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    let gone = false;
    const all = SIDES.flatMap((side) => SPEEDS.map((fps) => ({ side, fps })));
    void Promise.all(
      all.map(async (each) =>
        (await canMake(shape, each, clear)) ? '' : `${each.side}:${each.fps}`,
      ),
    ).then((found) => !gone && setNot(new Set(found)));
    return () => {
      gone = true;
    };
  }, [shape, clear]);
  return ({ side, fps }) => !not.has(`${side}:${fps}`);
}

export function QualityPanel() {
  const { session, state } = useEditor();
  const doc = state.history.now;
  const quality = qualityOf(doc);
  const can = useMakeable(doc.shape, isClear(doc));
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
  const many = now.count > 1;
  return (
    <div className="ed-export">
      <b>Making {now.file}</b>
      {many && (
        <p className="num">
          Video {now.made.length + 1} of {now.count}
        </p>
      )}
      <progress
        max={100}
        value={percent}
        aria-label={many ? 'Making your videos' : 'Making your video'}
      />
      <span className="num">
        {percent}%{now.left !== null && `, ${wait(now.left)}`}
      </span>
      <button type="button" className="n-btn n-btn-sm" onClick={() => session.cancelExport()}>
        <X aria-hidden className="i" size={16} />
        Cancel
      </button>
      <p className="n-hint">
        Keep this tab open and in front until it’s done. You can go on editing, but what you change
        now isn’t in {many ? 'these videos' : 'this video'}.
      </p>
      {many && <Allow />}
    </div>
  );
}

/** A browser asks this once for a site, at the second file. */
const Allow = () => (
  <p className="n-hint">
    Each one downloads when it’s ready. If your browser asks whether this site may download several
    files, choose Allow.
    {canPickFolder() && ' You can also save them all in a folder when they’re done.'}
  </p>
);

/** Where a browser can't ask for a place, a click is a download too, and may be refused. */
const Refused = () =>
  canPickFile() ? null : (
    <p className="n-hint">
      Does nothing happen? Allow automatic downloads for this site in your browser’s settings, then
      reload the page and export again.
    </p>
  );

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
  if (now?.phase === 'stopped') {
    return (
      <div className="ed-export" role="status" aria-atomic={false}>
        <PutAway />
        <b>
          <CircleCheck aria-hidden className="i" size={18} />
          {now.made.length} of {now.count} {now.made.length === 1 ? 'was' : 'were'} done already
        </b>
        <p>You can still save {now.made.length === 1 ? 'it' : 'them'} here:</p>
        <Files made={now.made} />
      </div>
    );
  }
  if (now?.phase === 'failed') {
    return (
      <div className="ed-export" role="alert" aria-atomic={false}>
        <PutAway />
        <b>
          <TriangleAlert aria-hidden className="i" size={18} />
          {now.made.length > 0 ? 'Not all videos were made' : 'The video wasn’t made'}
        </b>
        <p>{now.file}</p>
        <p>{now.message}</p>
        {now.made.length > 0 && (
          <p>
            {now.made.length} of {now.count} {now.made.length === 1 ? 'was' : 'were'} done before
            that:
          </p>
        )}
        {now.made.length > 0 && <Files made={now.made} />}
        <p className="n-hint">Your project is safe.</p>
      </div>
    );
  }
  if (now?.phase !== 'done') return null;
  if (now.count > 1) {
    const loud = now.made.filter((each) => each.loud !== null);
    return (
      <div className="ed-export" role="status" aria-atomic={false}>
        <PutAway />
        <b>
          <CircleCheck aria-hidden className="i" size={18} />
          Your {now.count} videos are ready
        </b>
        <p>
          They were sent to your downloads. Are some missing? Your browser may only let the first
          one through. Save them here:
        </p>
        <Refused />
        <Files made={now.made} />
        {loud.length > 0 && (
          <p className="ed-warn">
            The sound distorts at {loud.map((each) => clock(each.loud!)).join(', ')} on the
            timeline, because it is too loud there. Turn something down and export again to fix it.
          </p>
        )}
      </div>
    );
  }
  const { file, size, loud } = now.made[0]!;
  return (
    <div className="ed-export" role="status" aria-atomic={false}>
      <PutAway />
      <b>
        <CircleCheck aria-hidden className="i" size={18} />
        Your video is ready
      </b>
      <p>
        {file} ({readable(size)}) was sent to your downloads. Isn’t it there? Save it here.
      </p>
      <Refused />
      {loud !== null && (
        <p className="ed-warn">
          The sound distorts at {clock(loud)}, because it is too loud there. Turn something down and
          export again to fix it.
        </p>
      )}
      <button
        type="button"
        className="n-btn n-btn-sm"
        disabled={state.copying !== null}
        onClick={() => void session.saveExport(0)}
      >
        <Download aria-hidden className="i" size={16} />
        {state.copying === null ? 'Save it' : 'Saving…'}
      </button>
    </div>
  );
}

/** The finished ones, to save where you like. */
function Files({ made }: { made: readonly Made[] }) {
  const { session, state } = useEditor();
  const { copying } = state;
  return (
    <ul className="ed-files">
      {made.length > 1 && canPickFolder() && (
        <li>
          <button
            type="button"
            className="n-btn n-btn-go n-btn-sm"
            disabled={copying !== null}
            onClick={() => void session.saveExport('all')}
          >
            <FolderDown aria-hidden className="i" size={16} />
            <span className="cut">
              {copying?.all
                ? `Saving ${copying.at + 1} of ${made.length}…`
                : `Save all ${made.length} in a folder`}
            </span>
          </button>
        </li>
      )}
      {made.map(({ file, size }, i) => (
        <li key={file}>
          <button
            type="button"
            className="n-btn n-btn-sm"
            aria-label={`Save ${file}`}
            title={canPickFile() ? 'Choose where to save it' : 'Download it again'}
            disabled={copying !== null}
            onClick={() => void session.saveExport(i)}
          >
            <Download aria-hidden className="i" size={16} />
            <span className="cut">{file}</span>
          </button>
          <span className="num">{readable(size)}</span>
        </li>
      ))}
    </ul>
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
  const can = useMakeable(doc.shape, isClear(doc))(quality);
  const { w, h } = pixels(doc.shape, quality.side);
  const end = docEnd(doc);
  const cuts = lineClips(doc, 'video').length;
  const apart = state.apart && cuts > 1;
  const webm = isClear(doc);
  // Only when the project, its name or the choice changes, not with every bit of progress.
  const parts = useMemo(() => session.parts, [session, doc, state.name, state.apart]); // eslint-disable-line react-hooks/exhaustive-deps
  const length = parts.reduce((sum, part) => sum + docEnd(part.doc), 0);
  const size = parts.reduce((sum, part) => sum + bytesOf(part.doc), 0);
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
      {cuts > 1 && !running && (
        <fieldset className="ed-choices ed-live">
          <legend>Export as</legend>
          <div>
            {(
              [
                [false, 'One whole video'],
                [true, `${cuts} separate videos`],
              ] as const
            ).map(([each, label]) => (
              <button
                key={label}
                type="button"
                className="n-pick"
                aria-pressed={apart === each}
                onClick={() => session.exportApart(each)}
              >
                {label}
              </button>
            ))}
          </div>
          <p className="n-hint">
            {apart
              ? 'Every cut on the Video line becomes its own file, with the layout, stickers and sounds that are on it.'
              : 'Everything on the timeline in one file.'}
          </p>
        </fieldset>
      )}
      <dl className="ed-facts">
        <div>
          <dt>{apart ? 'Length together' : 'Length'}</dt>
          <dd className="num">{clock(length)}</dd>
        </div>
        <div>
          <dt>{apart ? 'Size together' : 'Size'}</dt>
          <dd className="num">{end ? `About ${readable(size)}` : '–'}</dd>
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
            {apart ? `Export ${cuts} videos` : 'Export video'}
          </button>
          <p className="n-hint">
            {!end
              ? 'Put a video on the timeline first.'
              : can
                ? `The finished ${apart ? 'files download' : `${webm ? 'WebM' : 'MP4'} downloads`} to this computer. Change ${apart ? 'their' : 'its'} size under Quality.`
                : 'This computer can’t make videos of this quality. Choose a lower one under Quality.'}
          </p>
          {webm && end > 0 && can && (
            <p className="n-hint">
              With the transparent background it’s a WebM file, and takes longer to make. OBS and
              this editor show it see-through. For TikTok or YouTube, choose another background
              under Layout.
            </p>
          )}
          {apart && end > 0 && can && <Allow />}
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
