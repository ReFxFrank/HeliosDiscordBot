import {
  MC_UNKNOWN_TEXT,
  type McAction,
  type McArgs,
  type McEventInfo,
  type McEvents,
  type McHistoryItem,
  type McJob,
  type McRunningEvent,
  type McServerState,
  type McStatus,
} from './minecraft-control';

/** The Minecraft server page's words. Pure, so nothing can differ between the server and the browser. */

/** Shown wherever a number isn't known. Never a zero, never a guess. */
export const DASH = '–';

export const STATE_LABEL: Record<McServerState, string> = {
  running: 'Running',
  starting: 'Starting',
  stopping: 'Stopping',
  stopped: 'Off',
  unknown: 'Not sure',
};

export type McTone = 'neutral' | 'success' | 'warning' | 'danger' | 'info';

export const STATE_TONE: Record<McServerState, McTone> = {
  running: 'success',
  starting: 'info',
  stopping: 'warning',
  stopped: 'neutral',
  unknown: 'warning',
};

export const STATUS_LABEL: Record<McStatus, { text: string; tone: McTone }> = {
  queued: { text: 'Waiting', tone: 'info' },
  sent: { text: 'Sent', tone: 'info' },
  running: { text: 'Running', tone: 'info' },
  done: { text: 'Done', tone: 'success' },
  failed: { text: 'Failed', tone: 'danger' },
  refused: { text: 'Refused', tone: 'warning' },
  expired: { text: 'Not delivered', tone: 'warning' },
  unknown: { text: 'Not sure', tone: 'warning' },
};

const said = (text: unknown) => (text ? `: “${String(text)}”` : '');
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

export function minutesText(minutes: number): string {
  if (minutes >= 1440 && minutes % 1440 === 0) return count(minutes / 1440, 'day');
  if (minutes >= 60 && minutes % 60 === 0) return count(minutes / 60, 'hour');
  return count(minutes, 'minute');
}

/**
 * What was asked for: "Kick FrogFan: “Please take a break.”", "Restart in 5
 * minutes". Events are stored by id; `eventName` knows what they're called.
 */
export function describeCommand(
  action: McAction,
  args: McArgs,
  eventName: (id: string) => string = (id) => id,
): string {
  const name = String(args.name ?? 'a player');
  const delay = Number(args.delayMinutes);
  const when = delay > 0 ? ` in ${minutesText(delay)}` : ' right away';
  switch (action) {
    case 'announce':
      return `Announce${said(args.text)}`;
    case 'kick':
      return `Kick ${name}${said(args.reason)}`;
    case 'mute':
      return `Mute ${name} for ${minutesText(Number(args.minutes))}`;
    case 'unmute':
      return `Unmute ${name}`;
    case 'ban':
      return `Ban ${name}${said(args.reason)}`;
    case 'unban':
      return `Unban ${name}`;
    case 'backup':
      return 'Back up the world';
    case 'restart':
      return `Restart${when}`;
    case 'stop':
      return `Stop${when}`;
    case 'cancel':
      return 'Cancel the countdown';
    case 'start':
      return 'Start the server';
    case 'event_start': {
      const long = Number(args.minutes) > 0 ? ` for ${minutesText(Number(args.minutes))}` : '';
      return args.event === 'random'
        ? `Start a surprise event${long}`
        : `Start the event ${eventName(String(args.event))}${long}`;
    }
    case 'event_stop':
      return args.event === 'all'
        ? 'Stop all events'
        : `Stop the event ${eventName(String(args.event))}`;
    case 'event_auto':
      return `Turn automatic events ${args.on === true ? 'on' : 'off'}`;
    case 'console':
      // Never what was typed: the history has no console rows, and this must not be a way around that.
      return 'Console command';
  }
}

/** The line under a history entry: the agent's words, or ours when there's something to explain. */
export function commandNote(item: Pick<McHistoryItem, 'status' | 'message'>): string | null {
  if (item.message) {
    return item.status === 'unknown' ? `${item.message} ${MC_UNKNOWN_TEXT}` : item.message;
  }
  if (item.status === 'unknown') return MC_UNKNOWN_TEXT;
  if (item.status === 'expired') return 'The game server never got it, so it didn’t happen.';
  return null;
}

/**
 * What to say once a press got through. Usually it's on its way, but a press
 * repeated after a lost answer gets the first one's row, whatever became of it.
 */
