import type { CSSProperties } from 'react';
import type { EmoteGroup, PublicEmote } from '../../../lib/twitch-emotes';
import { Art } from '../art';
import { BigName } from '../big-name';
import { EmotesBoard, Hang } from './board';
import { EmotePic } from './emote-pic';
import './emotes.css';

/** Where the three stickers at the top sit: the first in the middle, in front. */
const FAN = [
  { name: 'fan-2', size: 224, delay: '0.3s', style: { left: 138, top: 8, rotate: '-1deg' } },
  { name: 'fan-1', size: 160, delay: '0.1s', style: { left: 6, top: 76, rotate: '-9deg' } },
  { name: 'fan-3', size: 160, delay: '0.2s', style: { left: 334, top: 72, rotate: '9deg' } },
];

function Fan({ emotes }: { emotes: PublicEmote[] }) {
  return (
    <div className="d-top-art fan" aria-hidden="true">
      {emotes.map((emote, i) => {
        const place = FAN[i];
        if (!place) return null;
        return (
          <span key={place.name} className={place.name} style={place.style}>
            <span data-in="pop" style={{ '--d': place.delay } as CSSProperties}>
              <span data-float="5" className="floating">
                <EmotePic emote={emote} size={place.size} large />
              </span>
            </span>
          </span>
        );
      })}
    </div>
  );
}

/** The emotes page on the froggo theme. */
export function EmotesView({ channel, groups }: { channel: string; groups: EmoteGroup[] }) {
  const first = groups.flatMap((g) => g.emotes).slice(0, FAN.length);
  const link = (
    <a
      href={`https://twitch.tv/${encodeURIComponent(channel)}`}
      target="_blank"
      rel="noopener noreferrer"
    >
      twitch.tv/{channel}
      <span className="sr"> (opens in a new tab)</span>
    </a>
  );

  return (
    <>
      <header className="d-top gingham e-top" data-water-zone="1">
        <div className="d-top-water">
          <canvas data-water="day" aria-hidden="true" />
        </div>
        <div className="d-wrap d-top-in">
          <div className="d-top-say">
            <BigName t="Emotes" />
            <p className="d-lead">
              {first.length > 0 ? (
                <>Peel one off and its name is copied, ready to paste at {link}.</>
              ) : (
                <>The emotes of {link}.</>
              )}
            </p>
          </div>
          {first.length > 0 && <Fan emotes={first} />}
        </div>
      </header>
      {first.length > 0 ? (
        <EmotesBoard groups={groups} />
      ) : (
        <div className="x-table">
          <div className="d-wrap">
            <section className="sheet" aria-label="The emotes">
              <Hang />
              <div className="none is-empty">
                <Art n="frog" mood="sleep" w={150} />
                <p>No emotes to show right now. Twitch may be busy; try again in a minute.</p>
              </div>
            </section>
          </div>
        </div>
      )}
    </>
  );
}
