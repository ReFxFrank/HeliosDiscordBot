import {
  TWITCH_REWARD_INPUT_MAX,
  rewardPrice,
  type RewardRedeemRefusal,
  type TwitchReward,
  type TwitchRewardPricing,
  type TwitchRewardRoles,
} from '@refx/shared';

/**
 * The viewer site's catalogue, worked out on the server for whoever is
 * looking: each reward's price for them (role pricing), its badges and what
 * its button says. The checks run in the same order as redeemReward, so the
 * button says what a redeem would answer; the server still decides on
 * Redeem (a stale page only shows a button the server then refuses).
 *
 * Pure and client safe (the cards are passed to a client component).
 */

export interface RewardUsageView {
  lastAt: Date | null;
  userLastAt: Date | null;
  streamCount: number;
  userStreamCount: number;
}

export type RewardButton =
  | { kind: 'redeem' }
  | { kind: 'signin' }
  /** Signed in with a login on the Points page's ignored list (other bots): it can't redeem. */
  | { kind: 'ignored' }
  /** Not enough points: `need` more. */
  | { kind: 'short'; need: number }
  /** Waiting for a cooldown, until this time (epoch ms). */
  | { kind: 'cooldown'; until: number; mine: boolean }
  | { kind: 'live_only' }
  | { kind: 'offline_only' }
  | { kind: 'sold_out'; mine: boolean };

export interface RewardBadge {
  label: string;
  tone: 'neutral' | 'accent' | 'warning';
}

export interface RewardCard {
  id: string;
  title: string;
  description: string;
  command: string;
  input: TwitchReward['input'];
  inputHint: string;
  inputMax: number;
  /** The base cost. */
  cost: number;
  /** What this viewer pays (the base cost when nobody is signed in). */
  price: number;
  badges: RewardBadge[];
  button: RewardButton;
}

/** Whether a login is on the Points page's ignored list (the same test redeemReward makes). */
export function loginIgnored(ignored: readonly string[], login: string): boolean {
  return ignored.includes(login.toLowerCase());
}

/** The catalogue cards, in the dashboard's order. */
export function rewardCards(input: {
  rewards: readonly TwitchReward[];
  pricing: TwitchRewardPricing;
  /** Null when nobody is signed in. `ignored`: the login is on the Points page's ignored list. */
  viewer: { balance: number; roles: TwitchRewardRoles; ignored?: boolean } | null;
  live: boolean;
  usage: Map<string, RewardUsageView>;
  now: number;
}): RewardCard[] {
  const { viewer, live, now } = input;
  return input.rewards.map((reward) => {
    const usage = input.usage.get(reward.id) ?? {
      lastAt: null,
      userLastAt: null,
      streamCount: 0,
      userStreamCount: 0,
    };
    const price = viewer ? rewardPrice(reward, input.pricing, viewer.roles) : reward.cost;
    const staff = Boolean(viewer && (viewer.roles.broadcaster || viewer.roles.moderator));
    const scope = live ? 'this stream' : 'until the next stream';

    const badges: RewardBadge[] = [];
    if (reward.whenLive && !reward.whenOffline) badges.push({ label: 'Live only', tone: 'neutral' });
    if (!reward.whenLive && reward.whenOffline) badges.push({ label: 'Offline only', tone: 'neutral' });
    if (reward.perStream > 0) {
      const left = Math.max(0, reward.perStream - usage.streamCount);
      badges.push({
        label: left > 0 ? `${left.toLocaleString('en-US')} left ${scope}` : `Sold out ${scope}`,
        tone: left > 0 ? 'neutral' : 'warning',
      });
    }
    if (reward.perUserPerStream > 0) {
      const left = Math.max(0, reward.perUserPerStream - usage.userStreamCount);
      badges.push({
        label: viewer
          ? `You: ${left} of ${reward.perUserPerStream} left ${scope}`
          : `${reward.perUserPerStream} per viewer per stream`,
        tone: viewer && left === 0 ? 'warning' : 'neutral',
      });
    }
    if (reward.cooldown > 0) badges.push({ label: `Cooldown ${formatSeconds(reward.cooldown)}`, tone: 'neutral' });
    if (reward.skipQueue) badges.push({ label: 'Skips the queue', tone: 'accent' });

    const until = (at: Date | null, seconds: number) =>
      at && seconds > 0 ? at.getTime() + seconds * 1000 : 0;
    const channelUntil = until(usage.lastAt, reward.cooldown);
    const userUntil = staff ? 0 : until(usage.userLastAt, reward.userCooldown);

    let button: RewardButton;
    if (live ? !reward.whenLive : !reward.whenOffline) {
      button = { kind: live ? 'offline_only' : 'live_only' };
    } else if (channelUntil > now) {
      button = { kind: 'cooldown', until: channelUntil, mine: false };
    } else if (viewer && userUntil > now) {
      button = { kind: 'cooldown', until: userUntil, mine: true };
    } else if (reward.perStream > 0 && usage.streamCount >= reward.perStream) {
      button = { kind: 'sold_out', mine: false };
    } else if (viewer && reward.perUserPerStream > 0 && usage.userStreamCount >= reward.perUserPerStream) {
      button = { kind: 'sold_out', mine: true };
    } else if (!viewer) {
      button = { kind: 'signin' };
    } else if (viewer.ignored) {
      // redeemReward refuses ignored logins; say so instead of offering Redeem.
      button = { kind: 'ignored' };
    } else if (price > viewer.balance) {
      button = { kind: 'short', need: price - viewer.balance };
    } else {
      button = { kind: 'redeem' };
    }

    return {
      id: reward.id,
      title: reward.title,
      description: reward.description,
      command: reward.command,
      input: reward.input,
      inputHint: reward.inputHint,
      inputMax: TWITCH_REWARD_INPUT_MAX,
      cost: reward.cost,
      price,
      badges,
      button,
    };
  });
}

