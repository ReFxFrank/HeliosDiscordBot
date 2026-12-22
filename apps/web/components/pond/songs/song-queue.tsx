import { BigName } from '../big-name';
import { PublicShell, type PondSite } from '../public-shell';
import { SongBoard, type PondSong } from './song-board';

/** The public song queue in the froggo look: the frame, the words, and the board. */
export function SongQueue({
  site,
  playing,
  queue,
  requests,
}: {
  site: PondSite;
  playing: PondSong | null;
  queue: PondSong[];
  /** The server's song request settings, for how (and whether) to ask. */
  requests: { enabled: boolean; liveOnly: boolean };
}) {
  const when = requests.liveOnly ? ' while the stream is live' : '';
  const how = requests.enabled
    ? `Request a song with !sr in chat${when}.`
    : 'Song requests are turned off right now.';
  return (
    <PublicShell site={site} className="pg-songs">
      <SongBoard
        playing={playing}
        queue={queue}
        heading={
          <div className="q-head" key="head">
            <BigName t="Song queue" className="q-name" />
            <p className="d-lead">{how}</p>
          </div>
        }
        ask={
          requests.enabled ? (
            <aside className="ask" key="ask" aria-labelledby="ask-t">
              <h2 className="d-h3" id="ask-t">
                Want yours in here?
              </h2>
              <p>
                Type <code>!sr</code> and a song in chat{when}.
              </p>
            </aside>
          ) : undefined
        }
        emptyText={requests.enabled ? `The queue is empty. ${how}` : 'The queue is empty.'}
      />
    </PublicShell>
  );
}
