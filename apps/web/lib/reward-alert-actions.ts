'use server';

import { randomUUID } from 'node:crypto';
import { prisma } from '@refx/database';
import {
  TWITCH_REWARD_INPUTS,
  pushRewardAlert,
  rewardAlertsOverlayKey,
  twitchChatConfigSchema,
  type TwitchRewardAlertBody,
  type TwitchRewardInput,
} from '@refx/shared';
import { assertCanManage, requireSession } from './auth-guards';
import type { ActionResult } from './config-core';
import { getRedis } from './redis';
import { rewardAlertsSettings, sampleRewardAlert } from './reward-alerts';

/**
 * The Rewards page's "Send test alert": a made-up redeem of a reward as it's
 * set up on screen (saved or not), shown by the reward alerts overlay in OBS
 * with the overlay settings as edited too (seconds, volume, "Show what viewers
 * typed"), so it matches the dashboard's preview before saving.
 * Works while the alerts are switched off (it's a test), like Bonk's tests.
 */

export interface RewardAlertTestResult extends ActionResult {
  /** Sent, but something the streamer should know (e.g. the overlay isn't open). */
  note?: string;
}

/** The reward as edited on the page; every field is checked and cut down before it's sent. */
export interface RewardAlertTestSample {
  title: string;
  color: string;
  icon: string;
  sound: string;
  soundVolume: number;
  input: TwitchRewardInput;
  inputHint: string;
  cost: number;
  currency: string;
  /** The overlay settings as edited (saved or not); the overlay uses them for this test. */
  seconds: number;
  volume: number;
  showInput: boolean;
}

/** One test per channel this often, so a held-down button can't fill the overlay's queue. */
const TEST_GAP_MS = 1_500;
const testThrottleKey = (guildId: string) => `twitchrewards:test:${guildId}`;

const text = (value: unknown, max: number) =>
  typeof value === 'string' ? value.slice(0, max) : '';

export async function rewardAlertTest(
  guildId: string,
  sample: RewardAlertTestSample,
): Promise<RewardAlertTestResult> {
  const session = await requireSession();
  await assertCanManage(session, guildId);
  if (!sample || typeof sample !== 'object') return { ok: false, error: 'Nothing to send.' };
  const settings = rewardAlertsSettings({
    seconds: sample.seconds,
    volume: sample.volume,
    showInput: sample.showInput !== false,
  });
  const body = sampleRewardAlert(
    {
      title: text(sample.title, 200),
      color: text(sample.color, 20),
      icon: text(sample.icon, 500),
      sound: text(sample.sound, 500),
      soundVolume: sample.soundVolume,
      input: TWITCH_REWARD_INPUTS.includes(sample.input) ? sample.input : 'none',
      inputHint: text(sample.inputHint, 40),
      cost: typeof sample.cost === 'number' ? sample.cost : 0,
    },
    text(sample.currency, 60).trim() || 'points',
    { id: `test-${randomUUID()}`, showInput: settings.showInput },
  );
  const alert: TwitchRewardAlertBody = { ...body, settings };

  const redis = getRedis();
  try {
    const free = await redis.set(testThrottleKey(guildId), '1', 'PX', TEST_GAP_MS, 'NX');
    if (free !== 'OK') return { ok: false, error: 'One test at a time. Try again in a moment.' };
    await pushRewardAlert(redis, guildId, alert);
  } catch {
    return { ok: false, error: 'Couldn’t send the test. Try again in a moment.' };
  }

  const [open, row] = await Promise.all([
    redis.get(rewardAlertsOverlayKey(guildId)).catch(() => null),
    prisma.guildModuleConfig
      .findUnique({
        where: { guildId_module: { guildId, module: 'TWITCH_CHAT' } },
        select: { config: true },
      })
      .catch(() => null),
  ]);
  if (!open) {
    return {
      ok: true,
      note: 'Sent, but the reward alerts overlay isn’t open in OBS, so nothing will show.',
    };
  }
  const parsed = twitchChatConfigSchema.safeParse(row?.config ?? {});
  if (parsed.success && !parsed.data.rewards.overlay.enabled) {
    return {
      ok: true,
      note: 'Sent. On-screen alerts are switched off, so real redeems won’t show until you turn them on and save.',
    };
  }
  return { ok: true };
}
