import { isFresh, type McSnapshot } from './minecraft-control';
import { inTime, readMcState, type McStore } from './minecraft-control-state';
import { minecraftEvent, type PublicEvents } from './minecraft-events';

/**
 * What runs on the game server right now, for the public /minecraft page.
 * Server only.
 *
 * It comes from the report the game server's helper leaves for the dashboard,
 * and that holds things nobody outside may see (who started an event, players'
 * ids, memory, backups). So nothing is passed on: `toPublicEvents` builds the
 * public answer field by field. Looking at the public page must not count as
 * an admin watching the dashboard either, so this never marks anything.
 */

/** An answer is shared this long, so any number of visitors is one read. */
export const PUBLIC_EVENTS_CACHE_MS = 5_000;
/** Longest the page waits for it. */
export const PUBLIC_EVENTS_TIMEOUT_MS = 800;

/** Null when nothing is known about now: no fresh report, the game isn't running, or it has no events. */
export function toPublicEvents(snapshot: McSnapshot | null, now: number): PublicEvents | null {
  if (!isFresh(snapshot, now) || snapshot.server.state !== 'running' || !snapshot.events) {
    return null;
  }
  const { auto, running, list } = snapshot.events;
  return {
    auto,
    running: running.flatMap((event) => {
      const listed = list.find((info) => info.id === event.id);
      const ours = minecraftEvent(event.id);
      const name = ours?.name ?? event.name;
      if (!name) return [];
      const startsAt = snapshot.at + (event.on ? 0 : event.startsInMs);
      return [
        {
          id: event.id,
          name,
          about: ours?.about ?? listed?.about ?? '',
          fight: listed?.kind === 'fight',
          on: event.on,
          startsAt,
          endsAt: startsAt + event.leftMs,
        },
      ];
    }),
  };
}

let cached: { at: number; value: PublicEvents | null } | null = null;
let flight: Promise<PublicEvents | null> | null = null;

/** The public answer. Never throws, and never takes longer than PUBLIC_EVENTS_TIMEOUT_MS. */
export async function loadPublicEvents(store: () => McStore): Promise<PublicEvents | null> {
  if (cached && Math.abs(Date.now() - cached.at) < PUBLIC_EVENTS_CACHE_MS) return cached.value;
  flight ??= (async () => {
    let value: PublicEvents | null = null;
    try {
      const { snapshot } = await inTime(
        readMcState(store()),
        PUBLIC_EVENTS_TIMEOUT_MS,
        () => new Error('events took too long'),
      );
      value = toPublicEvents(snapshot, Date.now());
    } catch {
      // Redis is away: the page then shows the schedule without what runs now.
    }
    cached = { at: Date.now(), value };
    return value;
  })().finally(() => {
    flight = null;
  });
  return flight;
}

/** Forget the shared answer (tests). */
export function resetPublicEvents(): void {
  cached = null;
  flight = null;
}
