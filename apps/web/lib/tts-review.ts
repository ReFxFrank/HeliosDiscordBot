import { prisma } from '@refx/database';
import { writeAuditLog, type AuditEntry } from './audit';

/**
 * Approving or rejecting a TTS message that waits for a mod (status
 * 'pending'), shared by the dashboard's queue (twitch-tts-actions.ts) and the
 * mods' queue page on the viewer site (viewer-tts-queue-actions.ts), so both
 * behave exactly alike:
 *
 * - Only a waiting message moves: the update is guarded on status 'pending',
 *   so a double click, or two mods at once, change it once and the second
 *   gets "already handled".
 * - Approve makes it 'queued': the overlay picks queued messages by itself
 *   (it polls), so nothing needs nudging.
 * - Reject makes it 'rejected': the bot settles every finished message
 *   within seconds, refunding the points (and cancelling a channel point
 *   redemption) exactly once. Nothing is refunded here.
 * - Logged in the channel's TTS log, naming who did it and from where, and
 *   for the dashboard also in its audit log (that one is keyed by Discord
 *   user, which a Twitch mod on the website doesn't have).
 *
 * Server only. Callers check who may do it first.
 */

export type TtsReviewDecision = 'approve' | 'reject';

export const TTS_REVIEW_DECISIONS: readonly TtsReviewDecision[] = ['approve', 'reject'];

export const isTtsReviewDecision = (value: unknown): value is TtsReviewDecision =>
  value === 'approve' || value === 'reject';

/** Who decided: a dashboard user (Discord) or a Twitch mod on the queue page. */
export type TtsReviewer =
  | { kind: 'dashboard'; userId: string }
  | { kind: 'mod-page'; twitchUserId: string; login: string };

export type TtsReviewResult =
  | { ok: true; status: 'queued' | 'rejected' }
  /** gone: no such message on this server; handled: it isn't waiting any more. */
  | { ok: false; reason: 'gone' | 'handled' };

interface TtsReviewRow {
  status: string;
  userLogin: string;
  userId: string;
  text: string;
}

interface ModLogEntry {
  guildId: string;
  kind: 'tts';
  action: TtsReviewDecision;
  detail: string;
  userLogin: string | null;
  userId: string | null;
  actor: string;
  data?: Record<string, string>;
}

export interface TtsReviewStore {
  find(guildId: string, id: string): Promise<TtsReviewRow | null>;
  /** Moves the message on only while it's pending; how many rows changed (0 or 1). */
  decide(guildId: string, id: string, status: 'queued' | 'rejected'): Promise<number>;
  audit(entry: AuditEntry): Promise<void>;
  modLog(entry: ModLogEntry): Promise<void>;
}

export const prismaTtsReviewStore: TtsReviewStore = {
  find: (guildId, id) =>
    prisma.twitchTtsMessage.findFirst({
      where: { id, guildId },
      select: { status: true, userLogin: true, userId: true, text: true },
    }),
  decide: async (guildId, id, status) =>
    (
      await prisma.twitchTtsMessage.updateMany({
        where: { id, guildId, status: 'pending' },
        data: { status },
      })
    ).count,
  audit: writeAuditLog,
  modLog: async (entry) => {
    await prisma.twitchModLog.create({ data: entry });
  },
};

/** A message in quotes for the log, shortened. */
export const quotedTts = (text: string) => `“${text.length > 120 ? `${text.slice(0, 119)}…` : text}”`;

/** The log's actor: "dashboard:<discord id>" as before, or "modpage:<twitch login>". */
export function ttsReviewActor(reviewer: TtsReviewer): string {
  return reviewer.kind === 'dashboard' ? `dashboard:${reviewer.userId}` : `modpage:${reviewer.login}`;
}

export async function reviewTtsMessage(
  input: { guildId: string; id: string; decision: TtsReviewDecision; reviewer: TtsReviewer },
  store: TtsReviewStore = prismaTtsReviewStore,
): Promise<TtsReviewResult> {
  const { guildId, id, decision, reviewer } = input;
  const row = await store.find(guildId, id);
  if (!row) return { ok: false, reason: 'gone' };
  // Checked again by the guarded update: this only saves the write.
  if (row.status !== 'pending') return { ok: false, reason: 'handled' };
  const before = row.status;

  const status = decision === 'approve' ? 'queued' : 'rejected';
  const count = await store.decide(guildId, id, status);
  if (count === 0) return { ok: false, reason: 'handled' };

  const verb = decision === 'approve' ? 'Approved' : 'Rejected';
  const where = reviewer.kind === 'mod-page' ? ' on the mod page' : '';
  // The decision stands either way: a log that fails to write mustn't undo it.
  await Promise.all([
    reviewer.kind === 'dashboard'
      ? store
          .audit({
            guildId,
            userId: reviewer.userId,
            action: `twitch.tts.${decision}`,
            module: 'TWITCH_CHAT',
            before: { id, status: before },
            after: { count },
          })
          .catch(() => undefined)
      : undefined,
    store
      .modLog({
        guildId,
        kind: 'tts',
        action: decision,
        detail: `${verb} ${quotedTts(row.text)}${where}`.slice(0, 500),
        userLogin: row.userLogin,
        userId: row.userId,
        actor: ttsReviewActor(reviewer),
        ...(reviewer.kind === 'mod-page'
          ? { data: { messageId: id, via: 'mod-page', moderatorId: reviewer.twitchUserId } }
          : {}),
      })
      .catch(() => undefined),
  ]);
  return { ok: true, status };
}
