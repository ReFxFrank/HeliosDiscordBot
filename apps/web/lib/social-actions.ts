'use server';

import { revalidatePath } from 'next/cache';
import { prisma } from '@refx/database';
import {
  SOCIAL_MAX_PER_GUILD,
  socialSubscriptionInputSchema,
  type SocialSubscriptionInput,
} from '@refx/shared';
import { assertCanManage, requireSession } from './auth-guards';
import { ensureGuildRow } from './guild-row';
import { writeAuditLog } from './audit';
import {
  assignableRoleError,
  channelError,
  fetchActorInfo,
  fetchGuildChannelIds,
  fetchGuildRoleInfo,
  mentionRoleError,
} from './guild-targets';
import { publishLiveCommand } from './redis';
import { targetsToCheck, type AlertTargets } from './social-targets';

export interface SocialActionResult {
  ok: boolean;
  error?: string;
}

/**
 * Check the alert's channel and roles belong to THIS server, and that a live
 * role is safe for the bot to give out. Without it, a manager of one server
 * could point an alert at another server's channel (the bot is in both) or
 * have the bot hand out an Admin role. Only new or changed targets are
 * checked (see targetsToCheck).
 */
async function targetsError(
  guildId: string,
  userId: string,
  input: AlertTargets,
  saved: AlertTargets | null = null,
): Promise<string | null> {
  const check = targetsToCheck(input, saved);
  if (!check.channel && !check.mentionRole && !check.liveRole) return null;
  const [channels, roles] = await Promise.all([
    check.channel ? fetchGuildChannelIds(guildId) : null,
    check.mentionRole || check.liveRole ? fetchGuildRoleInfo(guildId) : null,
  ]);
  // Unreachable Discord skips a check rather than blocking the save; the bot
  // resolves channels and roles inside the server and refuses staff roles.
  if (channels) {
    const error = channelError(input.channelId, channels);
    if (error) return error;
  }
  if (!roles) return null;
  if (check.mentionRole && input.mentionRoleId) {
    const error = mentionRoleError(input.mentionRoleId, roles);
    if (error) return error;
  }
  if (check.liveRole && input.liveRoleId) {
    // Only a newly picked live role gets here, so the "above your own role"
    // rule always applies to it.
    const actor = await fetchActorInfo(guildId, userId);
    return assignableRoleError({
      guildId,
      roleId: input.liveRoleId,
      roles,
      actor,
      label: 'live role',
    });
  }
  return null;
}

/** Twitch needs app credentials on the host; the other platforms need none. */
function twitchConfigured(): boolean {
  return Boolean(process.env.TWITCH_CLIENT_ID && process.env.TWITCH_CLIENT_SECRET);
}

/**
 * Add an alert. The row is created here; the bot then baselines it to the
 * source's current latest item (so the backlog isn't dumped into the channel)
 * and starts polling, on the SOCIAL_SUBSCRIBE live command.
 */
export async function createSocialSubscription(
  guildId: string,
  input: SocialSubscriptionInput,
): Promise<SocialActionResult> {
  const session = await requireSession();
  await assertCanManage(session, guildId);

  const parsed = socialSubscriptionInputSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the alert details.' };
  }
  const { platform, target, channelId, mentionRoleId, message, liveRoleId, liveUserId } =
    parsed.data;
  if (platform === 'twitch' && !twitchConfigured()) {
    return {
      ok: false,
      error: 'Twitch alerts need the Twitch app credentials set on the bot host.',
    };
  }

  const existing = await prisma.socialSubscription.findMany({
    where: { guildId },
    select: { platform: true, target: true, channelId: true },
  });
  if (existing.length >= SOCIAL_MAX_PER_GUILD) {
    return {
      ok: false,
      error: `This server already has the maximum of ${SOCIAL_MAX_PER_GUILD} alerts.`,
    };
  }
  if (
    existing.some(
      (s) => s.platform === platform && s.target === target && s.channelId === channelId,
    )
  ) {
    return { ok: false, error: 'That alert already exists for this channel.' };
  }
  const targetError = await targetsError(guildId, session.user.id, {
    channelId,
    mentionRoleId,
    liveRoleId,
  });
  if (targetError) return { ok: false, error: targetError };

  await ensureGuildRow(guildId);
  const created = await prisma.socialSubscription.create({
    data: { guildId, platform, target, channelId, mentionRoleId, message, liveRoleId, liveUserId },
  });
  await writeAuditLog({
    guildId,
    userId: session.user.id,
    action: 'SOCIAL_ALERT_CREATED',
    module: 'SOCIAL',
    after: { platform, target, channelId },
  });
  await publishLiveCommand(guildId, 'SOCIAL_SUBSCRIBE', { subscriptionId: created.id });
  revalidatePath(`/servers/${guildId}/social`);
  return { ok: true };
}

