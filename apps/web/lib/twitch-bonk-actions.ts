'use server';

import { revalidatePath } from 'next/cache';
import { prisma } from '@refx/database';
import {
  BONK_CALIBRATING_TTL_SECONDS,
  bonkCalibratingKey,
  bonkCustomSoundId,
  bonkOverlayKey,
  isBonkSoundRef,
  parseBonkOverlayStatus,
  pushBonkEvent,
  twitchChatConfigSchema,
  type TwitchBonkOverlayStatus,
  type TwitchBonkSoundRef,
  type TwitchChatConfig,
} from '@refx/shared';
import { assertCanManage, getManageableGuilds, requireSession } from './auth-guards';
import { writeAuditLog } from './audit';
import type { ActionResult } from './config-core';
import { getRedis } from './redis';
import { twitchAppGet } from './twitch-avatars';
import {
  BONK_CALIBRATED_MODELS_ORDER,
  TWITCH_USER_ID,
  bonkCalibrationProblem,
  bonkModelId,
  bonkTestThrow,
  freshBonkOverlayStatus,
  isBonkTest,
  type BonkTest,
} from './twitch-bonk';

/**
 * The dashboard's Bonk controls: test throws, the calibration wizard (carried
 * out by the overlay in OBS, which gets its steps as events), the overlay's
 * live status and the list of calibrated models. Also the !ribbit check-in's
 * test sound, which plays through the same overlay.
 */

const page = (guildId: string) => `/servers/${guildId}/twitch/bonk`;

export interface BonkActionResult extends ActionResult {
  /** Sent, but something the streamer should know (e.g. the overlay isn't open). */
  note?: string;
}

export interface BonkCalibratedModel {
  modelId: string;
  modelName: string;
  /** ISO time it was last calibrated. */
  updatedAt: string;
}

export interface BonkStatusResult {
  /** The overlay's last heartbeat, or null when it isn't open (or hasn't polled for a while). */
  status: TwitchBonkOverlayStatus | null;
  models: BonkCalibratedModel[];
}

async function loadConfig(guildId: string): Promise<TwitchChatConfig> {
  const row = await prisma.guildModuleConfig.findUnique({
    where: { guildId_module: { guildId, module: 'TWITCH_CHAT' } },
    select: { config: true },
  });
  const parsed = twitchChatConfigSchema.safeParse(row?.config ?? {});
  return parsed.success ? parsed.data : twitchChatConfigSchema.parse({});
}

async function readOverlayStatus(guildId: string): Promise<TwitchBonkOverlayStatus | null> {
  const raw = await getRedis()
    .get(bonkOverlayKey(guildId))
    .catch(() => null);
  return freshBonkOverlayStatus(parseBonkOverlayStatus(raw));
}

/**
 * The channel's own Twitch user id (for the raid test, which throws its own
 * emotes): the streamer's connected account, else the last stream the bot
 * saw, else a Helix lookup by login. Null when none of them knows.
 */
async function channelUserId(guildId: string, channel: string | null): Promise<string | null> {
  if (!channel) return null;
  const account = await prisma.twitchAccount
    .findFirst({
      where: { id: { startsWith: 'broadcaster:' }, login: channel },
      select: { twitchUserId: true },
    })
    .catch(() => null);
  if (account && TWITCH_USER_ID.test(account.twitchUserId)) return account.twitchUserId;
  const stream = await prisma.twitchStream
    .findFirst({
      where: { guildId },
      orderBy: { startedAt: 'desc' },
      select: { broadcasterId: true },
    })
    .catch(() => null);
  if (stream && TWITCH_USER_ID.test(stream.broadcasterId)) return stream.broadcasterId;
  const answer = await twitchAppGet<{ data?: { id?: unknown }[] }>('/users', { login: channel });
  const id = answer?.data?.[0]?.id;
  return typeof id === 'string' && TWITCH_USER_ID.test(id) ? id : null;
}

/**
 * Throw something at the model from the dashboard. Works while offline and
 * while Bonk is turned off (it's a test), but the overlay has to be open in
 * OBS to show it.
 */
export async function bonkTest(guildId: string, what: BonkTest): Promise<BonkActionResult> {
  const session = await requireSession();
  await assertCanManage(session, guildId);
  if (!isBonkTest(what)) return { ok: false, error: 'Unknown test.' };
  const config = await loadConfig(guildId);
  const raiderId = what === 'raid' ? await channelUserId(guildId, config.channel ?? null) : null;
  const event = bonkTestThrow(what, config.bonk, raiderId);
  try {
    await pushBonkEvent(getRedis(), guildId, event);
  } catch {
    return { ok: false, error: 'Couldn’t send the test. Try again in a moment.' };
  }
  const status = await readOverlayStatus(guildId);
  let note: string | undefined;
  if (!status) {
    note = 'Sent, but the Bonk overlay isn’t open in OBS, so nothing will show.';
  } else if (status.vts !== 'connected') {
    note = 'Sent. The overlay isn’t connected to VTube Studio, so the model won’t flinch.';
  } else if (what === 'raid' && !raiderId) {
    note = 'Sent as a barrage: the channel’s Twitch account couldn’t be looked up for its emotes.';
  }
  return note ? { ok: true, note } : { ok: true };
}

