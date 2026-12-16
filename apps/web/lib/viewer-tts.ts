import {
  ttsVoiceInfo,
  ttsWebRefundLabel,
  ttsWebVoices,
  type TwitchTtsVoice,
  type WebTtsRefusal,
} from '@refx/shared';
import { formatSeconds } from './viewer-rewards';

/**
 * The viewer site's TTS page (/c/<channel>/tts), worked out on the server for
 * whoever is looking: the voices they may pick, whether Send is offered (in
 * the order sendWebTts checks, so the page says what a send would answer),
 * what a send's answer reads like, and how their own messages are doing.
 * The server still decides on Send.
 *
 * Pure and client safe (the form is a client component).
 */

export interface TtsVoiceOption {
  id: TwitchTtsVoice;
  label: string;
  /** The streamer's main voice (listed first). */
  main: boolean;
}

/**
 * A voice as a viewer reads it, the same in the picker and the history:
 * "Brian (UK, male)" (the label without its " — …" note).
 */
export function ttsVoiceLabel(id: string): string {
  return ttsVoiceInfo(id)?.label.replace(/ — .*$/, '') ?? 'Voice';
}

/**
 * The voice a website message was (or will be) read in: the one the queue
 * really used once it's a message (another when the picked one couldn't be
 * used), else the one the viewer picked.
 */
export function ttsHistoryVoice(row: { voice: string; message: { voice?: string } | null }): string {
  return ttsVoiceLabel(row.message?.voice || row.voice);
}

/** The voices a viewer may pick, the main voice first, with readable names. */
export function ttsVoiceOptions(tts: {
  voice: TwitchTtsVoice;
  web: { voices: readonly TwitchTtsVoice[] };
}): TtsVoiceOption[] {
  return ttsWebVoices(tts).map((id) => ({
    id,
    label: ttsVoiceLabel(id),
    main: id === tts.voice,
  }));
}

export type TtsSendState =
  | { kind: 'send' }
  | { kind: 'signin' }
  | { kind: 'ignored' }
  | { kind: 'offline' }
  | { kind: 'waiting' }
  | { kind: 'queue_full' }
  | { kind: 'cooldown'; until: number }
  | { kind: 'short'; need: number };

/** Whether Send is offered right now, and if not why (sendWebTts's order). */
export function ttsSendState(input: {
  viewer: { balance: number; ignored: boolean; staff: boolean } | null;
  price: number;
  liveOnly: boolean;
  live: boolean;
  usage: { active: number; mine: number; lastAt: Date | null } | null;
  maxQueue: number;
  userCooldown: number;
  now: number;
}): TtsSendState {
  const { viewer, usage } = input;
  if (!viewer) return { kind: 'signin' };
  if (viewer.ignored) return { kind: 'ignored' };
  if (input.liveOnly && !input.live) return { kind: 'offline' };
  if (usage && usage.mine > 0) return { kind: 'waiting' };
  if (usage && usage.active >= input.maxQueue) return { kind: 'queue_full' };
  if (usage?.lastAt && !viewer.staff && input.userCooldown > 0) {
    const until = usage.lastAt.getTime() + input.userCooldown * 1000;
    if (until > input.now) return { kind: 'cooldown', until };
  }
  if (input.price > viewer.balance) return { kind: 'short', need: input.price - viewer.balance };
  return { kind: 'send' };
}

/** Why a website TTS didn't go through, besides sendWebTts's own reasons. */
export type ViewerTtsReason = WebTtsRefusal | 'signin' | 'rate_limited' | 'unavailable' | 'error';

