'use client';

import { Moon } from 'lucide-react';
import {
  formatClock,
  nextStream,
  zoneLabel,
  type ScheduleRowInput,
  type StreamSlot,
} from '../../../lib/stream-schedule';
import { sameClock, useVisitorClock } from './clock';
import { untilParts } from './words';

/** What the hero says while she isn't live: when the next stream is, in the visitor's own time. */

export interface NextStreamProps {
  rows: ScheduleRowInput[];
  zone: string;
  durationHours: number;
  serverNow: number;
  /** Twitch said "offline" (false: it couldn't be asked, so a stream due now may well be on). */
  liveKnown: boolean;
}

function useNextStream({ rows, zone, durationHours, serverNow, liveKnown }: NextStreamProps) {
  const clock = useVisitorClock(serverNow);
  const slot = nextStream(rows, zone, clock.now, durationHours, !liveKnown);
  return { slot, now: clock.now, visitor: clock.zone };
}

/** "Monday, 8:00 PM ET", or in another time zone "Tuesday, 1:00 AM your time". */
function When({
  slot,
  zone,
  visitor,
}: {
  slot: StreamSlot;
  zone: string;
  visitor: string | undefined;
}) {
  const hers = sameClock(slot.start, zone, visitor);
  const shown = hers ? zone : visitor;
  return (
    <time dateTime={new Date(slot.start).toISOString()}>
      {formatClock(slot.start, shown, 'long').replace(' ', ', ')}{' '}
      {hers ? zoneLabel(zone, slot.start) : 'your time'}
    </time>
  );
}

/** The line under the tagline. */
export function NextStreamLine(props: NextStreamProps) {
  const { slot, now, visitor } = useNextStream(props);
  const due = slot !== null && slot.start <= now;
  if (!slot && !props.liveKnown) return null;
  return (
    <div className="hero-live" data-in="rise">
      <span className="d-chip d-chip-blush">
        {!due && <Moon aria-hidden className="i" size={17} />}
        {due ? 'Stream time' : props.liveKnown ? 'Napping' : 'Next stream'}
      </span>
      {slot && (
        <span>
          {due ? (
            <>
              On the schedule for{' '}
              <b>
                <When slot={slot} zone={props.zone} visitor={visitor} />
              </b>
              . Check Twitch to see if it’s up.
            </>
          ) : (
            <>
              {props.liveKnown && 'Next stream: '}
              <b>
                <When slot={slot} zone={props.zone} visitor={visitor} />
              </b>
            </>
          )}
        </span>
      )}
    </div>
  );
}

/** The countdown on the television, beside the sleeping frog. */
export function BackIn(props: NextStreamProps) {
  const { slot, now, visitor } = useNextStream(props);
  if (!slot || slot.start <= now) {
    return (
      <span className="tv-say">
        <span>{slot ? 'It’s stream time' : 'Back in the pond soon'}</span>
      </span>
    );
  }
  return (
    <span className="tv-say">
      <span>Back in the pond in</span>
      <span className="clock">
        {untilParts(slot.start - now).map(({ n, unit }) => (
          <span key={unit}>
            <b className="num">{n}</b>
            {unit}
          </span>
        ))}
      </span>
      <span>
        <When slot={slot} zone={props.zone} visitor={visitor} />
      </span>
    </span>
  );
}
