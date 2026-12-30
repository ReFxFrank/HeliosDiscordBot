'use client';

import { useEffect, useState } from 'react';
import {
  BOSS_TIERS,
  BOSS_ZONE,
  bigBossClock,
  currentEvents,
  inWords,
  leftWords,
  nextBossTimes,
  type BossTier,
  type PublicEvents,
} from '../../../lib/minecraft-events';
import { formatClock } from '../../../lib/stream-schedule';
import { sameClock, useVisitorClock } from '../home/clock';

const POLL_MS = 30_000;
const TIER_NAMES: Record<BossTier, string> = {
  small: 'Small boss',
  medium: 'Medium boss',
  super: 'Super boss',
};

/** What runs now, asked for again while somebody has the page in front of them. */
function useLiveEvents(first: PublicEvents | null, poll: boolean): PublicEvents | null {
  const [events, setEvents] = useState(first);
  useEffect(() => {
    if (!poll) return;
    let gone = false;
    const ask = async () => {
      if (document.hidden) return;
      try {
        const answer = await fetch('/api/minecraft/events', { cache: 'no-store' });
        if (!answer.ok) return;
        const next = ((await answer.json()) as { events: PublicEvents | null }).events;
        if (!gone) setEvents(next);
      } catch {
        // One lost answer changes nothing: what was running still ends at its time.
      }
    };
    const timer = setInterval(() => void ask(), POLL_MS);
    const back = () => void ask();
    document.addEventListener('visibilitychange', back);
    return () => {
      gone = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', back);
    };
  }, [poll]);
  return events;
}

const JOIN = <code>/event join</code>;

export interface EventsNowProps {
  events: PublicEvents | null;
  serverNow: number;
  /** The page says that the server is offline. */
  offline: boolean;
  /** False keeps what `events` says (previews). */
  poll?: boolean;
}

/** The board: what is going on, and when the next bosses come. */
export function EventsNow({ events: first, serverNow, offline, poll = true }: EventsNowProps) {
  const { now, zone } = useVisitorClock(serverNow);
  const events = useLiveEvents(first, poll);
  const [current, ...others] = currentEvents(events, now);
  const down = offline && !events;
  const byHand = events !== null && !events.auto;
  const eastern = sameClock(now, BOSS_ZONE, zone);
  const next = BOSS_TIERS.map((tier) => ({ tier, at: nextBossTimes(tier, now)[0] ?? now }));
  const soonest = next.reduce((a, b) => (b.at < a.at ? b : a));
  const clock = (at: number) => (
    <time dateTime={new Date(at).toISOString()}>{formatClock(at, eastern ? BOSS_ZONE : zone)}</time>
  );

  return (
    <div className="mc-board">
      <div className="mc-board-now" data-live={current ? '' : undefined}>
        {current ? (
          <>
            <p className="mc-board-k">
              <span className="d-dot" aria-hidden="true" />
              {current.on ? 'Happening now' : 'Starting any moment'}
            </p>
            <p className="mc-board-t">{current.name}</p>
            <p>
              {current.about && `${current.about} `}
              {current.on ? `${capital(leftWords(current.endsAt - now))}.` : null}
              {!current.on && current.fight && <>Type {JOIN} now!</>}
            </p>
            {others.length > 0 && <p>Also on: {others.map((event) => event.name).join(', ')}.</p>}
          </>
        ) : down ? (
          <>
            <p className="mc-board-k">Quiet in the temple</p>
            <p className="mc-board-t">The server is offline</p>
            <p>The bosses are back as soon as it runs again.</p>
          </>
        ) : byHand ? (
          <>
            <p className="mc-board-k">Quiet in the temple</p>
            <p className="mc-board-t">No schedule right now</p>
            <p>
              Bosses and events don’t come by themselves at the moment. Froggo can still start one.
            </p>
          </>
        ) : (
          <>
            <p className="mc-board-k">Next up</p>
            <p className="mc-board-t">
              {TIER_NAMES[soonest.tier]} {inWords(soonest.at - now)}
            </p>
            <p>
              Bosses only come when somebody is playing, and on a busy server a few minutes late.
            </p>
          </>
        )}
      </div>
      {!down && !byHand && (
        <div className="mc-board-times">
          <table>
            <caption>Next bosses, {eastern ? 'US Eastern time' : 'in your time zone'}</caption>
            <tbody>
              {next.map(({ tier, at }) => (
                <tr key={tier}>
                  <th scope="row">{TIER_NAMES[tier]}</th>
                  <td>{clock(at)}</td>
                  <td>{inWords(at - now)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** "Every day at 7:00 AM and 7:00 PM ET", or the same in the visitor's own time. */
export function BossClock({
  tier,
  serverNow,
}: {
  tier: Exclude<BossTier, 'small'>;
  serverNow: number;
}) {
  const { now, zone } = useVisitorClock(serverNow);
  const eastern = sameClock(now, BOSS_ZONE, zone);
  const times = bigBossClock(tier, now).map((at) => formatClock(at, eastern ? BOSS_ZONE : zone));
  return (
    <>
      Every day at {times.join(' and ')} {eastern ? 'ET' : 'your time'}
    </>
  );
}
