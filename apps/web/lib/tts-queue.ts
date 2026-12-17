import { BRAND, type TwitchRewardRoles } from '@refx/shared';
import { ttsVoiceLabel } from './viewer-tts';

/**
 * The mods' TTS queue on the viewer site (/c/<channel>/tts/queue, the
 * homepage channel's /tts/queue): who may use it, what a row shows and what
 * an approve or reject answers. Pure and client safe; the server side is in
 * viewer-tts-queue.ts and viewer-tts-queue-actions.ts.
 */

/** How often an open, visible queue page re-renders itself to show new messages. */
export const TTS_QUEUE_POLL_MS = 4_000;
/**
 * How often a signed-in visitor who isn't let in (not a mod, mods can't be
 * checked, or the page asked them to slow down) is checked again, so a new
 * mod gets in without reloading. Twitch not answering retries at the poll rate.
 */
export const TTS_QUEUE_RECHECK_MS = 15_000;
/** How long a message that just arrived stays highlighted. */
export const TTS_QUEUE_NEW_MS = 8_000;
/** Most waiting messages listed at once (more than any queue limit allows). */
export const TTS_QUEUE_PENDING_MAX = 60;
/** Approved messages shown under "Playing and up next". */
export const TTS_QUEUE_UP_NEXT_MAX = 5;
/** Previews per visitor (IP) per minute: far more than anyone listens to. */
export const TTS_PREVIEWS_PER_MINUTE = 60;

/** Where the queue page plays a waiting message from (mods only; see its route). */
export function ttsQueueAudioPath(guildId: string, id: string): string {
  return `/api/viewer/tts-queue/${encodeURIComponent(guildId)}/audio/${encodeURIComponent(id)}`;
}

/**
 * The mods' TTS queue (/c/<channel>/tts/queue) is open whenever TTS is on
 * with a channel and the viewer site is switched on (its sign-in is the
 * site's): messages from chat, channel points or bits wait for approval too,
 * so it doesn't need the website TTS option, Points or a web reward. Here
 * (client safe) so the dashboard only hands out the link when it opens;
 * viewer-site.ts gates the page with it.
 */
export function ttsQueueOpen(config: {
  channel: string | null;
  rewards: { viewerSite: boolean };
  tts: { enabled: boolean };
}): boolean {
  return Boolean(config.channel) && config.rewards.viewerSite && config.tts.enabled;
}

/**
 * Whether the broadcaster's token can tell who the channel's mods are:
 * 'missing' = no broadcaster connected to this server; 'reconnect' =
 * connected without moderation:read (or channel:manage:moderators). Only the
 * broadcaster themself can be recognised without it.
 */
export type TtsModCheck = 'ok' | 'reconnect' | 'missing';

const MOD_SCOPES = ['moderation:read', 'channel:manage:moderators'];

export function ttsModCheckFor(scopes: readonly string[] | null): TtsModCheck {
  if (!scopes) return 'missing';
  return scopes.some((scope) => MOD_SCOPES.includes(scope)) ? 'ok' : 'reconnect';
}

/**
 * What a visitor gets on the queue page:
 * - signin: nobody signed in;
 * - staff: the broadcaster or a current mod (the queue and its buttons);
 * - no-mod-check: signed in, not the broadcaster, and mods can't be checked
 *   (the token is missing or lacks the scope), so only the broadcaster gets in;
 * - unchecked: signed in, but Twitch didn't answer whether they're a mod
 *   this time (slow, down, or the token couldn't be refreshed). Not let in,
 *   but the page keeps trying by itself;
 * - denied: signed in but not a mod. No queue data for any of these.
 */
export type TtsQueueAccess =
  | { kind: 'signin' }
  | { kind: 'staff'; role: 'broadcaster' | 'moderator' }
  | { kind: 'no-mod-check'; check: Exclude<TtsModCheck, 'ok'> }
  | { kind: 'unchecked' }
  | { kind: 'denied' };

export function ttsQueueAccess(input: {
  signedIn: boolean;
  /** Null when Twitch didn't answer (never a reason to let anyone in). */
  roles: TwitchRewardRoles | null;
  modCheck: TtsModCheck;
}): TtsQueueAccess {
  if (!input.signedIn) return { kind: 'signin' };
  if (input.roles?.broadcaster) return { kind: 'staff', role: 'broadcaster' };
  // A moderator answer only ever comes from Twitch with the right scope.
  if (input.roles?.moderator && input.modCheck === 'ok') return { kind: 'staff', role: 'moderator' };
  if (input.modCheck !== 'ok') return { kind: 'no-mod-check', check: input.modCheck };
  if (!input.roles) return { kind: 'unchecked' };
  return { kind: 'denied' };
}

