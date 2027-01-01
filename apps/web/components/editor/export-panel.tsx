'use client';

import { useEffect, useMemo, useState } from 'react';
import { CircleCheck, Download, FolderDown, FolderSearch, TriangleAlert, X } from 'lucide-react';
import {
  canvasOf,
  clock,
  docEnd,
  frameOf,
  mainClips,
  SIDES,
  SPEEDS,
  type Asset,
  type Doc,
  type Quality,
} from '../../lib/editor/model';
import type { Made } from '../../lib/editor/exporter';
import { filledBack, isClear, type Back } from '../../lib/editor/layouts';
import { canPickFile, canPickFolder } from '../../lib/editor/save';
import { setQuality } from '../../lib/editor/ops';
import {
  bytesOf,
  canMake,
  originalOf,
  pictureSize,
  pixels,
  qualityOf,
  sideName,
} from '../../lib/editor/quality';
import { pagesOf } from '../../lib/editor/pages';
import type { Apart } from '../../lib/editor/session';
import { findFile, readable } from './files';
import { Confirm } from './parts';
import { useEditor } from './use-editor';

/** The Quality and Export tabs. */

/** Which of the choices this browser can make; everything until that is known. */
function useMakeable(doc: Doc): (quality: Quality) => boolean {
  const clear = isClear(doc);
  const { w, h } = canvasOf(doc);
  const shape = doc.shape === 'picture' ? null : doc.shape;
  const [not, setNot] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    let gone = false;
    const all = SIDES.flatMap((side) => SPEEDS.map((fps) => ({ side, fps })));
    void Promise.all(
      all.map(async (each) =>
        (await canMake(shape ?? { w, h }, each, clear)) ? '' : `${each.side}:${each.fps}`,
      ),
    ).then((found) => !gone && setNot(new Set(found)));
    return () => {
      gone = true;
    };
  }, [shape, w, h, clear]);
  return ({ side, fps }) => !not.has(`${side}:${fps}`);
}

