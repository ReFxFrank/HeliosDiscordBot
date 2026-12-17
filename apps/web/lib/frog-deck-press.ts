import { randomUUID } from 'node:crypto';
import { prisma } from '@refx/database';
import {
  bonkOverlayKey,
  deckActionNeedsConfirm,
  parseBonkOverlayStatus,
  pushBonkEvent,
  twitchChatConfigSchema,
  type TwitchBonkEventBody,
  type TwitchBonkOverlayStatus,
  type TwitchChatConfig,
  type TwitchDeckAction,
} from '@refx/shared';
import { writeAuditLog } from './audit';
import {
  deckActionSummary,
  deckPressNote,
  deckSentMessage,
  deckStatusApp,
  planDeckPress,
  type DeckPressResult,
} from './frog-deck';
import { getRedis } from './redis';
import { freshBonkOverlayStatus } from './twitch-bonk';
import { deckPressAllowed } from './viewer-rate-limit';

/**
 * One Frog Deck press, after the caller has checked who is pressing (the
 * dashboard's Manage Server, or a mod asked of Twitch fresh): the stream
 * confirm flag, the channel's press limit (the dashboard's own, or the
 * mods' shared one), then the event for the Bonk overlay or
 * the message for the bot, the logs, and the toast. Server only; everything
 * it touches comes in through `deps`, so it's tested without Redis or a
 * database.
 */

export type DeckPresser =
  | { kind: 'dashboard'; userId: string }
  | { kind: 'mod'; twitchUserId: string; login: string; name: string };

export interface DeckPressDeps {
  /** Push an event for the Bonk overlay. */
  push(guildId: string, event: TwitchBonkEventBody): Promise<number>;
  /** Ask the bot to say this in chat; its answer, or null when it didn't answer in time. */
  say(
    guildId: string,
    message: string,
    actor: string,
  ): Promise<{ ok: boolean; message: string } | null>;
  /** The overlay's heartbeat when fresh. */
  readStatus(guildId: string): Promise<TwitchBonkOverlayStatus | null>;
  /**
   * The channel's press limit for this kind of presser: the dashboard has its
   * own bucket, so mods pressing a lot can't lock the streamer out.
   */
  allowed(guildId: string, kind: DeckPresser['kind']): Promise<boolean>;
  audit(entry: Parameters<typeof writeAuditLog>[0]): Promise<void>;
  modLog(entry: {
    guildId: string;
    kind: string;
    action: string;
    detail: string;
    actor: string;
    data?: Record<string, string>;
  }): Promise<void>;
  newId(): string;
}

/** How long a "say in chat" press waits for the bot (the toast shows it). */
const SAY_WAIT_MS = 2_500;

export const prismaDeckDeps: DeckPressDeps = {
  push: (guildId, event) => pushBonkEvent(getRedis(), guildId, event),
  async say(guildId, message, actor) {
    const redis = getRedis();
    const requestId = randomUUID();
    // The bot checks the message against the channel's blocked terms first.
    await redis.publish(
      'twitchchat:command',
      JSON.stringify({ guildId, type: 'deckSay', payload: { message, actor }, requestId }),
    );
    const deadline = Date.now() + SAY_WAIT_MS;
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      const raw = await redis.get(`twitchchat:result:${requestId}`).catch(() => null);
      if (!raw) continue;
      try {
        const answer = JSON.parse(raw) as { ok?: unknown; message?: unknown };
        return { ok: answer.ok === true, message: String(answer.message ?? '') };
      } catch {
        return null;
      }
    }
    return null;
  },
  async readStatus(guildId) {
    const raw = await getRedis()
      .get(bonkOverlayKey(guildId))
      .catch(() => null);
    return freshBonkOverlayStatus(parseBonkOverlayStatus(raw));
  },
  allowed: (guildId, kind) => deckPressAllowed(guildId, kind),
  audit: writeAuditLog,
  modLog: async (entry) => {
    await prisma.twitchModLog.create({ data: entry });
  },
  newId: () => randomUUID(),
};

