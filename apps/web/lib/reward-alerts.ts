import {
  REWARD_ALERT_SECONDS_DEFAULT,
  REWARD_ALERT_VOLUME_DEFAULT,
  buildRewardAlert,
  rewardAlertColor,
  rewardAlertOverlaySettings,
  rewardAlertsAfter,
  type RewardAlertOverlaySettings,
  type TwitchReward,
  type TwitchRewardAlert,
  type TwitchRewardAlertBody,
} from '@refx/shared';

/**
 * Reward alerts on the web side: the overlay API's request and reply, the
 * overlay's queue, and the bits of the card the dashboard preview shares with
 * the overlay. Pure (no database, Redis or browser APIs), so client
 * components can use it too.
 */

/** How often the overlay asks for new alerts. */
export const REWARD_ALERTS_POLL_MS = 1_000;
/** How long the card takes to leave. */
export const REWARD_ALERT_OUT_MS = 380;
/** The pause between two alerts. */
export const REWARD_ALERT_GAP_MS = 500;
/** Alerts waiting their turn at most (a flood drops the oldest waiting ones). */
export const REWARD_ALERT_QUEUE_MAX = 20;
/** Ids remembered so an alert is never shown twice. */
export const REWARD_ALERT_SEEN_MAX = 100;
/** Biggest request body the overlay API reads. */
export const REWARD_ALERTS_MAX_BODY_BYTES = 1_024;
/**
 * The size suggested for the OBS browser source: room around the widest card
 * (560px) and the tallest (two-line title and two lines of text, about 180px)
 * for its drop shadow (34px blur, 14px down), so OBS never crops the shadow
 * with a hard edge.
 */
export const REWARD_ALERTS_SOURCE_SIZE = { width: 640, height: 280 } as const;

/** What the overlay gets on every poll. */
export type RewardAlertsSettings = RewardAlertOverlaySettings;

export interface RewardAlertsPollResponse {
  /** The alerts are on (module, Rewards and the overlay switch). */
  on: boolean;
  /** The newest sequence number; send it back as `after`. */
  seq: number;
  alerts: TwitchRewardAlert[];
  settings: RewardAlertsSettings;
}

export const DEFAULT_REWARD_ALERTS_SETTINGS: RewardAlertsSettings = {
  seconds: REWARD_ALERT_SECONDS_DEFAULT,
  volume: REWARD_ALERT_VOLUME_DEFAULT,
  showInput: true,
};

/**
 * The overlay's poll: {after: number | null}. null (just opened) gets no
 * alerts, only the newest number, so old ones are never replayed.
 */
export function parseRewardAlertsPoll(body: unknown): { after: number | null } | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const after = (body as { after?: unknown }).after;
  if (after === null || after === undefined) return { after: null };
  if (typeof after !== 'number' || !Number.isSafeInteger(after) || after < 0) return null;
  return { after };
}

/** Settings as the overlay uses them, kept in range whatever was saved. */
export function rewardAlertsSettings(
  overlay: Partial<RewardAlertsSettings> | null | undefined,
): RewardAlertsSettings {
  return rewardAlertOverlaySettings(overlay);
}

/** The settings one alert is shown with: a test's own (as edited), else the saved ones. */
export function settingsForRewardAlert(
  alert: Pick<TwitchRewardAlert, 'settings'>,
  saved: RewardAlertsSettings,
): RewardAlertsSettings {
  return alert.settings ?? saved;
}

/**
 * The overlay API's reply, from what Redis and the database gave. `on` false
 * (switched off) lets only the dashboard's tests through; "Show what viewers
 * typed" off means the text never leaves the server, even for alerts pushed
 * before it was changed (a test uses its own, as edited).
 */