/** Signed in but not (yet) let in: the page keeps checking by itself for these. */
export const ttsQueueRechecks = (access: TtsQueueAccess): boolean =>
  access.kind === 'unchecked' || access.kind === 'denied' || access.kind === 'no-mod-check';

/**
 * How often a page that didn't let this visitor in asks again by itself, or
 * null when it doesn't: at the poll rate while Twitch isn't answering, slower
 * for someone who simply isn't a mod (yet) or while mods can't be checked.
 * Shared by the queue page and the mods' hub, so both keep the same pace.
 */
export function ttsQueueRecheckMs(access: TtsQueueAccess): number | null {
  if (!ttsQueueRechecks(access)) return null;
  return access.kind === 'unchecked' ? TTS_QUEUE_POLL_MS : TTS_QUEUE_RECHECK_MS;
}

/**
 * The note for a signed-in visitor that a mods' page can't let in because of
 * Twitch rather than who they are: Twitch didn't answer this time, or the
 * streamer's token can't tell who the mods are. The same words on the queue
 * page and the mods' hub; `what` names what only the streamer can use until
 * it's fixed ("this page", "the mod tools"). Signed-out and not-a-mod notes
 * differ per page, so each page writes its own.
 */
export function ttsAccessCheckNote(
  access: Extract<TtsQueueAccess, { kind: 'unchecked' | 'no-mod-check' }>,
  what: string,
): { title: string; body: string } {
  if (access.kind === 'unchecked') {
    return {
      title: 'Checking with Twitch…',
      body: 'Twitch didn’t answer whether you’re a mod just now. This page tries again by itself every few seconds.',
    };
  }
  return access.check === 'reconnect'
    ? {
        title: 'Mods can’t be checked yet',
        body: `The streamer needs to reconnect their Twitch account on the ${BRAND.name} dashboard so mods can be recognised here. Until then only the streamer can use ${what}.`,
      }
    : {
        title: 'Mods can’t be checked yet',
        body: `The channel’s Twitch account isn’t connected to ${BRAND.name}, so nobody can be checked here. The streamer can connect it on the dashboard.`,
      };
}

export const isTtsQueueStaff =(access: TtsQueueAccess): access is Extract<TtsQueueAccess, { kind: 'staff' }> =>
  access.kind === 'staff';

/** Where a message came from, as a mod reads it. */
const SOURCE_LABELS: Record<string, string> = {
  command: 'Chat !tts',
  web: 'Website',
  reward: 'Channel points',
  bits: 'Bits',
  resub: 'Resub message',
  test: 'Dashboard test',
};

export function ttsQueueSourceLabel(source: string): string {
  return SOURCE_LABELS[source] ?? 'Other';
}

/**
 * What goes back to the viewer if a message is rejected or expires, the way
 * the bot settles it (ttsSettlement): loyalty points it cost ('points'), a
 * channel point redemption it cancels ('channel-points'), nothing for Bits
 * ('bits': cheers can't be refunded), nothing for free ones ('none': a free
 * !tts, a resub message, a dashboard test).
 */
export type TtsQueueRefund = 'points' | 'channel-points' | 'bits' | 'none';

export function ttsQueueRefund(row: {
  source: string;
  cost: number;
  redemptionId: string | null;
  rewardId: string | null;
}): TtsQueueRefund {
  if (row.cost > 0) return 'points';
  if (row.redemptionId && row.rewardId) return 'channel-points';
  if (row.source === 'bits') return 'bits';
  return 'none';
}

/** Under this long left, approving warns that it may still expire. */
export const TTS_QUEUE_EXPIRES_SOON_MS = 60_000;

/** One message on the queue page (plain data, sent to the client component). */
export interface TtsQueueItem {
  id: string;
  status: string;
  sourceLabel: string;
  userName: string;
  userLogin: string;
  /** Exactly what is read out (after "<name> says:" when that's on). */
  text: string;
  voiceLabel: string;
  durationMs: number;
  /** "2m ago". */
  ago: string;
  /**
   * "expires in 8m": waiting and approved messages alike (the bot expires
   * anything that hasn't played in time); null once it's playing.
   */
  expires: string | null;
  /** Less than a minute left before it expires. */
  expiresSoon: boolean;
  /** What a reject (or expiry) hands back. */
  refund: TtsQueueRefund;
}

/** "4m 30s", "45s", "under a second": how long something takes, for people. */
function spell(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  return minutes < 10 && seconds % 60 ? `${minutes}m ${seconds % 60}s` : `${minutes}m`;
}

