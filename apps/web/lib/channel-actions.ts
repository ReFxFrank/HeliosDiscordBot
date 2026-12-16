'use server';

import { revalidatePath } from 'next/cache';
import { assertCanManage, requireSession } from './auth-guards';
import { writeAuditLog } from './audit';
import { pickDeletableChannels } from './channel-delete';
import { fetchGuildChannelIds } from './discord-guild';

const DISCORD_API = 'https://discord.com/api/v10';

export interface DeleteChannelsResult {
  ok: boolean;
  deleted: number;
  failed: number;
  error?: string;
}

async function deleteOne(channelId: string, token: string, reason: string): Promise<boolean> {
  try {
    // channelId is already a checked snowflake; encoding is belt and braces so
    // nothing in it can ever change which Discord endpoint this hits.
    const response = await fetch(`${DISCORD_API}/channels/${encodeURIComponent(channelId)}`, {
      method: 'DELETE',
      headers: {
        Authorization: `Bot ${token}`,
        'X-Audit-Log-Reason': encodeURIComponent(reason.slice(0, 400)),
      },
    });
    return response.ok;
  } catch {
    return false;
  }
}

/**
 * Bulk-delete channels via the bot token. Re-verifies Manage-Server access
 * (which also requires the bot to be in the guild), then only deletes channels
 * Discord says belong to THIS guild — the ids come from the browser and must
 * never reach another server's channels or another Discord endpoint. Deletes
 * sequentially (kind to Discord's rate limits), audits the action, and reports
 * how many succeeded. Irreversible on Discord's side — the client confirms first.
 */
export async function deleteChannels(
  guildId: string,
  channelIds: string[],
): Promise<DeleteChannelsResult> {
  const session = await requireSession();
  await assertCanManage(session, guildId);

  const token = process.env.DISCORD_TOKEN;
  if (!token) return { ok: false, deleted: 0, failed: 0, error: 'Bot token not configured.' };

  // Live list, not the picker cache: this is the proof the channels are ours.
  const guildChannels = await fetchGuildChannelIds(guildId);
  if (!guildChannels) {
    return {
      ok: false,
      deleted: 0,
      failed: 0,
      error: 'Couldn’t check this server’s channels with Discord just now. Try again in a moment.',
    };
  }
  const pick = pickDeletableChannels(channelIds, guildChannels);
  if (!pick.ok) return { ok: false, deleted: 0, failed: 0, error: pick.error };
  const ids = pick.ids;

  const reason = `Bulk delete by ${session.user.name ?? session.user.id} via dashboard`;
  let deleted = 0;
  let failed = 0;
  for (const id of ids) {
    if (await deleteOne(id, token, reason)) deleted += 1;
    else failed += 1;
  }

  await writeAuditLog({
    guildId,
    userId: session.user.id,
    action: 'CHANNELS_DELETED',
    after: { requested: ids.length, deleted, failed, channelIds: ids },
  });

  revalidatePath(`/servers/${guildId}/channels`);
  return { ok: deleted > 0, deleted, failed };
}
