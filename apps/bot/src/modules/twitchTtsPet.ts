import { prisma } from '@refx/database';
import {
  TWITCH_DEFAULT_LOOKALIKES,
  TWITCH_TTS_MAX_AGE_MINUTES,
  ttsPetLine,
  ttsPetSentKey,
} from '@refx/shared';
import { findBlockedTerm } from '../lib/twitchChat/filters';
import { hasBlockedWord } from '../lib/twitchChat/tts';
import type { ChannelState, ChatRuntime } from './twitchChatRuntime';

/**
 * The stream pet: a chat widget (StreamElements and the like) that shows a
 * bubble when "!say <message>" is sent in chat. The overlay says when a
 * message's sound starts, and the bot sends that command, so the pet shows
 * the words while they're read. Only messages the overlay is playing get
 * here, so they went through the filters (and a mod's approval).
 */

/** Tries when the bot has no chat messages left to send for a moment. */
export const PET_SEND_TRIES = 3;
export const PET_RETRY_MS = 1_000;
/** A clip that ended longer ago than this isn't news any more. */
export const PET_LATE_MS = 60_000;
const SENT_TTL_SECONDS = TWITCH_TTS_MAX_AGE_MINUTES * 60 + 600;

function parse(raw: string): { guildId: string; id: string } | null {
  try {
    const { guildId, id } = JSON.parse(raw) as Record<string, unknown>;
    return typeof guildId === 'string' && typeof id === 'string' && guildId && id
      ? { guildId, id }
      : null;
  } catch {
    return null;
  }
}

/** Send the pet's command for the message that just started. Once per message; never throws. */
export async function tellPet(rt: ChatRuntime, states: ChannelState[], raw: string): Promise<void> {
  const started = parse(raw);
  const state = started && states.find((s) => s.guildId === started.guildId);
  if (!started || !state) return;
  const { tts } = state.config;
  if (!tts.enabled || !tts.pet.enabled) return;
  try {
    // A short clip can be over by now; a skipped or refunded one isn't shown.
    const row = await prisma.twitchTtsMessage.findFirst({
      where: {
        id: started.id,
        guildId: state.guildId,
        OR: [
          { status: 'playing' },
          { status: 'played', playedAt: { gte: new Date(Date.now() - PET_LATE_MS) } },
        ],
      },
      select: { text: true },
    });
    const line = row && ttsPetLine(row.text, tts.pet);
    if (!line) return;
    // Checked again: a word may have been blocked while the message waited.
    const lookalikes = { ...TWITCH_DEFAULT_LOOKALIKES, ...(state.blocked.lookalikes ?? {}) };
    if (
      hasBlockedWord(row.text, tts.blockedWords, lookalikes) ||
      findBlockedTerm(state.blocked, row.text)
    )
      return;
    // A clip given back and read again (the OBS source was hidden) isn't shown twice.
    const key = ttsPetSentKey(started.id);
    if ((await rt.ctx.redis.set(key, '1', 'EX', SENT_TTL_SECONDS, 'NX')) !== 'OK') return;
    for (let tries = 1; ; tries++) {
      // Only 'budget' is worth another try: anything else may have reached chat.
      if ((await rt.send(state, line)) !== 'budget' || tries >= PET_SEND_TRIES) return;
      await new Promise((resolve) => setTimeout(resolve, PET_RETRY_MS));
    }
  } catch (err) {
    rt.ctx.logger.warn({ err, channel: state.login }, 'Twitch TTS pet message failed');
  }
}