/** The channel's saved settings (null when Twitch chat isn't set up or doesn't parse). */
export async function loadDeckConfig(guildId: string): Promise<TwitchChatConfig | null> {
  const row = await prisma.guildModuleConfig.findUnique({
    where: { guildId_module: { guildId, module: 'TWITCH_CHAT' } },
    select: { config: true },
  });
  const parsed = twitchChatConfigSchema.safeParse(row?.config ?? {});
  return parsed.success ? parsed.data : null;
}

/** The log's actor, like the TTS mod page's: "dashboard:<discord id>" or "modpage:<twitch login>". */
export const deckActor = (who: DeckPresser) =>
  who.kind === 'dashboard' ? `dashboard:${who.userId}` : `modpage:${who.login}`;

export async function runDeckPress(
  input: {
    guildId: string;
    action: TwitchDeckAction;
    /** The button's label ("Test" for the editor's test of an unsaved button). */
    label: string;
    buttonId: string | null;
    confirm: boolean;
    config: Pick<TwitchChatConfig, 'modelActions'>;
    who: DeckPresser;
  },
  deps: DeckPressDeps = prismaDeckDeps,
): Promise<DeckPressResult> {
  const { guildId, action, who } = input;
  // Going live and ending the stream take a second tap in the deck (DeckPanel
  // arms the button and only sends it on the second tap). Here it's only a
  // flag: a press without it never reaches OBS, but this is a guard against
  // slips, not a security check, since whoever presses may press it anyway.
  if (deckActionNeedsConfirm(action) && !input.confirm) {
    return {
      ok: false,
      reason: 'confirm',
      message:
        action.type === 'stream' && action.mode === 'start'
          ? 'Tap again to go live.'
          : 'Tap again to end the stream.',
    };
  }
  if (!(await deps.allowed(guildId, who.kind))) {
    return {
      ok: false,
      reason: 'rate_limited',
      message: 'That’s a lot of presses. Wait a few seconds.',
    };
  }
  const by = who.kind === 'dashboard' ? 'Dashboard' : `${who.name} (mod)`;
  const pressId = deps.newId();
  const plan = planDeckPress(action, { modelActions: input.config.modelActions, pressId, by });
  if (plan.kind === 'error') return { ok: false, reason: 'gone', message: plan.message };

  let result: DeckPressResult;
  if (plan.kind === 'say') {
    let answer: Awaited<ReturnType<DeckPressDeps['say']>>;
    try {
      answer = await deps.say(guildId, plan.message, deckActor(who));
    } catch {
      return {
        ok: false,
        reason: 'error',
        message: 'Couldn’t reach the bot. Try again in a moment.',
      };
    }
    result = answer
      ? answer.ok
        ? { ok: true, message: 'Sent to chat.' }
        : { ok: false, reason: 'error', message: answer.message || 'The bot couldn’t say that.' }
      : { ok: true, warn: true, message: 'Sent to the bot. It didn’t answer yet, so check chat.' };
    if (!result.ok) return result;
  } else {
    try {
      await deps.push(guildId, plan.event);
    } catch {
      return { ok: false, reason: 'error', message: 'Couldn’t send it. Try again in a moment.' };
    }
    const status = await deps.readStatus(guildId).catch(() => null);
    const note = deckPressNote(plan, status, who.kind);
    result = {
      ok: true,
      message: note ?? deckSentMessage(plan, deckStatusApp(status)),
      ...(note ? { warn: true } : {}),
      ...(plan.kind === 'obs' ? { pressId } : {}),
    };
  }

  // Logged once it went out; a log that fails to write mustn't undo the press.
  const summary = deckActionSummary(action, input.config.modelActions);
  await Promise.all([
    who.kind === 'dashboard' && action.type === 'stream'
      ? deps
          .audit({
            guildId,
            userId: who.userId,
            action: `twitch.deck.stream_${action.mode}`,
            module: 'TWITCH_CHAT',
            after: { button: input.buttonId, label: input.label },
          })
          .catch(() => undefined)
      : undefined,
    who.kind === 'mod'
      ? deps
          .modLog({
            guildId,
            kind: 'deck',
            action: action.type,
            detail: `Pressed “${input.label}” (${summary}) on the mod deck`.slice(0, 500),
            actor: deckActor(who),
            data: { button: input.buttonId ?? '', via: 'mod-deck', moderatorId: who.twitchUserId },
          })
          .catch(() => undefined)
      : undefined,
  ]);
  return result;
}
