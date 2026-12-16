import { prisma } from '@refx/database';
import { botSetPresence } from './bot-presence';

/** Thrown when a save needs the server's Guild row and the bot isn't in the server. */
export const BOT_NOT_IN_GUILD = 'Forbidden: the bot isn’t in this server. Invite it first.';

/**
 * Make sure the server's Guild row exists before writing rows that point at
 * it (the foreign key). Only the bot creates Guild rows (on joining, and for
 * every server it's in when it starts), so the row is normally there already.
 * The dashboard used to create it on any save, which let a save for a server
 * the bot never joined make a row that looked like an install. Now a missing
 * row is only created when the bot's own guild set confirms it's in the
 * server (its write failed); otherwise the save is refused.
 */
export async function ensureGuildRow(guildId: string): Promise<void> {
  const row = await prisma.guild.findUnique({ where: { id: guildId }, select: { id: true } });
  if (row) return;
  if ((await botSetPresence(guildId)) !== 'present') throw new Error(BOT_NOT_IN_GUILD);
  // upsert, not create: the bot may write the row at the same moment.
  await prisma.guild.upsert({ where: { id: guildId }, update: {}, create: { id: guildId } });
}