/**
 * Seconds left of a cooldown ending at `until` (server ms): the server's clock
 * at render (`serverNow`) plus the time since that render was shown on this
 * device (`now - shownAt`, device ms), so a wrong device clock doesn't matter.
 * Each render counts from its own `serverNow` and `shownAt`.
 */
export function countdownSeconds(until: number | null, serverNow: number, shownAt: number, now: number): number {
  if (!until) return 0;
  return Math.max(0, (until - serverNow - Math.max(0, now - shownAt)) / 1000);
}

/** "45s", "4:12", "1:05:00" (a cooldown, written like a clock). */
export function formatSeconds(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  if (s < 60) return `${s}s`;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rest = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${rest}` : `${m}:${rest}`;
}

/** Why a web redeem didn't go through, besides redeemReward's own reasons. */
export type ViewerRedeemReason =
  | RewardRedeemRefusal
  | 'signin'
  | 'rate_limited'
  | 'unavailable'
  | 'error';

/** What the viewer reads after pressing Redeem. Never the internals. */
export function redeemMessage(
  outcome:
    | {
        ok: true;
        title: string;
        price: number;
        currency: string;
        balance: number | null;
        done: boolean;
        /** The bot still checks it (every web redeem): say a refused one is given back. */
        checking?: boolean;
      }
    | { ok: false; reason: ViewerRedeemReason; title: string; currency: string; retryAfterMs?: number },
): string {
  if (outcome.ok) {
    const paid =
      outcome.price > 0
        ? ` for ${outcome.price.toLocaleString('en-US')} ${outcome.currency}`
        : ' for free';
    const balance =
      outcome.balance !== null
        ? ` You have ${outcome.balance.toLocaleString('en-US')} ${outcome.currency} left.`
        : '';
    const next = outcome.done ? '' : ' It’s in the streamer’s queue.';
    const check = outcome.checking
      ? outcome.price > 0
        ? ` The bot checks it before it’s announced in chat. If it’s refused, you get your ${outcome.currency} back.`
        : ' The bot checks it before it’s announced in chat.'
      : '';
    return `You redeemed ${outcome.title}${paid}.${next}${balance}${check}`;
  }
  const { title, currency } = outcome;
  const wait = formatSeconds((outcome.retryAfterMs ?? 0) / 1000);
  switch (outcome.reason) {
    case 'signin':
      return 'Sign in with Twitch to redeem.';
    case 'rate_limited':
      return 'That’s a lot of redeems at once. Wait a minute and try again.';
    case 'live_only':
      return `${title} can only be redeemed while the stream is live.`;
    case 'offline_only':
      return `${title} can only be redeemed while the stream is offline.`;
    case 'input_required':
      return `${title} needs some text. Type it in the box first.`;
    case 'input_too_long':
      return `That text is too long. Keep it to ${TWITCH_REWARD_INPUT_MAX} characters.`;
    case 'cooldown':
      return `${title} is on cooldown. Try again in ${wait}.`;
    case 'user_cooldown':
      return `You can redeem ${title} again in ${wait}.`;
    case 'stream_limit':
      return `${title} is sold out for now.`;
    case 'user_stream_limit':
      return `You’ve redeemed ${title} as many times as you can for now.`;
    case 'short':
      return `You don’t have enough ${currency} for ${title}.`;
    case 'no_stream':
      return 'The stream only just started. Try again in a minute.';
    case 'duplicate':
      return 'That redeem already went through.';
    case 'error':
      return `${title} didn’t go through. Nothing was charged.`;
    default:
      // disabled, not_on_web, ignored, points_off, invalid_key, blocked, unavailable.
      return `${title} can’t be redeemed here right now.`;
  }
}

// ── The viewer's own page ───────────────────────────────────────────────────

export interface HistoryStatus {
  label: 'Being checked' | 'Pending' | 'Done' | 'Refunded';
  tone: 'neutral' | 'accent' | 'warning';
  /** Why it was refunded, when known ("refunded by a mod"). */
  note: string | null;
}

/**
 * How a redemption reads in the viewer's history. A web redemption the bot
 * hasn't checked yet (pending, or done for a reward that skips the queue) is
 * "Being checked".
 */
export function historyStatus(
  row: {
    status: 'PENDING' | 'DONE' | 'REFUNDED';
    source: 'CHAT' | 'WEB';
    screenedAt: Date | null;
    refundReason: string | null;
  },
  refundLabel: (reason: string | null) => string | null,
): HistoryStatus {
  if (row.status === 'REFUNDED') {
    return { label: 'Refunded', tone: 'warning', note: refundLabel(row.refundReason) };
  }
  if (row.source === 'WEB' && !row.screenedAt) return { label: 'Being checked', tone: 'neutral', note: null };
  return row.status === 'DONE'
    ? { label: 'Done', tone: 'accent', note: null }
    : { label: 'Pending', tone: 'neutral', note: null };
}

/** The note under a viewer's stats while they have nothing yet (a new viewer), else null. */
export function standingNote(points: number, currency: string): string | null {
  return points <= 0 ? `0 ${currency}: chat during a stream to start earning.` : null;
}

/** What the viewer's page says with no redemptions yet. */
export const HISTORY_EMPTY_TEXT =
  'Nothing redeemed yet. Your redemptions from chat and this site show up here.';

/** The note above the page after a sign-in that didn't work (`?signin=`). */
export function signInNotice(value: unknown): string | null {
  switch (value) {
    case 'expired':
      return 'That sign-in took too long. Try again.';
    case 'cancelled':
      return 'Sign-in was cancelled on Twitch.';
    case 'failed':
      return 'Signing in with Twitch didn’t work. Try again in a moment.';
    default:
      return null;
  }
}

/** "Sign in with Twitch" for a server's site, coming back to the catalogue or the viewer's page. */
export function viewerLoginHref(
  guildId: string,
  to: 'rewards' | 'me' | 'tts' | 'ttsqueue' | 'deck' | 'mods' | 'frogs',
): string {
  return `/api/viewer/login?${new URLSearchParams({ guild: guildId, to }).toString()}`;
}

// ── Live updates (polling) ──────────────────────────────────────────────────

/** How often an open, visible page asks whether anything changed. */
export const VIEWER_STATE_POLL_MS = 15_000;
/** How long it waits after a failed or refused poll. */
export const VIEWER_STATE_BACKOFF_MS = 60_000;
/** State polls per visitor (IP) per minute: four a minute per open tab, so room for a household. */
export const VIEWER_STATE_POLLS_PER_MINUTE = 240;
/** How many of a viewer's own redemptions the state lists (the history's length). */
export const VIEWER_STATE_RECENT = 50;

/** What the polling endpoint answers with for one reward. */
export interface RewardStateEntry {
  id: string;
  /** What this viewer pays (the base cost signed out). */
  price: number;
  /** When the channel cooldown ends (epoch ms; may be past), null with none. */
  cooldownEndsAt: number | null;
  /** When this viewer's own cooldown ends (signed in, not a mod), null with none. */
  userCooldownEndsAt: number | null;
  /** Redeems left in this stream (or until the next one) for everyone; null = no limit. */
  streamLeft: number | null;
  /** Redeems left for this viewer; null = no limit or signed out. */
  userStreamLeft: number | null;
  /** Whether Redeem would be offered right now. */
  available: boolean;
}

/** A redemption's state in the viewer's own history: CHECKING = a web one the bot hasn't checked yet. */
export type RecentRedemptionStatus = 'CHECKING' | 'PENDING' | 'DONE' | 'REFUNDED';

/** GET /api/viewer/rewards/<guildId>/state. `balance` and `recent` only when signed in. */
export interface ViewerRewardsState {
  /** The server's clock (epoch ms), so a client can count down without trusting its own. */
  now: number;
  live: boolean;
  signedIn: boolean;
  balance?: number;
  rewards?: RewardStateEntry[];
  recent?: { id: string; status: RecentRedemptionStatus }[];
}

/** The history row's state as polling reports it. */
export function recentStatus(row: {
  status: 'PENDING' | 'DONE' | 'REFUNDED';
  source: 'CHAT' | 'WEB';
  screenedAt: Date | null;
}): RecentRedemptionStatus {
  if (row.status === 'REFUNDED') return 'REFUNDED';
  if (row.source === 'WEB' && !row.screenedAt) return 'CHECKING';
  return row.status;
}

/** The catalogue's part of the state, from the same inputs as rewardCards (so they always agree). */
export function rewardStateEntries(input: Parameters<typeof rewardCards>[0]): RewardStateEntry[] {
  const cards = new Map(rewardCards(input).map((card) => [card.id, card]));
  const { viewer } = input;
  const staff = Boolean(viewer && (viewer.roles.broadcaster || viewer.roles.moderator));
  return input.rewards.map((reward) => {
    const usage = input.usage.get(reward.id);
    const card = cards.get(reward.id);
    const ends = (at: Date | null | undefined, seconds: number) =>
      at && seconds > 0 ? at.getTime() + seconds * 1000 : null;
    return {
      id: reward.id,
      price: card?.price ?? reward.cost,
      cooldownEndsAt: ends(usage?.lastAt, reward.cooldown),
      userCooldownEndsAt: viewer && !staff ? ends(usage?.userLastAt, reward.userCooldown) : null,
      streamLeft: reward.perStream > 0 ? Math.max(0, reward.perStream - (usage?.streamCount ?? 0)) : null,
      userStreamLeft:
        viewer && reward.perUserPerStream > 0
          ? Math.max(0, reward.perUserPerStream - (usage?.userStreamCount ?? 0))
          : null,
      available: card?.button.kind === 'redeem',
    };
  });
}

/**
 * What a page compares between polls: only things that change because
 * something happened (a redeem, a refund, the stream going live, a new
 * price), never the clock. `available` and `now` are left out: a cooldown
 * running out is the card's own countdown's job, so it doesn't refresh twice.
 * The page renders the same key from the same data, so the first poll only
 * refreshes when something really changed since the page was made.
 */
export function viewerStateKey(state: ViewerRewardsState, view: 'rewards' | 'me'): string {
  const base = [state.signedIn, state.signedIn ? (state.balance ?? 0) : null];
  if (view === 'me') {
    return JSON.stringify([...base, (state.recent ?? []).map((row) => [row.id, row.status])]);
  }
  return JSON.stringify([
    ...base,
    state.live,
    (state.rewards ?? []).map((reward) => [
      reward.id,
      reward.price,
      reward.cooldownEndsAt ?? null,
      reward.userCooldownEndsAt ?? null,
      reward.streamLeft ?? null,
      reward.userStreamLeft ?? null,
    ]),
  ]);
}

/** The wait before the next poll: the normal interval, or the back-off after a failure. */
export function nextPollDelay(failed: boolean): number {
  return failed ? VIEWER_STATE_BACKOFF_MS : VIEWER_STATE_POLL_MS;
}

/** The polling endpoint's address for a page. */
export function viewerStateHref(guildId: string, view: 'rewards' | 'me'): string {
  return `/api/viewer/rewards/${encodeURIComponent(guildId)}/state?view=${view}`;
}
