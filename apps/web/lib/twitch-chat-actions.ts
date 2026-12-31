'use server';

import { randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import {
  TWITCH_BOT_ACCOUNT_ID,
  TWITCH_BROADCASTER_ID_PREFIX,
  bindUnboundTwitchBroadcaster,
  prisma,
} from '@refx/database';
import {
  TWITCH_SECTIONS,
  deckKeepDevices,
  twitchChatConfigProblems,
  twitchChatConfigSchema,
  type TwitchChatConfig,
  type TwitchSection,
} from '@refx/shared';
import {
  TwitchBotOwnerOnlyError,
  assertCanManage,
  assertCanManageTwitchAccount,
  getManageableGuilds,
  requireSession,
} from './auth-guards';
import { writeAuditLog } from './audit';
import type { ActionResult } from './config-core';
import { getRedis, publishConfigUpdate } from './redis';
import { applyTwitchChatConfig } from './twitch-channel-claim';
import { forgetHomepageCache } from './homepage';

export interface TwitchChatStatus {
  checkedAt: string;
  botLogin: string | null;
  channel: string | null;
  connected: boolean;
  isModerator: boolean | null;
  live: boolean;
  botNeedsReconnect: boolean;
  broadcaster: 'connected' | 'missing' | 'needs-reconnect';
  problem: string | null;
}

/** What the bot last reported for this server's Twitch chat (null: nothing yet). */
export async function getTwitchChatStatus(guildId: string): Promise<TwitchChatStatus | null> {
  // A read polled every few seconds: check access without spending the
  // mutation rate limit that assertCanManage enforces.
  const session = await requireSession();
  if (!getManageableGuilds(session).some((guild) => guild.id === guildId)) return null;
  const raw = await getRedis()
    .get(`twitchchat:status:${guildId}`)
    .catch(() => null);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as TwitchChatStatus;
  } catch {
    return null;
  }
}

export type TwitchSectionValues = Partial<{ [S in TwitchSection]: TwitchChatConfig[S] }>;

/** Save one settings section (commands, timers…) without touching the others. */
export async function saveTwitchSection<S extends TwitchSection>(
  guildId: string,
  section: S,
  value: TwitchChatConfig[S],
): Promise<ActionResult> {
  return saveTwitchSections(guildId, { [section]: value } as TwitchSectionValues);
}

/**
 * Save several sections in one write, checked together: a page with more than
 * one section (Points + check-in) has one Save button, and either both save
 * or neither does.
 */
export async function saveTwitchSections(
  guildId: string,
  values: TwitchSectionValues,
): Promise<ActionResult> {
  const session = await requireSession();
  await assertCanManage(session, guildId);
  const sections = Object.keys(values);
  if (
    sections.length === 0 ||
    sections.some((section) => !(TWITCH_SECTIONS as readonly string[]).includes(section))
  ) {
    return { ok: false, error: 'Unknown section.' };
  }
  const current = await loadConfig(guildId);
  // The device list belongs to the server (only the device actions change
  // it): the deck editor's copy never has it, and a stale tab mustn't bring a
  // removed device back. applyModuleConfig keeps the stored list too.
  const next = values.deck
    ? { ...values, deck: deckKeepDevices(values.deck, current.deck) }
    : values;
  return writeTwitchConfig(guildId, session.user.id, { ...current, ...next });
}

/**
 * Switch off (not delete) every enabled custom command named or aliased as one
 * of `names`. Reads the saved commands fresh, so edits made on the Custom Commands
 * page in another tab aren't overwritten. The Points page uses it to free
 * the check-in's names; the command can be switched back on (and renamed)
 * under Custom Commands.
 */
export async function switchOffTwitchCommands(
  guildId: string,
  names: string[],
): Promise<ActionResult & { commands?: TwitchChatConfig['commands'] }> {
  const session = await requireSession();
  await assertCanManage(session, guildId);
  if (!Array.isArray(names)) return { ok: false, error: 'Nothing to switch off.' };
  const current = await loadConfig(guildId);
  const matches = (c: TwitchChatConfig['commands'][number]) =>
    c.enabled && [c.name, ...c.aliases].some((name) => names.includes(name));
  if (!current.commands.some(matches)) return { ok: true, commands: current.commands };
  const commands = current.commands.map((c) => (matches(c) ? { ...c, enabled: false } : c));
  const result = await writeTwitchConfig(guildId, session.user.id, { ...current, commands });
  return result.ok ? { ...result, commands } : result;
}

/** The one place a whole Twitch config is checked and written. */
async function writeTwitchConfig(
  guildId: string,
  userId: string,
  next: TwitchChatConfig,
): Promise<ActionResult> {
  const problems = twitchChatConfigProblems(next);
  if (problems.length > 0) return { ok: false, error: problems[0] };
  // A Twitch channel belongs to one server (see twitch-channel-claim.ts):
  // naming one another server has is refused, checked under the channel's
  // lock. Keeping the saved channel is never checked, so a server can always
  // edit its other settings.
  const result = await applyTwitchChatConfig(guildId, next, userId);
  if (result.ok) {
    revalidatePath(`/servers/${guildId}/twitch`, 'layout');
    // The public homepage shows the Homepage section (and which pages are on).
    forgetHomepageCache();
  }
  return result;
}

