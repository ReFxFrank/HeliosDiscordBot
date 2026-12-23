import {
  MC_UNKNOWN_TEXT,
  type McAction,
  type McArgs,
  type McHistoryItem,
  type McJob,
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

/** What was asked for: "Kick FrogFan: “Please take a break.”", "Restart in 5 minutes". */
export function describeCommand(action: McAction, args: McArgs): string {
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

const upTo = (value: number, digits: number) =>
  value.toLocaleString('en-US', { maximumFractionDigits: digits });
export const gb = (value: number | null): string =>
  value === null ? DASH : `${upTo(value, 1)} GB`;
export const mb = (value: number): string =>
  value >= 1000 ? `${upTo(value / 1000, 1)} GB` : `${upTo(value, 0)} MB`;
export const tpsText = (value: number | null): string => (value === null ? DASH : value.toFixed(1));
