'use server';

import { revalidatePath } from 'next/cache';
import { prisma } from '@refx/database';
import {
  TWITCH_TTS_MAX_CHARS,
  ttsOverlayKey,
  ttsPausedKey,
  twitchChatConfigSchema,
} from '@refx/shared';
import { assertCanManage, requireSession } from './auth-guards';
import { writeAuditLog } from './audit';
import { applyModuleConfig, type ActionResult } from './config-core';
import { getRedis } from './redis';
import { runTwitchBotCommand } from './twitch-chat-actions';
import { isTtsMessageId } from './twitch-tts';
import { quotedTts as quoted, reviewTtsMessage } from './tts-review';

const ACTIONS = ['skip', 'clear', 'pause', 'resume', 'approve', 'reject'] as const;
export type TtsQueueAction = (typeof ACTIONS)[number];

const page = (guildId: string) => `/servers/${guildId}/twitch/tts`;

/**
 * Queue controls from the dashboard. Refunds and channel point updates for
 * skipped or rejected messages are done by the bot, which settles every
 * finished message within a few seconds.
 */
export async function ttsQueueAction(
  guildId: string,
  action: TtsQueueAction,
  id?: string,
): Promise<ActionResult> {
  const session = await requireSession();
  await assertCanManage(session, guildId);
  if (!(ACTIONS as readonly string[]).includes(action)) {
    return { ok: false, error: 'Unknown action.' };
  }
  if (id !== undefined && !isTtsMessageId(id)) return { ok: false, error: 'Unknown message.' };
  // Skip names its message too, so a second press can't hit the next one.
  if ((action === 'approve' || action === 'reject' || action === 'skip') && !id) {
    return { ok: false, error: 'Pick a message.' };
  }

  if ((action === 'approve' || action === 'reject') && id) {
    // The same core as the mods' queue page, so both behave alike.
    const result = await reviewTtsMessage({
      guildId,
      id,
      decision: action,
      reviewer: { kind: 'dashboard', userId: session.user.id },
    });
    revalidatePath(page(guildId));
    if (result.ok) return { ok: true };
    return {
      ok: false,
      error:
        result.reason === 'gone' ? 'That message is gone.' : 'That message isn’t waiting any more.',
    };
  }

  const row = id
    ? await prisma.twitchTtsMessage.findFirst({
        where: { id, guildId },
        select: { status: true, userLogin: true, userId: true, text: true },
      })
    : null;
  if (id && !row) return { ok: false, error: 'That message is gone.' };

  let count = 0;
  let detail = '';
  if (action === 'pause' || action === 'resume') {
    const redis = getRedis();
    if (action === 'pause') await redis.set(ttsPausedKey(guildId), '1');
    else await redis.del(ttsPausedKey(guildId));
    count = 1;
    detail =
      action === 'pause'
        ? 'Paused text to speech (the current message finishes)'
        : 'Resumed text to speech';
  } else if (action === 'skip') {
    ({ count } = await prisma.twitchTtsMessage.updateMany({
      where: { id, guildId, status: { in: ['pending', 'queued', 'playing'] } },
      data: { status: 'skipped', leaseUntil: null },
    }));
    detail = `Skipped ${quoted(row?.text ?? '')}`;
  } else {
    ({ count } = await prisma.twitchTtsMessage.updateMany({
      where: { guildId, status: { in: ['pending', 'queued'] } },
      data: { status: 'skipped' },
    }));
    detail = `Cleared the queue (${count} message${count === 1 ? '' : 's'})`;
  }
  if (id && count === 0) {
    revalidatePath(page(guildId));
    return {
      ok: false,
      error:
        action === 'skip'
          ? 'That message already finished, so nothing was skipped.'
          : 'That message isn’t waiting any more.',
    };
  }

  if (count > 0) {
    await Promise.all([
      writeAuditLog({
        guildId,
        userId: session.user.id,
        action: `twitch.tts.${action}`,
        module: 'TWITCH_CHAT',
        before: id ? { id, status: row?.status } : undefined,
        after: { count },
      }).catch(() => undefined),
      prisma.twitchModLog
        .create({
          data: {
            guildId,
            kind: 'tts',
            action,
            detail: detail.slice(0, 500),
            userLogin: row?.userLogin ?? null,
            userId: row?.userId ?? null,
            actor: `dashboard:${session.user.id}`,
          },
        })
        .catch(() => undefined),
    ]);
  }
  revalidatePath(page(guildId));
  return { ok: true };
}

