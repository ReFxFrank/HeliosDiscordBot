'use server';

import { revalidatePath } from 'next/cache';
import { isOverlayLinkPurpose, prisma, resetOverlayLink } from '@refx/database';
import { assertCanManage, requireSession } from './auth-guards';
import { writeAuditLog } from './audit';
import type { ActionResult } from './config-core';
import { OVERLAY_LINK_PAGES } from './overlay-links';

/**
 * Makes a new OBS link for one of a server's overlays, for when the old one
 * leaked (shown on stream, shared by mistake). The old link stops working
 * straight away; the streamer pastes the new one into OBS.
 */
export async function resetOverlayLinkAction(
  guildId: string,
  purpose: string,
): Promise<ActionResult> {
  const session = await requireSession();
  await assertCanManage(session, guildId);
  if (!isOverlayLinkPurpose(purpose)) return { ok: false, error: 'Unknown overlay.' };
  // The link's row hangs off the server's row, which exists once the bot has joined.
  const guild = await prisma.guild.findUnique({ where: { id: guildId }, select: { leftAt: true } });
  if (!guild || guild.leftAt) return { ok: false, error: 'The bot isn’t in this server.' };

  await resetOverlayLink(guildId, purpose);
  await writeAuditLog({
    guildId,
    userId: session.user.id,
    action: 'twitch.overlay_link.reset',
    module: 'TWITCH_CHAT',
    after: { purpose },
  });
  revalidatePath(`/servers/${guildId}/twitch/${OVERLAY_LINK_PAGES[purpose]}`);
  return { ok: true };
}