export function rewardAlertsReply(input: {
  after: number | null;
  rawSeq: unknown;
  lines: readonly string[];
  on: boolean;
  settings: RewardAlertsSettings;
  now?: number;
}): RewardAlertsPollResponse {
  const rawSeq = Number(input.rawSeq ?? 0);
  const alerts = input.after === null ? [] : rewardAlertsAfter(input.lines, input.after, input.now);
  const seq = Math.max(
    Number.isSafeInteger(rawSeq) && rawSeq > 0 ? rawSeq : 0,
    ...alerts.map((alert) => alert.seq),
  );
  return {
    on: input.on,
    seq,
    alerts: alerts
      .filter((alert) => input.on || alert.source === 'test')
      .map((alert) =>
        settingsForRewardAlert(alert, input.settings).showInput ? alert : { ...alert, input: null },
      ),
    settings: input.settings,
  };
}

/**
 * Add newly polled alerts to the overlay's queue: ones already shown or
 * waiting (`seen`) are skipped, and past `max` the oldest waiting ones go,
 * so a flood never leaves the overlay minutes behind.
 */
export function queueRewardAlerts<T extends { id: string }>(
  queue: readonly T[],
  incoming: readonly T[],
  seen: ReadonlySet<string>,
  max = REWARD_ALERT_QUEUE_MAX,
): T[] {
  const ids = new Set(seen);
  for (const alert of queue) ids.add(alert.id);
  const next = [...queue];
  for (const alert of incoming) {
    if (ids.has(alert.id)) continue;
    ids.add(alert.id);
    next.push(alert);
  }
  return next.length > max ? next.slice(next.length - max) : next;
}

/** Remember an id as shown, keeping the newest `max`. */
export function rememberRewardAlert(
  seen: Set<string>,
  id: string,
  max = REWARD_ALERT_SEEN_MAX,
): void {
  seen.delete(id);
  seen.add(id);
  while (seen.size > max) {
    const oldest = seen.values().next().value;
    if (oldest === undefined) break;
    seen.delete(oldest);
  }
}

/** The card's cost line: "250 Ribbits", "1,500 Ribbits" or "Free". */
export function rewardAlertCostLabel(cost: number, currency: string): string {
  const amount = Number.isFinite(cost) ? Math.max(0, Math.trunc(cost)) : 0;
  return amount === 0 ? 'Free' : `${amount.toLocaleString('en-US')} ${currency}`;
}

/** Black or white, whichever reads better on the reward's colour (for the default icon). */
export function rewardAlertInk(color: string): '#FFFFFF' | '#0E0E10' {
  const hex = rewardAlertColor(color).slice(1);
  const [r, g, b] = [0, 2, 4].map((at) => {
    const c = parseInt(hex.slice(at, at + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  // White text wins down to a fairly light colour (Twitch purple keeps white).
  return luminance > 0.4 ? '#0E0E10' : '#FFFFFF';
}

/**
 * A made-up alert for a reward as edited on the dashboard (the preview and
 * "Send test alert"): a sample viewer, and sample text when it takes some.
 */
export function sampleRewardAlert(
  reward: Pick<TwitchReward, 'title' | 'color' | 'icon' | 'input' | 'inputHint' | 'cost'> &
    Partial<Pick<TwitchReward, 'sound' | 'soundVolume'>>,
  currency: string,
  options: { viewer?: string; showInput?: boolean; id?: string } = {},
): TwitchRewardAlertBody {
  const hint = reward.inputHint.trim();
  return buildRewardAlert({
    id: options.id ?? 'preview',
    source: 'test',
    viewer: options.viewer ?? 'FrogFan',
    reward: {
      title: reward.title.trim() || 'New reward',
      color: reward.color,
      icon: reward.icon,
      sound: reward.sound,
      soundVolume: reward.soundVolume,
      input: reward.input,
    },
    cost: Number.isFinite(reward.cost) ? reward.cost : 0,
    currency,
    input: hint ? `This is where their ${hint} goes` : 'This is where their text goes',
    showInput: options.showInput ?? true,
  });
}