/**
 * Change an alert. Channel, ping, message and live role apply on the next poll
 * (the bot reads the row fresh each time). A new source is re-baselined like a
 * new alert so its backlog isn't posted.
 */
export async function updateSocialSubscription(
  guildId: string,
  id: string,
  input: SocialSubscriptionInput,
): Promise<SocialActionResult> {
  const session = await requireSession();
  await assertCanManage(session, guildId);

  const row = await prisma.socialSubscription.findUnique({ where: { id } });
  if (!row || row.guildId !== guildId) return { ok: false, error: 'That alert no longer exists.' };

  const parsed = socialSubscriptionInputSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the alert details.' };
  }
  const { platform, target, channelId, mentionRoleId, message, liveRoleId, liveUserId } =
    parsed.data;
  const sourceChanged = platform !== row.platform || target !== row.target;
  if (sourceChanged && platform === 'twitch' && !twitchConfigured()) {
    return {
      ok: false,
      error: 'Twitch alerts need the Twitch app credentials set on the bot host.',
    };
  }
  // While a stream is live the bot is holding its alert message and live role;
  // swapping the source or role holder now would strand them.
  if (
    row.liveMessageId &&
    (sourceChanged || liveRoleId !== row.liveRoleId || liveUserId !== row.liveUserId)
  ) {
    return {
      ok: false,
      error: 'This stream is live right now. Change the source or live role after it ends.',
    };
  }

  const duplicate = await prisma.socialSubscription.findFirst({
    where: { guildId, platform, target, channelId, NOT: { id } },
    select: { id: true },
  });
  if (duplicate) return { ok: false, error: 'That alert already exists for this channel.' };
  const targetError = await targetsError(
    guildId,
    session.user.id,
    { channelId, mentionRoleId, liveRoleId },
    { channelId: row.channelId, mentionRoleId: row.mentionRoleId, liveRoleId: row.liveRoleId },
  );
  if (targetError) return { ok: false, error: targetError };

  await prisma.socialSubscription.update({
    where: { id },
    data: {
      platform,
      target,
      channelId,
      mentionRoleId,
      message,
      liveRoleId,
      liveUserId,
      ...(sourceChanged ? { lastItemId: null, liveMessageId: null } : {}),
    },
  });
  await writeAuditLog({
    guildId,
    userId: session.user.id,
    action: 'SOCIAL_ALERT_UPDATED',
    module: 'SOCIAL',
    before: {
      platform: row.platform,
      target: row.target,
      channelId: row.channelId,
      mentionRoleId: row.mentionRoleId,
      message: row.message,
      liveRoleId: row.liveRoleId,
      liveUserId: row.liveUserId,
    },
    after: { platform, target, channelId, mentionRoleId, message, liveRoleId, liveUserId },
  });
  if (sourceChanged) await publishLiveCommand(guildId, 'SOCIAL_SUBSCRIBE', { subscriptionId: id });
  revalidatePath(`/servers/${guildId}/social`);
  return { ok: true };
}

export async function deleteSocialSubscription(
  guildId: string,
  id: string,
): Promise<SocialActionResult> {
  const session = await requireSession();
  await assertCanManage(session, guildId);

  const row = await prisma.socialSubscription.findUnique({ where: { id } });
  if (!row || row.guildId !== guildId) return { ok: false, error: 'Not found.' };

  await prisma.socialSubscription.delete({ where: { id } });
  await writeAuditLog({
    guildId,
    userId: session.user.id,
    action: 'SOCIAL_ALERT_DELETED',
    module: 'SOCIAL',
    before: { platform: row.platform, target: row.target, channelId: row.channelId },
  });
  await publishLiveCommand(guildId, 'SOCIAL_UNSUBSCRIBE', { subscriptionId: id });
  revalidatePath(`/servers/${guildId}/social`);
  return { ok: true };
}
