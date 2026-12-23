import { Prisma } from '@refx/database';
import { z } from 'zod';
import { inTime } from './minecraft-control-state';
import { normalizeMinecraftUuid } from './minecraft-heads';
import { claimLink, type ClaimStatus, type LinkClaim, type LinkDeps } from './minecraft-link-store';

/**
 * Watch rewards in the agent's sync: codes typed in the game come in, and how
 * long the linked players watched goes back.
 *
 * A player who is online and not in `viewers` counts as not linked, and the
 * game switches their extras off. So a list that can't be read, or isn't whole,
 * is left out and never sent short.
 */

const CLAIMS_MAX = 10;
/** For everything here. The claims get the first part, so the viewers always have time left. */
export const WATCH_TIMEOUT_MS = 2_000;
const CLAIMS_TIMEOUT_MS = 1_200;

/** A claim, with the player and the code exactly as they were sent: the agent looks for those. */
export interface AgentClaim extends LinkClaim {
  sent: { uuid: string; code: string };
}

export interface WatchReply {
  claims: { uuid: string; code: string; status: ClaimStatus }[];
  viewers?: { uuid: string; id: string; login: string; minutes: number }[];
}

const claimSchema = z.object({
  uuid: z.string().max(64),
  name: z.string().regex(/^[A-Za-z0-9_]{1,16}$/),
  code: z.string().min(1).max(16),
});

/** The request's `watch` part, or null when there is none that can be used. Never a reason to refuse the rest. */
export function readWatch(value: unknown): AgentClaim[] | null {
  const claims = (value as { claims?: unknown } | null | undefined)?.claims;
  if (!Array.isArray(claims)) return null;
  const seen = new Set<string>();
  return claims.slice(0, CLAIMS_MAX).flatMap((entry: unknown) => {
    const parsed = claimSchema.safeParse(entry);
    const uuid = parsed.success ? normalizeMinecraftUuid(parsed.data.uuid) : null;
    if (!parsed.success || !uuid) return [];
    const { name, code } = parsed.data;
    const key = `${uuid} ${code}`;
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ uuid, name, code, sent: { uuid: parsed.data.uuid, code } }];
  });
}

/** The last complaint logged, so a table that stays unreadable is one line and not one every 2 seconds. */
let lastTrouble = '';
function logTrouble(part: string, error: unknown): void {
  // Never the whole error: Redis puts the command, and so a code, in it.
  const text = `${part}: ${error instanceof Error ? error.message : 'unknown error'}`;
  if (text === lastTrouble) return;
  lastTrouble = text;
  console.error(`[minecraft watch] ${text}`);
}

async function readViewers(
  { db, guildId }: Omit<LinkDeps, 'store'>,
  players: readonly { uuid: string }[],
): Promise<NonNullable<WatchReply['viewers']>> {
  if (players.length === 0) return [];
  const rows = await db.$queryRaw<{ uuid: string; id: string; login: string; seconds: number }[]>`
    SELECT l."minecraftUuid" AS "uuid", l."twitchUserId" AS "id",
           COALESCE(v."login", l."twitchLogin") AS "login",
           COALESCE(v."watchSeconds", 0) AS "seconds"
    FROM "MinecraftLink" l
    LEFT JOIN "TwitchViewer" v ON v."guildId" = l."guildId" AND v."userId" = l."twitchUserId"
    WHERE l."guildId" = ${guildId}
      AND l."minecraftUuid" IN (${Prisma.join(players.map((player) => player.uuid))})`;
  return rows.map(({ uuid, id, login, seconds }) => ({
    uuid,
    id,
    login,
    minutes: Math.floor(seconds / 60),
  }));
}

/**
 * The answer's `watch` part. Runs after the sync itself and outside its
 * transaction, never throws, and takes 2 seconds at most, so a kick or a
 * restart never waits for it or fails with it.
 *
 * `players` is this request's own list, or null when it couldn't be read.
 */
export async function answerWatch(
  claims: readonly AgentClaim[],
  players: readonly { uuid: string }[] | null,
  deps: LinkDeps,
): Promise<WatchReply> {
  const started = performance.now();
  const answered: WatchReply['claims'] = [];
  const work = async () => {
    // One after the other: two of them may be about the same viewer.
    for (const claim of claims) {
      try {
        answered.push({ ...claim.sent, status: await claimLink(deps, claim) });
      } catch (error) {
        logTrouble('a code was not checked', error);
      }
    }
  };
  if (claims.length > 0) {
    await inTime(work(), CLAIMS_TIMEOUT_MS, () => new Error('took too long')).catch(
      (error: unknown) => logTrouble('codes were not checked', error),
    );
  }
  // A copy: a claim that finishes later is answered when it's asked again.
  const reply: WatchReply = { claims: [...answered] };
  if (!players) return reply;
  try {
    reply.viewers = await inTime(
      readViewers(deps, players),
      WATCH_TIMEOUT_MS - (performance.now() - started),
      () => new Error('took too long'),
    );
    lastTrouble = '';
  } catch (error) {
    logTrouble('watch time was not read', error);
  }
  return reply;
}