/** Forget a connected Twitch account; the bot reacts within seconds. */
export async function disconnectTwitchAccount(
  guildId: string,
  role: 'bot' | 'broadcaster',
): Promise<ActionResult> {
  const session = await requireSession();
  try {
    // The bot account is shared by every server on this instance: owner only.
    await assertCanManageTwitchAccount(session, guildId, role);
  } catch (error) {
    if (error instanceof TwitchBotOwnerOnlyError) {
      return {
        ok: false,
        error:
          'The bot’s Twitch account is shared by every server, so only the bot’s owner can disconnect it.',
      };
    }
    throw error;
  }
  const accounts: { id: string; login: string }[] = [];
  if (role === 'bot') {
    const bot = await prisma.twitchAccount.findUnique({
      where: { id: TWITCH_BOT_ACCOUNT_ID },
      select: { id: true, login: true },
    });
    if (bot) accounts.push(bot);
  } else {
    // Only broadcaster accounts bound to this server, found by that binding
    // and never by the channel name the server typed. An account connected
    // before accounts were bound is bound here first, which only happens
    // while this server is the only one holding a claim on its channel.
    const { channel } = await loadConfig(guildId);
    if (channel) {
      const legacy = await prisma.twitchAccount.findMany({
        where: {
          id: { startsWith: TWITCH_BROADCASTER_ID_PREFIX },
          guildId: null,
          login: { equals: channel, mode: 'insensitive' },
        },
        select: { id: true, login: true },
      });
      for (const account of legacy) await bindUnboundTwitchBroadcaster(prisma, account, guildId);
    }
    // Including any this server connected for a channel it has since changed.
    accounts.push(
      ...(await prisma.twitchAccount.findMany({
        where: { id: { startsWith: TWITCH_BROADCASTER_ID_PREFIX }, guildId },
        select: { id: true, login: true },
      })),
    );
  }
  for (const account of accounts) {
    // deleteMany: a no-op, not an error, if it went in the meantime. Never a
    // broadcaster account bound to another server.
    const { count } = await prisma.twitchAccount.deleteMany({
      where: role === 'bot' ? { id: account.id } : { id: account.id, guildId },
    });
    if (count === 0) continue;
    await writeAuditLog({
      guildId,
      userId: session.user.id,
      action: `twitch.${role}.disconnect`,
      module: 'TWITCH_CHAT',
      before: { login: account.login },
    }).catch(() => undefined);
  }
  await publishConfigUpdate(guildId, 'TWITCH_CHAT').catch(() => undefined);
  revalidatePath(`/servers/${guildId}/twitch`);
  return { ok: true };
}

async function loadConfig(guildId: string): Promise<TwitchChatConfig> {
  const row = await prisma.guildModuleConfig.findUnique({
    where: { guildId_module: { guildId, module: 'TWITCH_CHAT' } },
    select: { config: true },
  });
  return twitchChatConfigSchema.parse(row?.config ?? {});
}

export type TwitchBotCommandType =
  'nuke' | 'rollback' | 'say' | 'shoutout' | 'ttsTest' | 'ttsReward' | 'ttsControl';

export interface TwitchBotCommandResult {
  ok: boolean;
  message: string;
  /** ttsReward: the channel point reward the bot created or updated. */
  rewardId?: string;
}

/** Ask the running bot to do something in chat and wait for its answer. */
export async function runTwitchBotCommand(
  guildId: string,
  type: TwitchBotCommandType,
  payload: Record<string, unknown>,
): Promise<TwitchBotCommandResult> {
  const session = await requireSession();
  await assertCanManage(session, guildId);
  const requestId = randomUUID();
  const redis = getRedis();
  await redis.publish(
    'twitchchat:command',
    JSON.stringify({ guildId, type, payload: { ...payload, actor: session.user.id }, requestId }),
  );
  // A TTS test waits for the voice engine (up to 15s, plus anything ahead of it).
  const deadline = Date.now() + (type === 'ttsTest' ? 45_000 : 20_000);
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 300));
    const raw = await redis.get(`twitchchat:result:${requestId}`).catch(() => null);
    if (!raw) continue;
    try {
      const result = JSON.parse(raw) as TwitchBotCommandResult;
      revalidatePath(`/servers/${guildId}/twitch/controls`);
      revalidatePath(`/servers/${guildId}/twitch/logs`);
      return result;
    } catch {
      break;
    }
  }
  return { ok: false, message: 'The bot didn’t answer. Is it in chat? Check the Overview page.' };
}

// ── Quotes ──────────────────────────────────────────────────────────────────

