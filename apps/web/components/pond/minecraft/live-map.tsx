'use client';

import { useState } from 'react';

/**
 * The server's live BlueMap in a frame, loaded only when it is scrolled near.
 * The buttons under it reload the map at a position of its own address format
 * (after somebody has flown off, that is the way back).
 */
export function LiveMap({
  title,
  views,
  embed,
}: {
  title: string;
  /** The first is where the map opens. */
  views: { label: string; url: string }[];
  /** False leaves the frame empty (a preview option). */
  embed: boolean;
}) {
  const [shown, setShown] = useState({ at: 0, turn: 0 });
  return (
    <>
      <div className="mc-map">
        <p className="mc-map-wait">
          Loading the live map… If it doesn’t show up, try “Open the full map”.
        </p>
        {embed && (
          <iframe
            key={shown.turn}
            src={views[shown.at]?.url}
            title={title}
            loading="lazy"
            referrerPolicy="strict-origin-when-cross-origin"
            sandbox="allow-scripts allow-same-origin allow-popups allow-pointer-lock"
            allowFullScreen
          />
        )}
      </div>
      <div className="mc-find">
        {views.map((view, at) => (
          <button
            key={view.url}
            type="button"
            data-press
            onClick={() => setShown({ at, turn: shown.turn + 1 })}
          >
            {view.label}
          </button>
        ))}
      </div>
    </>
  );
}
