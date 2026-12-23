import { DiscordAPIError, Routes } from 'discord.js';
import type { TempActionExpireJob } from '@refx/jobs';
import { isPendingTempBan, newestBanCase, recordTempBanExpired } from '../../lib/cases';
import { tempBanJobId, type JobContext } from '../../services/jobs';

/** A timer may fire this much ahead of the stored expiry and still count. */
const EARLY_MS = 1_000;

/**
 * Discord error codes meaning "the target is already gone" — safe to treat as a
 * successful reversal rather than retrying forever.
 */
const ALREADY_GONE = new Set([
  10026, // Unknown Ban
  10007, // Unknown Member
  10011, // Unknown Role
]);

/**
 * Re-throw transient/unknown REST errors so BullMQ retries the job; swallow only
 * the "already gone" cases. This prevents a transient 429/5xx from being treated
 * as success (which would leave a user banned forever while the DB records an
 * unban).
 */
function ignoreIfAlreadyGone(err: unknown): void {
  if (err instanceof DiscordAPIError && ALREADY_GONE.has(Number(err.code))) return;
  throw err;
}

/**
 * Lift a temp-ban, if it is still the newest ban on record and its time is up.
 * The timer is only a wake-up call: it can be left over from an earlier ban, or
 * be a retry that runs after someone was banned again, so the database decides.
 */
async function expireTempBan(data: TempActionExpireJob, ctx: JobContext): Promise<void> {
  const { client, logger } = ctx;
  const { guildId, userId } = data;

  const tempBan = await newestBanCase(guildId, userId);
  if (!isPendingTempBan(tempBan)) {
    logger.info({ ...data }, 'tempActionExpire: temp-ban was replaced or lifted, ban left alone');
    return;
  }
  const remainingMs = tempBan.expiresAt.getTime() - Date.now();
  if (remainingMs > EARLY_MS) {
    // An older timer. Make sure the current temp-ban has one of its own.
    await ctx.jobs.scheduleTempAction(
      { type: 'UNBAN', guildId, userId, caseId: tempBan.id },
      remainingMs,
      tempBanJobId(guildId, userId),
    );
    logger.info({ ...data }, 'tempActionExpire: a longer temp-ban is running, ban left alone');
    return;
  }

  try {
    await client.rest.delete(Routes.guildBan(guildId, userId), {
      reason: 'Temporary ban expired',
    });
  } catch (err) {
    ignoreIfAlreadyGone(err); // transient errors re-throw here -> job retries
    logger.info({ ...data }, 'tempActionExpire: user was already unbanned');
  }
  // Only runs once the unban is confirmed (or confirmed already-gone).
  if (await recordTempBanExpired(tempBan, client.user?.id ?? 'system')) {
    logger.info({ ...data }, 'Temp-ban expired and reversed');
    return;
  }

  // The temp-ban was closed while Discord was lifting it. If a new ban did
  // that, we may just have removed it, so put it back (harmless if it's there).
  const newest = await newestBanCase(guildId, userId);
  if (newest?.type === 'BAN' || isPendingTempBan(newest)) {
    await client.rest.put(Routes.guildBan(guildId, userId), {
      body: {},
      reason: `Case #${newest.caseNumber}: banned again as an earlier temp-ban expired`,
    });
    logger.info({ ...data }, 'tempActionExpire: put back a newer ban');
  }
}

/**
 * Reverse an expired temporary action. Uses REST (`client.rest`) rather than
 * cache, so any shard's worker can execute it regardless of which shard owns
 * the guild.
 */
export async function handleTempActionExpire(
  data: TempActionExpireJob,
  ctx: JobContext,
): Promise<void> {
  const { client, logger } = ctx;

  switch (data.type) {
    case 'UNBAN':
      return expireTempBan(data, ctx);

    case 'UNMUTE': {
      try {
        await client.rest.patch(Routes.guildMember(data.guildId, data.userId), {
          body: { communication_disabled_until: null },
          reason: 'Mute expired',
        });
      } catch (err) {
        ignoreIfAlreadyGone(err);
        logger.info({ ...data }, 'tempActionExpire: member gone, nothing to unmute');
      }
      return;
    }

    case 'TEMPROLE_REMOVE': {
      if (!data.roleId) return;
      try {
        await client.rest.delete(Routes.guildMemberRole(data.guildId, data.userId, data.roleId), {
          reason: 'Temporary role expired',
        });
      } catch (err) {
        ignoreIfAlreadyGone(err);
        logger.info({ ...data }, 'tempActionExpire: member/role gone, nothing to remove');
      }
      return;
    }
  }
}