/** Have the bot read a message out (skips the live-only rule and cooldowns). */
export async function sendTtsTest(
  guildId: string,
  text: string,
): Promise<{ ok: boolean; message: string }> {
  const clean = typeof text === 'string' ? text.trim() : '';
  if (!clean) return { ok: false, message: 'Write something to read out.' };
  if (clean.length > TWITCH_TTS_MAX_CHARS) {
    return { ok: false, message: `Keep it to ${TWITCH_TTS_MAX_CHARS} characters.` };
  }
  // runTwitchBotCommand checks the session and access.
  const result = await runTwitchBotCommand(guildId, 'ttsTest', { text: clean });
  revalidatePath(page(guildId));
  return { ok: result.ok, message: result.message };
}

/** Read by "Test pet", in turn: Twitch drops the same chat message sent twice in 30 seconds. */
const PET_TESTS = [
  'Hello from the pond! Can everybody see me?',
  'Ribbit, ribbit! This is a stream pet test.',
  'Testing, testing. One frog, two frogs, three frogs.',
] as const;
let petTests = 0;

/**
 * Read a short line on the overlay, which makes the bot send the stream pet's
 * command to chat: the same way as a viewer's message, so it tests all of it.
 * Says up front when nothing would play it.
 */
export async function sendTtsPetTest(guildId: string): Promise<{ ok: boolean; message: string }> {
  const session = await requireSession();
  await assertCanManage(session, guildId);
  const row = await prisma.guildModuleConfig.findUnique({
    where: { guildId_module: { guildId, module: 'TWITCH_CHAT' } },
    select: { config: true, enabled: true },
  });
  const parsed = twitchChatConfigSchema.safeParse(row?.config ?? {});
  const tts = parsed.success && row?.enabled ? parsed.data.tts : null;
  if (!tts?.enabled) return { ok: false, message: 'Turn text to speech on and save first.' };
  if (!tts.pet.enabled) return { ok: false, message: 'Turn the stream pet on and save first.' };
  const redis = getRedis();
  const [overlay, paused] = await Promise.all([
    redis.exists(ttsOverlayKey(guildId)).catch(() => 1),
    redis.get(ttsPausedKey(guildId)).catch(() => null),
  ]);
  if (!overlay) {
    return { ok: false, message: 'The TTS overlay isn’t open in OBS, so nothing would play it.' };
  }
  if (paused === '1') return { ok: false, message: 'Text to speech is paused. Resume it first.' };
  const text = PET_TESTS[petTests++ % PET_TESTS.length] ?? PET_TESTS[0];
  // runTwitchBotCommand checks the session and access again.
  const result = await runTwitchBotCommand(guildId, 'ttsTest', { text });
  revalidatePath(page(guildId));
  if (!result.ok) return { ok: false, message: result.message };
  return {
    ok: true,
    message: tts.requireApproval
      ? `Queued. Approve it on the Waiting tab, then it plays and !${tts.pet.command} goes to chat.`
      : `Queued. When it plays in OBS, !${tts.pet.command} goes to chat and the pet shows it.`,
  };
}

/**
 * Create the TTS channel point reward on Twitch (or update it to match the
 * saved settings), then remember its id so refunds work.
 */
export async function syncTtsReward(
  guildId: string,
): Promise<{ ok: boolean; message: string; rewardId?: string }> {
  const session = await requireSession();
  // runTwitchBotCommand checks access too.
  const result = await runTwitchBotCommand(guildId, 'ttsReward', {});
  if (!result.ok) return { ok: false, message: result.message };
  const rewardId = typeof result.rewardId === 'string' ? result.rewardId.trim() : '';
  if (!/^[\w-]{1,100}$/.test(rewardId)) return { ok: true, message: result.message };

  const row = await prisma.guildModuleConfig.findUnique({
    where: { guildId_module: { guildId, module: 'TWITCH_CHAT' } },
    select: { config: true },
  });
  const parsed = twitchChatConfigSchema.safeParse(row?.config ?? {});
  if (!parsed.success) {
    return {
      ok: false,
      message: 'The reward is on Twitch, but the saved settings couldn’t be read.',
    };
  }
  const current = parsed.data;
  if (current.tts.reward.rewardId !== rewardId) {
    const next = {
      ...current,
      tts: { ...current.tts, reward: { ...current.tts.reward, rewardId } },
    };
    const saved = await applyModuleConfig(guildId, 'TWITCH_CHAT', next, session.user.id);
    if (!saved.ok) {
      return {
        ok: false,
        message: `The reward is on Twitch, but saving its id failed: ${saved.error ?? 'unknown error'}.`,
      };
    }
  }
  revalidatePath(`/servers/${guildId}/twitch`, 'layout');
  return { ok: true, message: result.message, rewardId };
}
