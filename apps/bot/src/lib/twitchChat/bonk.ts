/**
 * Pure helpers for Bonk: whether the overlay can take a throw right now, and
 * which throw each Twitch event sets off. The Bonk module (modules/twitchBonk.ts)
 * does the I/O: Redis, points and chat replies.
 */
import {
  BONK_OVERLAY_FRESH_MS,
  TWITCH_BONK_MAX_COUNT,
  bonkBitGems,
  type TwitchBonkCalibrationStep,
  type TwitchBonkConfig,
  type TwitchBonkKind,
  type TwitchBonkOverlayStatus,
  type TwitchBonkReward,
  type TwitchBonkSource,
  type TwitchBonkThrow,
} from '@refx/shared';

/** Calibration steps during which the overlay drops every throw it gets. */
const CALIBRATING_STEPS: ReadonlySet<TwitchBonkCalibrationStep> = new Set([
  'step1',
  'step2',
  'saving',
]);

/**
 * Why a paid chat bonk can't be thrown right now, or null when the overlay is
 * open on stream, connected to VTube Studio and not calibrating. (Points are
 * only taken when this is null, so nobody pays for a throw nobody sees.)
 *
 * The heartbeat must be BONK_OVERLAY_FRESH_MS fresh, not just still in Redis
 * (that lasts 30 seconds, for the dashboard): an overlay that was closed or
 * reloaded a few seconds ago must stop taking paid throws.
 */
export function bonkOverlayProblem(
  status: TwitchBonkOverlayStatus | null,
  now = Date.now(),
): string | null {
  if (!status || now - status.at > BONK_OVERLAY_FRESH_MS) {
    return 'the bonk overlay isn’t open on stream right now.';
  }
  switch (status.vts) {
    case 'connected':
      return CALIBRATING_STEPS.has(status.calibration.step)
        ? 'the streamer is calibrating the bonk overlay right now.'
        : null;
    case 'authorizing':
      return 'the bonk overlay is waiting for the streamer to click Allow in VTube Studio.';
    case 'denied':
      return 'VTube Studio hasn’t let the bonk overlay in yet.';
    case 'connecting':
    case 'offline':
      return 'the bonk overlay can’t reach VTube Studio right now.';
  }
}

/** A throw of `count` items: "single" always throws one. */
export function bonkThrow(
  kind: TwitchBonkKind,
  count: number,
  source: TwitchBonkSource,
  by: string,
): TwitchBonkThrow {
  const items = kind === 'single' ? 1 : clampCount(count);
  return { type: 'bonk', kind: items > 1 ? 'barrage' : 'single', count: items, source, by };
}

const clampCount = (count: number) =>
  Math.max(1, Math.min(TWITCH_BONK_MAX_COUNT, Math.floor(Number.isFinite(count) ? count : 1)));

/** A cheer of at least the minimum throws bit gems (bigger cheers, bigger gems). */
export function bonkForCheer(
  config: TwitchBonkConfig,
  bits: number,
  by: string,
): TwitchBonkThrow | null {
  if (!config.bits.enabled || !(bits >= config.bits.min)) return null;
  const gems = bonkBitGems(bits, config.bits.perItem, config.bits.max);
  if (gems.length === 0) return null;
  return {
    type: 'bonk',
    kind: gems.length > 1 ? 'barrage' : 'single',
    count: gems.length,
    source: 'bits',
    by,
    gems,
  };
}

/** The parts of a channel.chat.notification event Bonk reads. */
export interface BonkNotification {
  notice_type: string;
  chatter_user_name?: string;
  chatter_is_anonymous?: boolean;
  sub_gift?: { community_gift_id?: string | null } | null;
  community_sub_gift?: { total?: number } | null;
}

/**
 * Subs and resubs use the subs trigger; a single gift sub throws one item and a
 * gift bomb one per sub (its separate sub_gift notices are skipped). Shared
 * Chat's partner-channel notices (shared_chat_sub, …) throw nothing.
 */
export function bonkForNotification(
  config: TwitchBonkConfig,
  event: BonkNotification,
): TwitchBonkThrow | null {
  const by = event.chatter_is_anonymous ? 'Anonymous' : (event.chatter_user_name ?? '');
  switch (event.notice_type) {
    case 'sub':
    case 'resub':
      if (!config.subs.enabled) return null;
      return bonkThrow(config.subs.kind, config.subs.count, 'sub', by);
    case 'sub_gift':
      if (!config.giftSubs.enabled || event.sub_gift?.community_gift_id) return null;
      return bonkThrow('single', 1, 'giftsub', by);
    case 'community_sub_gift': {
      if (!config.giftSubs.enabled) return null;
      const total = Math.floor(event.community_sub_gift?.total ?? 1);
      return bonkThrow('barrage', Math.min(Math.max(1, total), config.giftSubs.max), 'giftsub', by);
    }
    default:
      return null;
  }
}

/** A follow throws the follows trigger (the module makes sure it's once per viewer). */
export function bonkForFollow(config: TwitchBonkConfig, by: string): TwitchBonkThrow | null {
  if (!config.follows.enabled) return null;
  return bonkThrow(config.follows.kind, config.follows.count, 'follow', by);
}

/** A raid of at least the minimum throws one of the raider's emotes per viewer. */
export function bonkForRaid(
  config: TwitchBonkConfig,
  raider: { id: string; name: string },
  viewers: number,
): TwitchBonkThrow | null {
  if (!config.raids.enabled || !(viewers >= config.raids.minViewers)) return null;
  const count = Math.min(Math.floor(viewers), config.raids.max);
  return {
    ...bonkThrow('barrage', count, 'raid', raider.name),
    ...(raider.id ? { raiderId: raider.id } : {}),
  };
}

/** The first switched-on reward listed under Bonk with this title (ignoring case and spaces). */
export function bonkRewardFor(
  config: TwitchBonkConfig,
  title: string | undefined,
): TwitchBonkReward | null {
  const wanted = (title ?? '').trim().toLowerCase();
  if (!wanted) return null;
  return (
    config.rewards.find(
      (reward) => reward.enabled && reward.title.trim().toLowerCase() === wanted,
    ) ?? null
  );
}
