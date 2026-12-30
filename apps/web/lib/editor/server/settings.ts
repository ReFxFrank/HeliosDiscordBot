import { prisma } from '@refx/database';
import { ensureGuildRow } from '../../guild-row';

/** Connects or disconnects Twitch in the editor only; the channel's connection itself stays. */
export async function setEditorTwitch(guildId: string, on: boolean): Promise<void> {
  await ensureGuildRow(guildId);
  await prisma.editorSettings.upsert({
    where: { guildId },
    create: { guildId, twitchOff: !on },
    update: { twitchOff: !on },
  });
}

export async function editorTwitchOff(guildId: string): Promise<boolean> {
  const row = await prisma.editorSettings.findUnique({ where: { guildId } });
  return row?.twitchOff ?? false;
}