export function QualityPanel() {
  const { session, state } = useEditor();
  const doc = state.history.now;
  const quality = qualityOf(doc);
  const can = useMakeable(doc);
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
  /** A picture has a size of its own. */
  const own = doc.shape === 'picture' ? canvasOf(doc) : null;
  const original = originalOf(doc, state.assets);
  const bigger =
    original.side > 0 && quality.side > original.side && quality.side > original.enough;
  const faster = speed > 0 && quality.fps > speed + 2;
  const { w, h } = pixels(frameOf(doc), quality.side);
  return (
    <>
      {own ? (
        <p className="n-hint">
          Your canvas is a picture of exactly {own.w} × {own.h}. You can change that under Layout.
        </p>
      ) : (
        <fieldset className="ed-choices ed-live">
          <legend>Resolution</legend>
          <div>
            {SIDES.map((side) =>
              pick(side === quality.side, can({ ...quality, side }), sideName(side), { side }),
            )}
          </div>
        </fieldset>
      )}
      <fieldset className="ed-choices ed-live">
        <legend>Frame rate</legend>
        <div>
          {SPEEDS.map((fps) =>
            pick(fps === quality.fps, can({ ...quality, fps }), `${fps} fps`, { fps }),
          )}
        </div>
      </fieldset>
      <p className="n-hint">
        {own ? 'As a video it' : 'Your video'} will be {w} × {h}.
        {!own && ' 1080p at 60 fps suits TikTok and YouTube.'}
      </p>
      {bigger && !own && (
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

/** What each way of exporting makes. */
const ABOUT = (picture: boolean, many: boolean) => ({
  whole: picture
    ? 'What the preview shows now, at the playhead.'
    : `Everything on the timeline${many ? ' of this page' : ''} in one file.`,
  cuts: picture
    ? 'One picture of every cut on the Video line, from its middle.'
    : 'Every cut on the Video line becomes its own file, with the layout, stickers and sounds that are on it.',
  pages: `Every page becomes its own file${picture ? ', at the place where its playhead was' : ''}. Empty pages are left out.`,
});
const BACK_NAMES = (back: Back): string =>
  back === 'black' ? 'Black' : back === 'blur' ? 'Blurred' : 'Colour';
const thing = (pictures: boolean, many = false) =>
  `${pictures ? 'picture' : 'video'}${many ? 's' : ''}`;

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
          {now.pictures ? 'Picture' : 'Video'} {now.made.length + 1} of {now.count}
        </p>
      )}
      <progress max={100} value={percent} aria-label={`Making your ${thing(now.pictures, many)}`} />
      <span className="num">
        {percent}%{now.left !== null && `, ${wait(now.left)}`}
      </span>
      <button type="button" className="n-btn n-btn-sm" onClick={() => session.cancelExport()}>
        <X aria-hidden className="i" size={16} />
        Cancel
      </button>
      <p className="n-hint">
        Keep this tab open and in front until it’s done. You can go on editing, but what you change
        now isn’t in {many ? 'these' : 'this'} {thing(now.pictures, many)}.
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
          {now.made.length > 0
            ? `Not all ${thing(now.pictures, true)} were made`
            : `The ${thing(now.pictures)} wasn’t made`}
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
          Your {now.count} {thing(now.pictures, true)} are ready
        </b>
        <p>
          They were sent to your downloads. Are some missing? Your browser may only let the first
          one through. Save them here:
        </p>
        <Refused />
        <Files made={now.made} />
        {now.made.some((each) => each.solid) && (
          <Solid files={now.made.filter((each) => each.solid).map((each) => each.file)} />
        )}
        {loud.length > 0 && (
          <p className="ed-warn">
            The sound distorts at {loud.map((each) => clock(each.loud!)).join(', ')} on the
            timeline, because it is too loud there. Turn something down and export again to fix it.
          </p>
        )}
      </div>
    );
  }
  const { file, size, loud, solid } = now.made[0]!;
  return (
    <div className="ed-export" role="status" aria-atomic={false}>
      <PutAway />
      <b>
        <CircleCheck aria-hidden className="i" size={18} />
        Your {thing(now.pictures)} is ready
      </b>
      <p>
        {file} ({readable(size)}) was sent to your downloads. Isn’t it there? Save it here.
      </p>
      <Refused />
      {solid && <Solid />}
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

/** Made to be see-through, while the recording still has a background of its own. */
function Solid({ files }: { files?: readonly string[] }) {
  return (
    <p className="ed-warn">
      Nothing is see-through in {files ? files.join(', ') : 'it'}, because the recording’s own
      background is still there. Select the video, switch on Remove background, and export again.
    </p>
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
  const can = useMakeable(doc)(quality);
  const cuts = mainClips(doc).length;
  const pages = pagesOf(doc).filter((page) => docEnd(page) > 0).length;
  const each =
    (state.apart === 'cuts' && cuts > 1) || (state.apart === 'pages' && doc.pages)
      ? state.apart
      : null;
  const apart = each !== null;
  const picture = session.asPicture;
  const webm = isClear(doc);
  const able = picture || can;
  // Only when the project, its name or the choice changes, not with every bit of progress.
  const parts = useMemo(
    () => session.parts,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [session, doc, state.name, state.apart, state.pictures],
  );
  const length = parts.reduce((sum, part) => sum + docEnd(part.doc), 0);
  const end = length;
  /** What the files have in common; null when the pages differ. */
  const own = (of: (doc: Doc) => string): string | null => {
    const all = new Set((parts.length ? parts.map((part) => part.doc) : [doc]).map(of));
    return all.size === 1 ? [...all][0]! : null;
  };
  const sizeText = (of: Doc): string => {
    const { w, h } = picture ? pictureSize(of) : pixels(frameOf(of), qualityOf(of).side);
    return `${w} × ${h}`;
  };
  const size = parts.reduce((sum, part) => sum + bytesOf(part.doc), 0);
  const running = state.exporting?.phase === 'running';
  const lacking = running ? [] : session.lacking;

  const press = async () => {
    // One picture is nothing for the graphics card.
    if (picture) return session.export();
    setLive('asking');
    const now = await session.isLive();
    setLive(now ? 'yes' : 'no');
    if (!now) session.export();
  };
  return (
    <>
      {!running && (
        <fieldset className="ed-choices ed-live">
          <legend>Make a</legend>
          <div>
            {(
              [
                [false, 'Video'],
                [true, 'Picture (PNG)'],
              ] as const
            ).map(([each, label]) => (
              <button
                key={label}
                type="button"
                className="n-pick"
                aria-pressed={picture === each}
                onClick={() => session.exportPictures(each)}
              >
                {label}
              </button>
            ))}
          </div>
        </fieldset>
      )}
      {(cuts > 1 || doc.pages) && !running && (
        <fieldset className="ed-choices ed-live">
          <legend>Export as</legend>
          <div>
            {(
              [
                [null, doc.pages ? 'Only this page' : picture ? 'One picture' : 'One whole video'],
                cuts > 1 && [
                  'cuts',
                  `${cuts} separate ${doc.pages ? 'cuts' : thing(picture, true)}`,
                ],
                doc.pages && ['pages', `Every page (${pages})`],
              ] as const
            ).map(
              (choice) =>
                choice && (
                  <button
                    key={choice[1]}
                    type="button"
                    className="n-pick"
                    aria-pressed={each === choice[0]}
                    onClick={() => session.exportApart(choice[0] as Apart)}
                  >
                    {choice[1]}
                  </button>
                ),
            )}
          </div>
          <p className="n-hint">{ABOUT(picture, Boolean(doc.pages))[each ?? 'whole']}</p>
        </fieldset>
      )}
      {!running && end > 0 && (
        <fieldset className="ed-choices ed-live">
          <legend>Background</legend>
          <div>
            {[false, true].map((clear) => {
              // Pages can differ: then neither is on yet.
              const on = parts.every((part) => isClear(part.doc) === clear);
              return (
                <button
                  key={String(clear)}
                  type="button"
                  className="n-pick"
                  aria-pressed={on}
                  onClick={() => !on && session.exportBack(clear)}
                >
                  {clear ? 'Transparent' : BACK_NAMES(filledBack(doc.layouts?.[doc.shape]))}
                </button>
              );
            })}
          </div>
        </fieldset>
      )}
      <dl className="ed-facts">
        {!picture && (
          <>
            <div>
              <dt>{apart ? 'Length together' : 'Length'}</dt>
              <dd className="num">{clock(length)}</dd>
            </div>
            <div>
              <dt>{apart ? 'Size together' : 'Size'}</dt>
              <dd className="num">{end ? `About ${readable(size)}` : '–'}</dd>
            </div>
          </>
        )}
        <div>
          <dt>Resolution</dt>
          <dd className="num">{own(sizeText) ?? 'Each its own'}</dd>
        </div>
        {picture ? (
          <div>
            <dt>Background</dt>
            <dd>{own((of) => (isClear(of) ? 'Transparent' : 'Filled')) ?? 'Each its own'}</dd>
          </div>
        ) : (
          <div>
            <dt>Frame rate</dt>
            <dd className="num">{own((of) => `${qualityOf(of).fps} fps`) ?? 'Each its own'}</dd>
          </div>
        )}
      </dl>
      {running ? (
        <Progress />
      ) : (
        <>
          {lacking.length > 0 && <Lacking files={lacking} />}
          <button
            type="button"
            className="n-btn n-btn-go"
            disabled={!end || lacking.length > 0 || !able || live !== 'no'}
            onClick={() => void press()}
          >
            <Download aria-hidden className="i" size={16} />
            {parts.length > 1
              ? `Export ${parts.length} ${thing(picture, true)}`
              : `Export ${thing(picture)}`}
          </button>
          <p className="n-hint">
            {!end
              ? `Put a video${picture ? ' or picture' : ''} on the timeline first.`
              : picture
                ? `${apart ? 'The PNGs download' : 'A PNG of what the preview shows now downloads'} to this computer.`
                : can
                  ? `The finished ${apart ? 'files download' : `${webm ? 'WebM' : 'MP4'} downloads`} to this computer. Change ${apart ? 'their' : 'its'} size under Quality.`
                  : 'This computer can’t make videos of this quality. Choose a lower one under Quality.'}
          </p>
          {webm && end > 0 && can && !picture && (
            <p className="n-hint">
              With the transparent background it’s a WebM file, and takes longer to make. OBS and
              this editor show it see-through. Many video players and other editors show black
              there, though it is transparent. For TikTok or YouTube, choose another background.
            </p>
          )}
          {apart && end > 0 && able && <Allow />}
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
