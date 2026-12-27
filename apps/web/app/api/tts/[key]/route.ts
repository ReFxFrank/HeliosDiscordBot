import { prisma, verifyOverlayLinkKey } from '@refx/database';
import {
  TTS_LEASE_GRACE_MS,
  TWITCH_TTS_STARTED_CHANNEL,
  ttsOverlayKey,
  ttsPausedKey,
  twitchChatConfigSchema,
  type TwitchTtsStarted,
} from '@refx/shared';
import { getRedis } from '../../../../lib/redis';
import { parseTtsOverlayRequest } from '../../../../lib/twitch-tts';

export const dynamic = 'force-dynamic';

/**
 * The OBS text to speech overlay's API (the link's secret key is the only auth).
 * POST {action: "next"}: lease the oldest queued message (one at a time per channel).
 * POST {action: "started", id}: its sound just began (the bot tells the stream pet in chat).
 * POST {action: "state", id}: is it still playing? Also keeps its lease alive.
 * POST {action: "done", id, result: "played"|"error"}: finish it.
 * POST {action: "release", id}: give it back unplayed (requeued, the try not counted).
 * Every call refreshes the "overlay connected" heartbeat the dashboard shows.
 */

const NO_STORE = { 'Cache-Control': 'no-store' };
const json = (data: unknown, status = 200) => Response.json(data, { status, headers: NO_STORE });

interface Leased {
  id: string;
  userName: string;
  text: string;
  durationMs: number;
}

async function settings(guildId: string) {
  const row = await prisma.guildModuleConfig.findUnique({
    where: { guildId_module: { guildId, module: 'TWITCH_CHAT' } },
    select: { config: true, enabled: true },
  });
  const parsed = twitchChatConfigSchema.safeParse(row?.config ?? {});
  const tts = parsed.success ? parsed.data.tts : twitchChatConfigSchema.parse({}).tts;
  return {
    on: Boolean(row?.enabled) && parsed.success && tts.enabled,
    volume: tts.volume,
    maxSeconds: tts.maxSeconds,
    pet: tts.pet.enabled,
  };
}

/**
 * Mark the oldest queued message as playing and return it, unless one is
 * already playing. The advisory lock makes concurrent overlays take turns, so
 * the "nothing playing" check and the claim can't interleave; SKIP LOCKED
 * keeps the claim from waiting on a row the bot is updating.
 */
async function lease(guildId: string): Promise<Leased | null> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`twitchtts:lease:${guildId}`}::text))`;
    const rows = await tx.$queryRaw<Leased[]>`
      UPDATE "TwitchTtsMessage"
      SET "status" = 'playing',
          "leaseUntil" = timezone('UTC', NOW()) + ("durationMs" + ${TTS_LEASE_GRACE_MS}::int) * INTERVAL '1 millisecond',
          "attempts" = "attempts" + 1
      WHERE "id" = (
        SELECT "id" FROM "TwitchTtsMessage"
        WHERE "guildId" = ${guildId}
          AND "status" = 'queued'
          AND NOT EXISTS (
            SELECT 1 FROM "TwitchTtsMessage"
            WHERE "guildId" = ${guildId} AND "status" = 'playing'
          )
        ORDER BY "createdAt" ASC
        LIMIT 1
        FOR UPDATE SKIP LOCKED
      )
      AND "status" = 'queued'
      RETURNING "id", "userName", "text", "durationMs"`;
    return rows[0] ?? null;
  });
}

export async function POST(request: Request, { params }: { params: Promise<{ key: string }> }) {
  const guildId = await verifyOverlayLinkKey((await params).key, 'tts');
  if (!guildId) return json({ error: 'Not found' }, 404);
  const body = parseTtsOverlayRequest(await request.json().catch(() => null));
  if (!body) return json({ error: 'Bad request' }, 400);

  const redis = getRedis();
  await redis.set(ttsOverlayKey(guildId), String(Date.now()), 'EX', 30).catch(() => undefined);
  const config = await settings(guildId);

  if (body.action === 'next') {
    const paused = !config.on || (await redis.get(ttsPausedKey(guildId)).catch(() => null)) === '1';
    const base = { paused, volume: config.volume, maxSeconds: config.maxSeconds };
    if (paused) return json({ ...base, item: null });
    const row = await lease(guildId);
    return json({
      ...base,
      item: row
        ? { id: row.id, name: row.userName, text: row.text, durationMs: Number(row.durationMs) }
        : null,
    });
  }

  if (body.action === 'started') {
    // Nothing to tell anyone without a pet. The bot checks the message itself.
    if (!config.on || !config.pet) return json({ ok: true });
    const started: TwitchTtsStarted = { guildId, id: body.id };
    const sent = await redis
      .publish(TWITCH_TTS_STARTED_CHANNEL, JSON.stringify(started))
      .then(() => true)
      .catch(() => false);
    return json({ ok: sent });
  }

  if (body.action === 'state') {
    // Never shortens the lease it got for the whole clip; just keeps it ahead of now.
    // UTC like Prisma's DateTime columns, because the bot compares leases with its own clock.
    const count = await prisma.$executeRaw`
      UPDATE "TwitchTtsMessage"
      SET "leaseUntil" = GREATEST(
        COALESCE("leaseUntil", timezone('UTC', NOW())),
        timezone('UTC', NOW()) + ${TTS_LEASE_GRACE_MS}::int * INTERVAL '1 millisecond'
      )
      WHERE "id" = ${body.id} AND "guildId" = ${guildId} AND "status" = 'playing'`;
    return json({ playing: count === 1, volume: config.volume });
  }

  if (body.action === 'release') {
    // The overlay can't play it (browser tab waiting for a click, OBS source
    // hidden, page closing): back in line without using up one of its tries
    // (every lease added one, so a playing row has attempts >= 1).
    const { count } = await prisma.twitchTtsMessage.updateMany({
      where: { id: body.id, guildId, status: 'playing', attempts: { gt: 0 } },
      data: { status: 'queued', leaseUntil: null, attempts: { decrement: 1 } },
    });
    return json({ ok: count === 1 });
  }

  const played = body.result === 'played';
  const { count } = await prisma.twitchTtsMessage.updateMany({
    where: { id: body.id, guildId, status: 'playing' },
    data: played
      ? { status: 'played', playedAt: new Date(), leaseUntil: null }
      : { status: 'failed', leaseUntil: null },
  });
  return json({ ok: count === 1 });
}