export async function saveQuote(
  guildId: string,
  input: { number?: number; text: string; game?: string | null },
): Promise<ActionResult> {
  const session = await requireSession();
  await assertCanManage(session, guildId);
  const text = input.text.trim().slice(0, 400);
  if (!text) return { ok: false, error: 'Write the quote.' };
  const game = input.game?.trim() || null;
  if (input.number) {
    await prisma.twitchQuote.updateMany({
      where: { guildId, number: input.number },
      data: { text, game },
    });
  } else {
    await prisma.$transaction(async (tx) => {
      const guild = await tx.guild.update({
        where: { id: guildId },
        data: { twitchQuoteCounter: { increment: 1 } },
        select: { twitchQuoteCounter: true },
      });
      await tx.twitchQuote.create({
        data: { guildId, number: guild.twitchQuoteCounter, text, game, addedBy: 'dashboard' },
      });
    });
  }
  revalidatePath(`/servers/${guildId}/twitch/quotes`);
  return { ok: true };
}

export async function deleteQuoteAction(guildId: string, number: number): Promise<ActionResult> {
  const session = await requireSession();
  await assertCanManage(session, guildId);
  await prisma.twitchQuote.deleteMany({ where: { guildId, number } });
  revalidatePath(`/servers/${guildId}/twitch/quotes`);
  return { ok: true };
}

// ── Counters ────────────────────────────────────────────────────────────────

export async function saveCounter(
  guildId: string,
  name: string,
  value: number,
): Promise<ActionResult> {
  const session = await requireSession();
  await assertCanManage(session, guildId);
  const key = name.toLowerCase().trim();
  if (!/^(cmd:)?[a-z0-9_-]{1,40}$/.test(key)) {
    return { ok: false, error: 'Counter names use letters, numbers, _ and - (up to 40).' };
  }
  if (!Number.isInteger(value) || Math.abs(value) > 2_000_000_000) {
    return { ok: false, error: 'Use a whole number.' };
  }
  await prisma.twitchCounter.upsert({
    where: { guildId_name: { guildId, name: key } },
    create: { guildId, name: key, value },
    update: { value },
  });
  revalidatePath(`/servers/${guildId}/twitch/counters`);
  return { ok: true };
}

/** Add to a counter (or take away): chat may have counted since the page was read. */
export async function addToCounter(
  guildId: string,
  name: string,
  delta: number,
): Promise<ActionResult> {
  const session = await requireSession();
  await assertCanManage(session, guildId);
  if (delta !== 1 && delta !== -1) return { ok: false, error: 'Add or take away one at a time.' };
  const { count } = await prisma.twitchCounter.updateMany({
    where: { guildId, name, value: { gt: -2_000_000_000, lt: 2_000_000_000 } },
    data: { value: { increment: delta } },
  });
  if (count === 0) return { ok: false, error: 'That counter can’t change. Reload the page.' };
  revalidatePath(`/servers/${guildId}/twitch/counters`);
  return { ok: true };
}

/** Turn "reset to 0 when a stream starts" on or off for a counter. */
export async function setCounterResetEachStream(
  guildId: string,
  name: string,
  on: boolean,
): Promise<ActionResult> {
  const session = await requireSession();
  await assertCanManage(session, guildId);
  const { count } = await prisma.twitchCounter.updateMany({
    where: { guildId, name },
    data: { resetEachStream: on },
  });
  if (count === 0) return { ok: false, error: 'That counter no longer exists.' };
  revalidatePath(`/servers/${guildId}/twitch/counters`);
  return { ok: true };
}

export async function deleteCounter(guildId: string, name: string): Promise<ActionResult> {
  const session = await requireSession();
  await assertCanManage(session, guildId);
  await prisma.twitchCounter.deleteMany({ where: { guildId, name } });
  revalidatePath(`/servers/${guildId}/twitch/counters`);
  return { ok: true };
}

// ── Song queue ──────────────────────────────────────────────────────────────

/** "skip" and "remove" take the song's id, so a second press can't hit the next one. */
export async function songQueueAction(
  guildId: string,
  action: 'remove' | 'skip' | 'clear' | 'volume',
  value?: string | number,
): Promise<ActionResult> {
  const session = await requireSession();
  await assertCanManage(session, guildId);
  if (action === 'remove' && typeof value === 'string') {
    await prisma.twitchSongRequest.updateMany({
      where: { guildId, id: value, status: 'queued' },
      data: { status: 'removed' },
    });
  } else if (action === 'skip') {
    if (typeof value !== 'string') return { ok: false, error: 'Pick a song.' };
    const { count } = await prisma.twitchSongRequest.updateMany({
      where: { guildId, id: value, status: 'playing' },
      data: { status: 'skipped' },
    });
    if (count === 0) {
      revalidatePath(`/servers/${guildId}/twitch/songs`);
      return { ok: false, error: 'That song already ended, so nothing was skipped.' };
    }
  } else if (action === 'clear') {
    await prisma.twitchSongRequest.updateMany({
      where: { guildId, status: 'queued' },
      data: { status: 'removed' },
    });
  } else if (action === 'volume' && typeof value === 'number') {
    const volume = Math.max(0, Math.min(100, Math.round(value)));
    await getRedis().set(`twitchsongs:volume:${guildId}`, String(volume));
  }
  revalidatePath(`/servers/${guildId}/twitch/songs`);
  return { ok: true };
}
