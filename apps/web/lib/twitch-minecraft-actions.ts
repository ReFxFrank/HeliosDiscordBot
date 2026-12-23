'use server';

import { revalidatePath } from 'next/cache';
import { prisma } from '@refx/database';
import { writeAuditLog } from './audit';
import { assertCanManage, requireSession } from './auth-guards';
import type { ActionResult } from './config-core';
import { homeGuildId } from './dashboard-paths';
import { normalizeMinecraftUuid } from './minecraft-heads';
import { dropLinkCode } from './minecraft-link-store';
import { getRedis } from './redis';

/**
 * Remove a viewer's Minecraft link from the dashboard's Viewers page. The only
 * way out for a player who was talked into typing somebody else's code, since
 * only the Twitch viewer can unlink on /rewards/me.
 *
 * Both halves are named, so a link that changed since the page was opened stays.
 */
export async function removeMinecraftLink(
  guildId: string,
  twitchUserId: string,
  minecraftUuid: string,
): Promise<ActionResult> {
  const session = await requireSession();
  await assertCanManage(session, guildId);
  const uuid = normalizeMinecraftUuid(minecraftUuid);
  if (
    guildId !== homeGuildId() ||
    typeof twitchUserId !== 'string' ||
    !/^\d{1,25}$/.test(twitchUserId) ||
    !uuid
  ) {
    return { ok: false, error: 'Unknown link.' };
  }

  // Best effort: without this a claim still on its way could link them again.
  await dropLinkCode({ store: getRedis(), guildId }, twitchUserId).catch(() => undefined);
  const removed = await prisma.$transaction(async (tx) => {
    const [link] = await tx.minecraftLink.findMany({
      where: { guildId, twitchUserId, minecraftUuid: uuid },
    });
    if (!link) return false;
    const { count } = await tx.minecraftLink.deleteMany({
      where: { guildId, twitchUserId, minecraftUuid: uuid },
    });
    if (count === 0) return false;
    await writeAuditLog(
      {
        guildId,
        userId: session.user.id,
        action: 'twitch.minecraft.unlink',
        module: 'TWITCH_CHAT',
        before: {
          userId: twitchUserId,
          login: link.twitchLogin,
          minecraftName: link.minecraftName,
          minecraftUuid: link.minecraftUuid,
        },
      },
      tx,
    );
    return true;
  });
  revalidatePath(`/servers/${guildId}/twitch/points`, 'layout');
  return removed ? { ok: true } : { ok: false, error: 'That link is gone already.' };
}
