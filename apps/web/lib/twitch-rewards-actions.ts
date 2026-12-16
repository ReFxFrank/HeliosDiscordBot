'use server';

import { revalidatePath } from 'next/cache';
import {
  prisma,
  redemptionBeingChecked,
  resolveRedemption,
  signOutAllViewers,
} from '@refx/database';
import { TWITCH_POINTS_MAX } from '@refx/shared';
import { assertCanManage, requireSession } from './auth-guards';
import { writeAuditLog } from './audit';
import type { ActionResult } from './config-core';
import { isRedemptionId } from './twitch-rewards';

const ACTIONS = ['done', 'refund'] as const;
export type RewardQueueAction = (typeof ACTIONS)[number];

const page = (guildId: string) => `/servers/${guildId}/twitch/rewards`;

/** Viewer text in quotes for the log, shortened. */
const quoted = (text: string) => `“${text.length > 120 ? `${text.slice(0, 119)}…` : text}”`;

/**
 * Mark a pending redemption done, or refund it (the points go back). One
 * conditional update in the database, so a double click or two mods at once
 * resolve it once, and only that one gives the points back.
 */
export async function rewardQueueAction(
  guildId: string,
  id: string,
  action: RewardQueueAction,
): Promise<ActionResult> {
  const session = await requireSession();
  await assertCanManage(session, guildId);
  if (!(ACTIONS as readonly string[]).includes(action)) {
    return { ok: false, error: 'Unknown action.' };
  }
  if (!isRedemptionId(id)) return { ok: false, error: 'Unknown redemption.' };

  const resolved = await resolveRedemption({
    guildId,
    id,
    status: action === 'done' ? 'DONE' : 'REFUNDED',
    by: `dashboard:${session.user.id}`,
    pointsMax: TWITCH_POINTS_MAX,
    // A web redemption the bot hasn't checked may still be refunded by it:
    // Done waits for the check (Refund doesn't need to).
    ...(action === 'done' ? { onlyScreened: true } : {}),
  });
  if (!resolved) {
    revalidatePath(page(guildId));
    if (action === 'done' && (await redemptionBeingChecked(guildId, id).catch(() => false))) {
      return {
        ok: false,
        error: 'The bot is still checking that web redemption. Try again in a few seconds.',
      };
    }
    return { ok: false, error: 'That redemption isn’t waiting any more.' };
  }

  // What really went back: less than the cost when the viewer hit the points cap.
  const refunded = action === 'refund' ? resolved.refunded : 0;
  const capped = action === 'refund' && refunded < resolved.cost;
  const detail = [
    `${action === 'done' ? 'Done' : 'Refunded'}: ${resolved.rewardTitle}`,
    resolved.input ? quoted(resolved.input) : null,
    action === 'refund' && resolved.cost > 0
      ? `(+${refunded.toLocaleString('en-US')} back${capped ? `, not ${resolved.cost.toLocaleString('en-US')}: points cap` : ''})`
      : null,
  ]
    .filter(Boolean)
    .join(' ');
  await Promise.all([
    writeAuditLog({
      guildId,
      userId: session.user.id,
      action: `twitch.rewards.${action}`,
      module: 'TWITCH_CHAT',
      before: { id, status: 'PENDING' },
      after: {
        status: action === 'done' ? 'DONE' : 'REFUNDED',
        reward: resolved.rewardTitle,
        login: resolved.login,
        cost: resolved.cost,
        refunded,
      },
    }).catch((err: unknown) => console.error('Reward audit log write failed', { guildId, id, err })),
    prisma.twitchModLog
      .create({
        data: {
          guildId,
          kind: 'reward',
          action,
          detail: detail.slice(0, 500),
          userLogin: resolved.login,
          userId: resolved.userId,
          actor: `dashboard:${session.user.id}`,
        },
      })
      .catch((err: unknown) => console.error('Reward mod log write failed', { guildId, id, err })),
  ]);
  revalidatePath(page(guildId));
  return { ok: true };
}

/**
 * Sign every viewer out of this server’s viewer rewards site: sessions
 * issued before now stop working here on their next request (they still work
 * on other servers’ sites). Viewers just sign in with Twitch again.
 */
export async function signOutAllViewersAction(guildId: string): Promise<ActionResult> {
  const session = await requireSession();
  await assertCanManage(session, guildId);
  const by = `dashboard:${session.user.id}`;
  const since = await signOutAllViewers(guildId, by);
  await writeAuditLog({
    guildId,
    userId: session.user.id,
    action: 'twitch.rewards.viewers.signout',
    module: 'TWITCH_CHAT',
    after: { since: new Date(since).toISOString() },
  }).catch((err: unknown) => console.error('Viewer sign-out audit log write failed', { guildId, err }));
  revalidatePath(page(guildId));
  return { ok: true };
}