/**
 * Play the !ribbit check-in sound on stream from the dashboard, with the
 * choices on screen (saved or not). Like a check-in, it plays through the
 * Bonk overlay whether Bonk is on or off; the overlay has to be open in OBS.
 */
export async function checkInTestSound(
  guildId: string,
  sound: TwitchBonkSoundRef,
  volume: number,
): Promise<BonkActionResult> {
  const session = await requireSession();
  await assertCanManage(session, guildId);
  if (!isBonkSoundRef(sound)) return { ok: false, error: 'Unknown sound.' };
  if (sound === 'none') return { ok: false, error: 'The sound is set to “No sound”.' };
  if (typeof volume !== 'number' || !Number.isInteger(volume) || volume < 0 || volume > 100) {
    return { ok: false, error: 'Volume: use 0 to 100.' };
  }
  const id = bonkCustomSoundId(sound);
  if (id !== null) {
    // Only the channel's own uploads (the overlay ignores anything else anyway).
    const config = await loadConfig(guildId);
    if (!config.bonk.sounds.some((entry) => entry.id === id)) {
      return { ok: false, error: 'That sound was deleted. Pick another one.' };
    }
  }
  try {
    await pushBonkEvent(getRedis(), guildId, { type: 'sound', sound, volume, source: 'test', by: 'Test' });
  } catch {
    return { ok: false, error: 'Couldn’t send the test. Try again in a moment.' };
  }
  const status = await readOverlayStatus(guildId);
  if (!status) return { ok: true, note: 'Sent, but the Bonk overlay isn’t open in OBS, so nothing will play.' };
  return volume === 0 ? { ok: true, note: 'Sent, but the volume is 0%, so it’s silent.' } : { ok: true };
}

/**
 * One step of the calibration wizard: start it, move on to the next sample,
 * or cancel. The overlay does the work and reports its progress in its
 * status (see bonkStatus). Starting also opens the window in which the
 * overlay API accepts one calibration save (bonkCalibratingKey); cancelling
 * closes it.
 */
export async function bonkCalibrate(
  guildId: string,
  step: 'start' | 'next' | 'cancel',
): Promise<ActionResult> {
  const session = await requireSession();
  await assertCanManage(session, guildId);
  if (step !== 'start' && step !== 'next' && step !== 'cancel') {
    return { ok: false, error: 'Unknown step.' };
  }
  if (step !== 'cancel') {
    const status = await readOverlayStatus(guildId);
    const problem = bonkCalibrationProblem(status);
    if (problem) return { ok: false, error: problem };
    if (step === 'next' && status && !['step1', 'step2'].includes(status.calibration.step)) {
      return { ok: false, error: 'Start the calibration first.' };
    }
  }
  const redis = getRedis();
  try {
    // Before the event, so the overlay can never finish before it may save.
    if (step === 'start') {
      await redis.set(bonkCalibratingKey(guildId), '1', 'EX', BONK_CALIBRATING_TTL_SECONDS);
    } else if (step === 'cancel') {
      await redis.del(bonkCalibratingKey(guildId));
    }
    await pushBonkEvent(redis, guildId, { type: 'calibrate', step });
  } catch {
    return { ok: false, error: 'Couldn’t reach the overlay. Try again in a moment.' };
  }
  return { ok: true };
}

/**
 * The overlay's live status and the calibrated models. Polled every few
 * seconds by the dashboard, so it checks access without spending the mutation
 * rate limit that assertCanManage enforces.
 */
export async function bonkStatus(guildId: string): Promise<BonkStatusResult> {
  const session = await requireSession();
  if (!getManageableGuilds(session).some((guild) => guild.id === guildId)) {
    return { status: null, models: [] };
  }
  const [status, rows] = await Promise.all([
    readOverlayStatus(guildId),
    prisma.twitchBonkCalibration
      .findMany({
        where: { guildId },
        orderBy: BONK_CALIBRATED_MODELS_ORDER,
        select: { modelId: true, modelName: true, updatedAt: true },
      })
      .catch(() => []),
  ]);
  return {
    status,
    models: rows.map((row) => ({
      modelId: row.modelId,
      modelName: row.modelName,
      updatedAt: row.updatedAt.toISOString(),
    })),
  };
}

/** Forget a model's calibration (the overlay aims at the fallback spot again). */
export async function bonkForgetCalibration(
  guildId: string,
  modelId: string,
): Promise<ActionResult> {
  const session = await requireSession();
  await assertCanManage(session, guildId);
  const id = bonkModelId(modelId);
  if (!id) return { ok: false, error: 'Unknown model.' };
  const existing = await prisma.twitchBonkCalibration.findUnique({
    where: { guildId_modelId: { guildId, modelId: id } },
    select: { modelName: true },
  });
  if (!existing) {
    revalidatePath(page(guildId));
    return { ok: true };
  }
  await prisma.twitchBonkCalibration.deleteMany({ where: { guildId, modelId: id } });
  await writeAuditLog({
    guildId,
    userId: session.user.id,
    action: 'twitch.bonk.forgetCalibration',
    module: 'TWITCH_CHAT',
    before: { modelId: id, modelName: existing.modelName },
  }).catch(() => undefined);
  // The overlay notices on its next poll (the settings version changes); this
  // just makes it immediate.
  await pushBonkEvent(getRedis(), guildId, { type: 'reload' }).catch(() => undefined);
  revalidatePath(page(guildId));
  return { ok: true };
}