/** "2m ago", "just now". */
export function ttsQueueAgo(createdAt: number, now: number): string {
  const ms = now - createdAt;
  return ms < 10_000 ? 'just now' : `${spell(ms)} ago`;
}

/** How long until the bot expires a message: maxAgeMinutes after it was sent, approved or not. */
export const ttsQueueTimeLeft = (createdAt: number, maxAgeMinutes: number, now: number): number =>
  createdAt + maxAgeMinutes * 60_000 - now;

/**
 * When a message expires (and is refunded) unless it has played by then:
 * the bot expires messages maxAgeMinutes after they were sent, approved or
 * not (approving doesn't restart the clock).
 */
export function ttsQueueExpires(createdAt: number, maxAgeMinutes: number, now: number): string {
  const left = ttsQueueTimeLeft(createdAt, maxAgeMinutes, now);
  return left <= 5_000 ? 'expiring now' : `expires in ${spell(left)}`;
}

export function ttsQueueItem(
  row: {
    id: string;
    status: string;
    source: string;
    userName: string;
    userLogin: string;
    text: string;
    voice: string;
    durationMs: number;
    createdAt: Date;
    cost?: number;
    redemptionId?: string | null;
    rewardId?: string | null;
  },
  maxAgeMinutes: number,
  now: number,
): TtsQueueItem {
  const created = row.createdAt.getTime();
  // Only waiting and approved messages can still expire; one playing can't.
  const counting = row.status === 'pending' || row.status === 'queued';
  return {
    id: row.id,
    status: row.status,
    sourceLabel: ttsQueueSourceLabel(row.source),
    userName: row.userName || row.userLogin,
    userLogin: row.userLogin,
    text: row.text,
    voiceLabel: ttsVoiceLabel(row.voice),
    durationMs: row.durationMs,
    ago: ttsQueueAgo(created, now),
    expires: counting ? ttsQueueExpires(created, maxAgeMinutes, now) : null,
    expiresSoon: counting && ttsQueueTimeLeft(created, maxAgeMinutes, now) < TTS_QUEUE_EXPIRES_SOON_MS,
    refund: ttsQueueRefund({
      source: row.source,
      cost: row.cost ?? 0,
      redemptionId: row.redemptionId ?? null,
      rewardId: row.rewardId ?? null,
    }),
  };
}

/** Why an approve or reject from the queue page didn't happen. */
export type TtsReviewReason =
  | 'unavailable'
  | 'signin'
  | 'rate_limited'
  | 'forbidden'
  | 'gone'
  | 'handled'
  | 'unchecked'
  | 'error';

export interface TtsReviewOutcome {
  ok: boolean;
  message: string;
  reason?: TtsReviewReason;
}

/** What a reject hands back, in words (see TtsQueueRefund). */
const REJECTED: Record<TtsQueueRefund | 'unknown', string> = {
  points: 'Rejected. The viewer gets their points back.',
  'channel-points': 'Rejected. Their channel points are refunded.',
  bits: 'Rejected. Bits can’t be refunded.',
  none: 'Rejected. It was free, so there’s nothing to refund.',
  unknown: 'Rejected. Anything paid with points is refunded.',
};

/**
 * What the mod reads after a click. `refund` and `expiresSoon` come from the
 * row the mod clicked (the page knows them); without them the answer stays
 * neutral.
 */
export function ttsReviewMessage(
  result:
    | { ok: true; decision: 'approve' | 'reject'; refund?: TtsQueueRefund; expiresSoon?: boolean }
    | { ok: false; reason: TtsReviewReason },
): string {
  if (result.ok) {
    if (result.decision === 'approve') {
      return result.expiresSoon
        ? 'Approved, but it expires in under a minute if it hasn’t played by then.'
        : 'Approved. It plays in order.';
    }
    return REJECTED[result.refund ?? 'unknown'];
  }
  switch (result.reason) {
    case 'unchecked':
      return 'Twitch didn’t answer whether you’re a mod. Try again in a moment.';
    case 'signin':
      return 'Sign in with Twitch again first.';
    case 'rate_limited':
      return 'That’s a lot of clicks. Wait a few seconds and try again.';
    case 'forbidden':
      return 'Only the channel’s mods can do that.';
    case 'gone':
    case 'handled':
      return 'Already handled (another mod, or it expired).';
    case 'unavailable':
      return 'The TTS queue isn’t open right now.';
    default:
      return 'Something went wrong. Try again in a moment.';
  }
}
