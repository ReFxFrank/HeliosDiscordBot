'use server';

import { revalidatePath } from 'next/cache';
import { prisma } from '@refx/database';
import { TWITCH_POINTS_MAX } from '@refx/shared';
import { assertCanManage, requireSession } from './auth-guards';
import { writeAuditLog } from './audit';
import type { ActionResult } from './config-core';

const fmt = (n: number) => n.toLocaleString('en-US');

/** Add to (negative = take away) or set one viewer's points. */
export async function adjustViewerPoints(
  guildId: string,
  userId: string,
  mode: 'add' | 'set',
  amount: number,
): Promise<ActionResult> {
  const session = await requireSession();
  await assertCanManage(session, guildId);
  if (mode !== 'add' && mode !== 'set') return { ok: false, error: 'Unknown change.' };
  if (typeof userId !== 'string' || !/^\d{1,25}$/.test(userId)) {
    return { ok: false, error: 'Unknown viewer.' };
  }
  if (!Number.isInteger(amount) || Math.abs(amount) > TWITCH_POINTS_MAX) {
    return { ok: false, error: `Use a whole number up to ${fmt(TWITCH_POINTS_MAX)}.` };
  }
  if (mode === 'set' && amount < 0) return { ok: false, error: 'Points can’t go below 0.' };
  if (mode === 'add' && amount === 0) return { ok: false, error: 'Enter an amount to add.' };

  const before = await prisma.twitchViewer.findUnique({
    where: { guildId_userId: { guildId, userId } },
    select: { login: true, points: true },
  });
  if (!before) return { ok: false, error: 'That viewer isn’t tracked any more.' };

  let after: number;
  if (mode === 'set') {
    after = (
      await prisma.twitchViewer.update({
        where: { guildId_userId: { guildId, userId } },
        data: { points: amount },
        select: { points: true },
      })
    ).points;
  } else {
    // One statement, so a payout from chat landing at the same time isn't lost.
    const rows = await prisma.$queryRaw<{ points: number }[]>`
      UPDATE "TwitchViewer"
      SET "points" = GREATEST(0, LEAST("points"::bigint + ${amount}::bigint, ${TWITCH_POINTS_MAX}::bigint))::int,
          "updatedAt" = NOW()
      WHERE "guildId" = ${guildId} AND "userId" = ${userId}
      RETURNING "points"`;
    const row = rows[0];
    if (!row) return { ok: false, error: 'That viewer isn’t tracked any more.' };
    after = row.points;
  }

  const action = mode === 'set' ? 'set' : amount > 0 ? 'add' : 'remove';
  const detail =
    mode === 'set'
      ? `Set to ${fmt(after)} (was ${fmt(before.points)})`
      : `${amount > 0 ? '+' : '−'}${fmt(Math.abs(amount))} (${fmt(before.points)} → ${fmt(after)})`;
  await Promise.all([
    writeAuditLog({
      guildId,
      userId: session.user.id,
      action: 'twitch.points.adjust',
      module: 'TWITCH_CHAT',
      before: { userId, login: before.login, points: before.points },
      after: { points: after, mode, amount },
    }).catch(() => undefined),
    prisma.twitchModLog
      .create({
        data: {
          guildId,
          kind: 'points',
          action,
          detail,
          userLogin: before.login,
          userId,
          actor: `dashboard:${session.user.id}`,
        },
      })
      .catch(() => undefined),
  ]);
  revalidatePath(`/servers/${guildId}/twitch/points`, 'layout');
  return { ok: true };
}

/** Zero everyone's points or watch time. */
export async function resetViewerPoints(
  guildId: string,
  what: 'points' | 'watch',
): Promise<ActionResult> {
  const session = await requireSession();
  await assertCanManage(session, guildId);
  if (what !== 'points' && what !== 'watch') return { ok: false, error: 'Unknown reset.' };

  const [totals] = await prisma.$queryRaw<{ viewers: number; points: number; watch: number }[]>`
    SELECT COUNT(*)::int AS viewers,
           COALESCE(SUM("points"), 0)::float8 AS points,
           COALESCE(SUM("watchSeconds"), 0)::float8 AS watch
    FROM "TwitchViewer" WHERE "guildId" = ${guildId}`;
  const result = await prisma.twitchViewer.updateMany({
    where:
      what === 'points' ? { guildId, points: { gt: 0 } } : { guildId, watchSeconds: { gt: 0 } },
    data: what === 'points' ? { points: 0 } : { watchSeconds: 0 },
  });

  const label = what === 'points' ? 'points' : 'watch time';
  const detail =
    what === 'points'
      ? `Reset everyone’s points (${fmt(result.count)} viewers, ${fmt(totals?.points ?? 0)} in total)`
      : `Reset everyone’s watch time (${fmt(result.count)} viewers, ${fmt(Math.round((totals?.watch ?? 0) / 3600))}h in total)`;
  await Promise.all([
    writeAuditLog({
      guildId,
      userId: session.user.id,
      action: 'twitch.points.reset',
      module: 'TWITCH_CHAT',
      before: {
        what: label,
        viewers: totals?.viewers ?? 0,
        points: totals?.points ?? 0,
        watchSeconds: totals?.watch ?? 0,
      },
      after: { what: label, reset: result.count },
    }).catch(() => undefined),
    prisma.twitchModLog
      .create({
        data: {
          guildId,
          kind: 'points',
          action: 'reset',
          detail,
          actor: `dashboard:${session.user.id}`,
        },
      })
      .catch(() => undefined),
  ]);
  revalidatePath(`/servers/${guildId}/twitch/points`, 'layout');
  return { ok: true };
}