/** What the viewer reads after pressing Send. Never the internals. */
export function ttsSendMessage(
  outcome:
    | { ok: true; price: number; currency: string; balance: number | null }
    | { ok: false; reason: ViewerTtsReason; currency: string; maxChars: number; retryAfterMs?: number },
): string {
  if (outcome.ok) {
    const paid =
      outcome.price > 0 ? ` for ${outcome.price.toLocaleString('en-US')} ${outcome.currency}` : ' for free';
    const balance =
      outcome.balance !== null
        ? ` You have ${outcome.balance.toLocaleString('en-US')} ${outcome.currency} left.`
        : '';
    const back = outcome.price > 0 ? ` If it isn’t read, you get your ${outcome.currency} back.` : '';
    return `Sent${paid}. The bot checks it, then it joins the TTS queue and chat hears about it.${balance}${back}`;
  }
  const { currency } = outcome;
  switch (outcome.reason) {
    case 'signin':
      return 'Sign in with Twitch to send a TTS.';
    case 'rate_limited':
      return 'That’s a lot of messages at once. Wait a minute and try again.';
    case 'offline':
      return 'TTS only works while the stream is live.';
    case 'empty':
      return 'Type a message first.';
    case 'too_long':
      return `That message is too long. Keep it to ${outcome.maxChars} characters.`;
    case 'voice':
      return 'That voice isn’t available any more. Pick another one.';
    case 'waiting':
      return 'You already have a message waiting to be read.';
    case 'queue_full':
      return 'The TTS queue is full. Try again soon.';
    case 'cooldown':
      return `You can send another TTS in ${formatSeconds((outcome.retryAfterMs ?? 0) / 1000)}.`;
    case 'short':
      return `You don’t have enough ${currency} for a TTS.`;
    case 'duplicate':
      return 'That message was already sent.';
    case 'error':
      return 'Your TTS didn’t go through. Nothing was charged.';
    default:
      // off, ignored, points_off, invalid_key, unavailable.
      return 'TTS can’t be sent here right now.';
  }
}

// ── The viewer's own messages ───────────────────────────────────────────────

export interface TtsHistoryStatus {
  label: string;
  tone: 'neutral' | 'accent' | 'warning';
  /** Why it wasn't read, when known. */
  note: string | null;
  /** Nothing more will happen to it (the page stops checking for news). */
  final: boolean;
}

/** How one of the viewer's website TTS messages reads in their list. */
export function ttsHistoryStatus(row: {
  status: 'CHECKING' | 'QUEUED' | 'REFUNDED';
  cost: number;
  refundReason: string | null;
  refundDetail: string | null;
  message: { status: string } | null;
}): TtsHistoryStatus {
  const notRead = (note: string | null): TtsHistoryStatus => ({
    label: row.cost > 0 ? 'Refunded' : 'Not read',
    tone: 'warning',
    note,
    final: true,
  });
  if (row.status === 'REFUNDED') return notRead(ttsWebRefundLabel(row.refundReason, row.refundDetail));
  if (row.status === 'CHECKING') return { label: 'Being checked', tone: 'neutral', note: null, final: false };
  switch (row.message?.status) {
    case 'pending':
      return { label: 'Waiting for a mod', tone: 'neutral', note: null, final: false };
    case 'queued':
      return { label: 'In the queue', tone: 'neutral', note: null, final: false };
    case 'playing':
      return { label: 'Playing now', tone: 'accent', note: null, final: false };
    case 'played':
      return { label: 'Played', tone: 'accent', note: null, final: true };
    case 'skipped':
      return notRead('skipped by a mod');
    case 'rejected':
      return notRead('not approved by a mod');
    case 'expired':
      return notRead('not played in time');
    case 'failed':
      return notRead('couldn’t be played');
    default:
      // Queued long ago and since tidied away.
      return { label: 'Sent', tone: 'accent', note: null, final: true };
  }
}

/** What the page says with no website TTS yet. */
export const TTS_HISTORY_EMPTY_TEXT = 'Nothing sent from here yet. Your website TTS messages show up here.';

/** How often an open page with a message still on its way checks for news. */
export const TTS_REFRESH_MS = 10_000;

// ── The dashboard's card ────────────────────────────────────────────────────

/**
 * What keeps the TTS page closed although its switch is on, for the
 * dashboard (null when nothing does). `tts` is the section being edited; the
 * rest is what's saved.
 */
export function ttsWebProblem(
  config: { channel: string | null; points: { enabled: boolean }; rewards: { viewerSite: boolean } },
  tts: { enabled: boolean },
): string | null {
  if (!config.channel) return 'Set your Twitch channel on the Overview page first.';
  if (!config.points.enabled) return 'Turn on Points: TTS on the website is paid with them.';
  if (!config.rewards.viewerSite) {
    return 'The viewer site is off. Turn it on in the Viewer site card on the Rewards page.';
  }
  if (!tts.enabled) return 'Text to speech is off (the switch at the top of this page).';
  return null;
}
