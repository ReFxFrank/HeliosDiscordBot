import type { CSSProperties } from 'react';
import { FROG_COPIES_PER_SHINY, frogTag } from '@refx/shared';
import { FROG_RARITY_LOOK } from '../../../lib/frog-box';
import {
  frogAltText,
  frogHeldText,
  type FrogBook,
  type FrogEntry,
  type FrogGroup,
} from '../../../lib/frog-page';
import { FrogArt, FrogSilhouette } from '../../twitch/frogs/frog-art';
import { FrogClockProvider } from '../../twitch/frogs/motion';
import './frog-shelves.css';

/**
 * Every frog, a shelf for each rarity. Both looks of the page use it (the pond
 * and the plain theme). The drawings stand still: two dozen moving ones are
 * too much for a phone, and the frog box's own motion ignores "reduce motion"
 * on purpose (motion.tsx), which is right on stream and wrong here.
 */
export function FrogShelves({ book }: { book: FrogBook }) {
  return (
    <FrogClockProvider still>
      <div className="fs">
        {book.groups.map((group) => (
          <Shelf key={group.rarity} group={group} signedIn={book.signedIn} />
        ))}
      </div>
    </FrogClockProvider>
  );
}

const PETALS = [0, 72, 144, 216, 288];

/** One blossom per step of rarity, as on stream, so it never depends on the colour. */
function Blossoms({ count }: { count: number }) {
  return (
    <svg viewBox={`0 0 ${count * 34} 36`} height="22" aria-hidden focusable="false">
      {Array.from({ length: count }, (_, i) => (
        <g key={i} transform={`translate(${17 + i * 34} 18)`}>
          {PETALS.map((turn) => (
            <ellipse key={turn} cy="-8.6" rx="6" ry="7.2" transform={`rotate(${turn})`} />
          ))}
          <circle r="5" />
        </g>
      ))}
    </svg>
  );
}

function Shelf({ group, signedIn }: { group: FrogGroup; signedIn: boolean }) {
  const look = FROG_RARITY_LOOK[group.rarity];
  const id = `frogs-${group.rarity}`;
  return (
    <section
      className="fs-shelf"
      aria-labelledby={id}
      style={{ '--main': look.main, '--disc': look.disc, '--rays': look.rays } as CSSProperties}
    >
      <div className="fs-head">
        <h2 id={id}>
          {group.label}
          <Blossoms count={look.pips} />
        </h2>
        <p>
          <b>{group.odds}%</b> of boxes
          {signedIn && (
            <>
              {' · '}
              {group.owned} of {group.frogs.length} found
            </>
          )}
        </p>
      </div>
      <ul className="fs-frogs">
        {group.frogs.map((frog) => (
          <li key={frog.id} data-state={frog.state} data-shiny={frog.shinies > 0 || undefined}>
            <Picture frog={frog} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** One frog on its disc. Read out as one picture with everything in its name. */
function Picture({ frog }: { frog: FrogEntry }) {
  const missing = frog.state === 'missing';
  return (
    <div className="fs-frog" role="img" aria-label={frogAltText(frog)}>
      <span className="fs-disc">
        <span className="fs-art">
          {missing ? (
            <FrogSilhouette id={frog.id} colour="#cdb48e" />
          ) : (
            <FrogArt id={frog.id} shiny={frog.shinies > 0} />
          )}
        </span>
        <span className="fs-id">{frogTag(frog.id)}</span>
        {frog.shinies > 0 && (
          <span className="fs-shiny">
            Shiny{frog.shinies > 1 && ` ×${frog.shinies.toLocaleString('en-US')}`}
          </span>
        )}
      </span>
      <span className="fs-name">{frog.name}</span>
      {missing && <span className="fs-held">Not found yet</span>}
      {frog.state === 'owned' && (
        <>
          <span className="fs-held">{frogHeldText(frog)}</span>
          {/* How far along the next Shiny is. */}
          <span className="fs-pips">
            {Array.from({ length: FROG_COPIES_PER_SHINY }, (_, i) => (
              <i key={i} data-on={i < frog.copies || undefined} />
            ))}
          </span>
        </>
      )}
      {frog.retired && <span className="fs-held">No longer in boxes</span>}
    </div>
  );
}
