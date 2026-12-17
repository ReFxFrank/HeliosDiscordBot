import {
  prisma,
  twitchChannelLogin,
  twitchChannelTaken,
  twitchSettingsHoldClaim,
  withTwitchChannelLock,
} from '@refx/database';
import { applyModuleConfig, type ActionResult } from './config-core';

/**
 * One Twitch channel per server, on every dashboard path that writes Twitch
 * settings (the Twitch pages, the generic module save, config import) or
 * switches Twitch on. The rules live in @refx/database (twitchChannelOwner).
 *
 * Not a 'use server' file on purpose: these take a trusted user id and must
 * only ever be called from server actions that already checked access.
 */

export function twitchChannelTakenMessage(channel: string): string {
  return `Another server already uses the Twitch channel “${channel}”, and each channel can only be linked to one server. If it’s yours, remove it from the other server first.`;
}

/** Why this server can't use `channel` (null: it can). */
export async function twitchChannelProblem(
  guildId: string,
  channel: string,
): Promise<string | null> {
  return (await twitchChannelTaken(prisma, guildId, channel))
    ? twitchChannelTakenMessage(channel)
    : null;
}

export interface SavedTwitchSettings {
  /** The channel they name (null: none). */
  channel: string | null;
  enabled: boolean;
  /** Whether they still hold their channel (Twitch on, or off for under 30 days). */
  holdsClaim: boolean;
}

/** This server's saved Twitch settings, as far as channel claims go (null: none saved). */
export async function savedTwitchSettings(guildId: string): Promise<SavedTwitchSettings | null> {
  const row = await prisma.guildModuleConfig.findUnique({
    where: { guildId_module: { guildId, module: 'TWITCH_CHAT' } },
    select: { config: true, enabled: true, updatedAt: true },
  });
  if (!row) return null;
  const config = row.config;
  const channel =
    config && typeof config === 'object' && !Array.isArray(config)
      ? twitchChannelLogin((config as Record<string, unknown>).channel)
      : null;
  return {
    channel,
    enabled: row.enabled === true,
    // updatedAt always comes back as a Date from Postgres; without one there
    // is no way to tell the claim lapsed, so it keeps counting as held.
    holdsClaim:
      !(row.updatedAt instanceof Date) ||
      twitchSettingsHoldClaim({ enabled: row.enabled === true, updatedAt: row.updatedAt }),
  };
}

/** The channel this server's saved Twitch settings name (null: none). */
export async function savedTwitchChannel(guildId: string): Promise<string | null> {
  return (await savedTwitchSettings(guildId))?.channel ?? null;
}

/**
 * Validate and write a whole Twitch settings blob. Naming a new channel is
 * checked and written under that channel's lock, so two servers saving the
 * same channel at once can't both get it. Keeping the channel already saved
 * is not checked while this server still holds it, so a server can always
 * edit its other settings, even with an old duplicate somewhere.
 *
 * Once its claim has lapsed (Twitch off and untouched for 30 days) it is
 * checked like a new channel: any save refreshes the settings' last-changed
 * time, which would otherwise revive the old claim, with its old "named
 * first" date, over a server that has taken the channel since.
 */
export async function applyTwitchChatConfig(
  guildId: string,
  input: unknown,
  userId: string,
  /** `deckDevices: 'write'`: the Frog Deck device actions only (see applyModuleConfig). */
  options: { deckDevices?: 'keep' | 'write' } = {},
): Promise<ActionResult> {
  const channel =
    input && typeof input === 'object' && !Array.isArray(input)
      ? twitchChannelLogin((input as Record<string, unknown>).channel)
      : null;
  const saved = channel ? await savedTwitchSettings(guildId) : null;
  if (!channel || (saved?.channel === channel && saved.holdsClaim)) {
    return applyModuleConfig(guildId, 'TWITCH_CHAT', input, userId, options);
  }
  return withTwitchChannelLock(prisma, channel, async () => {
    const problem = await twitchChannelProblem(guildId, channel);
    if (problem) return { ok: false, error: problem };
    return applyModuleConfig(guildId, 'TWITCH_CHAT', input, userId, options);
  });
}

/**
 * Why Twitch can't be switched on for this server (null: it can): its saved
 * channel now belongs to another server, for example one that took it while
 * this server's claim had lapsed.
 */
export async function twitchEnableProblem(guildId: string): Promise<string | null> {
  const channel = await savedTwitchChannel(guildId);
  return channel ? twitchChannelProblem(guildId, channel) : null;
}