export function sentText(status: McStatus): { ok: boolean; text: string } {
  switch (status) {
    case 'queued':
    case 'sent':
    case 'running':
      return { ok: true, text: 'Sent to the game server.' };
    case 'done':
      return { ok: true, text: 'The first try got through: it’s done.' };
    case 'expired':
      return { ok: false, text: 'The first try never reached the game server.' };
    case 'unknown':
      return { ok: false, text: 'We don’t know if the first try happened. Check the server.' };
    case 'failed':
    case 'refused':
      return { ok: false, text: 'The game server didn’t do it. The history says why.' };
  }
}

/** m:ss, and h:mm:ss from an hour. */
export function clockText(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const two = (n: number) => String(n).padStart(2, '0');
  const hours = Math.floor(s / 3600);
  const minutes = Math.floor(s / 60) % 60;
  return hours > 0 ? `${hours}:${two(minutes)}:${two(s % 60)}` : `${minutes}:${two(s % 60)}`;
}

const DOING: Record<McJob['action'], string> = {
  backup: 'Backing up the world',
  restart: 'Restarting',
  stop: 'Stopping',
  start: 'Starting',
};

/** The long action in progress, in a title and a line of explanation. */
export function jobText(job: McJob): { title: string; note: string } {
  const soon = 'It takes 2 to 7 minutes until people can join.';
  switch (job.step) {
    case 'countdown':
      return {
        title: job.action === 'stop' ? 'Stopping soon' : 'Restarting soon',
        note: 'Players see the countdown in the game.',
      };
    case 'saving':
      return { title: DOING[job.action], note: 'Saving the world first.' };
    case 'stopping':
      return {
        title: DOING[job.action],
        note:
          job.action === 'restart'
            ? `The server is shutting down. ${soon}`
            : 'The server is shutting down.',
      };
    case 'starting':
      return { title: 'Starting', note: soon };
    case 'backing_up':
      return { title: DOING.backup, note: 'About 5 minutes. Players can stay.' };
  }
}

/** "A", "A and B", "A, B and C". */
export function namesText(names: readonly string[]): string {
  if (names.length < 2) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

// ── Events ──────────────────────────────────────────────────────────────────

const EVENT_GROUPS = [
  { kind: 'bonus', title: 'Bonus time' },
  { kind: 'silly', title: 'Silly' },
  { kind: 'weather', title: 'Weather' },
  { kind: 'game', title: 'Games' },
  { kind: 'fight', title: 'Danger' },
] as const;

/** The events by kind, in a fixed order, with the kinds this page doesn't know at the end. */
export function groupEvents(
  list: readonly McEventInfo[],
): { title: string; events: McEventInfo[] }[] {
  const known: readonly string[] = EVENT_GROUPS.map((group) => group.kind);
  return [
    ...EVENT_GROUPS.map(({ kind, title }) => ({
      title: title as string,
      events: list.filter((event) => event.kind === kind),
    })),
    { title: 'Other', events: list.filter((event) => !known.includes(event.kind)) },
  ].filter((group) => group.events.length > 0);
}

/** How a running or announced event is doing, `passed` ms after the report about it arrived. */
export function runningText(event: McRunningEvent, passed: number): string {
  const by = event.by ? `started by ${event.by}` : 'started by itself';
  if (event.on) return `${clockText(event.leftMs - passed)} left, ${by}`;
  const long = minutesText(Math.max(1, Math.round(event.leftMs / 60_000)));
  return `Starts in ${clockText(event.startsInMs - passed)} and takes ${long}, ${by}`;
}

/** When the next automatic event comes, `passed` ms after the report about it arrived. */
export function nextEventText(events: McEvents, passed: number): string {
  if (!events.auto) return 'Events only start when somebody starts them.';
  if (events.running.length > 0) return 'Next automatic event: after this one';
  if (events.nextInMs === null) return 'Events start by themselves.';
  const left = events.nextInMs - passed;
  return left > 0
    ? `Next automatic event in about ${minutesText(Math.max(1, Math.round(left / 60_000)))}`
    : `Next automatic event: waits for ${count(events.minPlayers, 'player')}`;
}

const upTo = (value: number, digits: number) =>
  value.toLocaleString('en-US', { maximumFractionDigits: digits });
export const gb = (value: number | null): string =>
  value === null ? DASH : `${upTo(value, 1)} GB`;
export const mb = (value: number): string =>
  value >= 1000 ? `${upTo(value / 1000, 1)} GB` : `${upTo(value, 0)} MB`;
export const tpsText = (value: number | null): string => (value === null ? DASH : value.toFixed(1));
