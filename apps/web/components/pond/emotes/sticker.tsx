'use client';

import { memo, useState } from 'react';
import type { PublicEmote } from '../../../lib/twitch-emotes';
import { EmotePic } from './emote-pic';

const TILT = [-3, 2, -2, 3, -1, 2.5, -2.5];

/**
 * One emote on the sheet. The back of the sticker and the mark it leaves are
 * only drawn once it has been pointed at, so a sheet of hundreds stays light;
 * the corner itself curls in CSS.
 */
export const Sticker = memo(function Sticker({
  emote,
  id,
  index,
  big,
  copied,
  onPeel,
}: {
  emote: PublicEmote;
  id: string;
  index: number;
  /** Twitch's own are drawn large. */
  big: boolean;
  copied: boolean;
  onPeel: (emote: PublicEmote, id: string, from: HTMLElement) => void;
}) {
  const [armed, setArmed] = useState(false);
  const size = big ? 112 : 68;
  // A long name may break where its words change case.
  const label = emote.name.replace(/([a-z])([A-Z])/g, '$1\u200b$2');

  return (
    <button
      type="button"
      className={big ? 'stick' : 'stick stick-sm'}
      data-flip-id={id}
      title={`Copy ${emote.name}`}
      aria-label={`Copy ${emote.name}`}
      onPointerEnter={() => setArmed(true)}
      onFocus={() => setArmed(true)}
      onClick={(e) => onPeel(emote, id, e.currentTarget)}
    >
      <span className="art-box" style={{ rotate: `${TILT[index % TILT.length]}deg` }}>
        {armed && <img className="hole" src={emote.url} alt="" />}
        <span className="peel">
          <EmotePic className="front" emote={emote} size={size} large={big} />
          {armed && <img className="flap" src={emote.url} alt="" />}
        </span>
      </span>
      <span className="nm" data-on={copied}>
        {copied ? 'Copied!' : label}
      </span>
    </button>
  );
});
