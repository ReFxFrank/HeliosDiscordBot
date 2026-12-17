import { prisma, verifyOverlayLinkKey } from '@refx/database';
import {
  BONK_CALIBRATING_TTL_SECONDS,
  BONK_DECK_CLAIM_TTL_SECONDS,
  bonkCalibratingKey,
  bonkDeckClaimKey,
  bonkEventsAfter,
  bonkEventsKey,
  bonkOverlayKey,
  bonkSeqKey,
  twitchChatConfigSchema,
  type TwitchBonkEvent,
} from '@refx/shared';
import { getRedis } from '../../../../lib/redis';
import { twitchAppGet } from '../../../../lib/twitch-avatars';
import {
  BONK_HEARTBEAT_LUA,
  BONK_MAX_BODY_BYTES,
  BONK_MAX_CALIBRATIONS,
  bonkEmoteStamp,
  bonkEmoteUrls,
  bonkHeartbeatArgs,
  bonkOverlayStatusFrom,
  bonkSettingsVersion,
  buildBonkSettings,
  createRaiderEmoteCache,
  parseBonkOverlayRequest,
  type BonkSettingsInput,
  type HelixChannelEmote,
} from '../../../../lib/twitch-bonk';
import type {
  BonkDeckClaimResponse,
  BonkDeliveredEvent,
  BonkOverlaySettings,
  BonkPollResponse,
} from '../../../../lib/twitch-bonk-types';
import { getChannelEmotes, peekChannelEmotes } from '../../../../lib/twitch-emotes';

export const dynamic = 'force-dynamic';

/**
 * The OBS Bonk overlay's API (the link's secret key is the only auth). The
 * overlay polls about once a second, so every call is one settings read plus
 * a few Redis commands.
 * POST {action: "poll", after, status, instance?}: keep the "overlay
 *   connected" heartbeat (with what it reports about VTube Studio) and get the
 *   events after `after`. `after: null` (just opened) gets no events, only the
 *   latest number, so old bonks are never replayed. Each open copy of the
 *   overlay sends its own instance id; a copy only replaces another copy's
 *   fresh heartbeat with a more useful one (BONK_HEARTBEAT_LUA). On closing,
 *   the overlay sends one last poll as a beacon (text/plain body) with
 *   vts "offline", which replaces its own heartbeat at once.
 *   `holder` says whether this copy's report is now the stored heartbeat.
 * POST {action: "settings"}: everything the overlay needs to throw things.
 * POST {action: "deck-claim", id}: claim a Frog Deck press before carrying it
 *   out; `claimed` is true for the first copy only (bonkDeckClaimKey).
 * POST {action: "calibration", modelId, modelName, data}: save where a model's
 *   head is. Only while a calibration started from the dashboard is running
 *   (bonkCalibratingKey), and once per start.
 */

const NO_STORE = { 'Cache-Control': 'no-store' };
const json = (data: unknown, status = 200) => Response.json(data, { status, headers: NO_STORE });

/** Most a poll waits for Twitch to list a raider's emotes (they're thrown as items otherwise). */
const RAIDER_BUDGET_MS = 2_500;

const raiderEmotes = createRaiderEmoteCache(async (broadcasterId) => {
  const answer = await twitchAppGet<{ data?: HelixChannelEmote[] }>('/chat/emotes', {
    broadcaster_id: broadcasterId,
  });
  return Array.isArray(answer?.data) ? answer.data : null;
});

/** The channel's Bonk settings and calibrations, as the settings builder takes them. */
async function loadSettingsInput(guildId: string): Promise<BonkSettingsInput> {
  const [row, calibrations] = await Promise.all([
    prisma.guildModuleConfig.findUnique({
      where: { guildId_module: { guildId, module: 'TWITCH_CHAT' } },
      select: { config: true, enabled: true },
    }),
    prisma.twitchBonkCalibration.findMany({
      where: { guildId },
      select: { modelId: true, data: true },
    }),
  ]);
  const parsed = twitchChatConfigSchema.safeParse(row?.config ?? {});
  const config = parsed.success ? parsed.data : twitchChatConfigSchema.parse({});
  return {
    on: Boolean(row?.enabled) && parsed.success && config.bonk.enabled,
    bonk: config.bonk,
    channel: config.channel ?? null,
    calibrations,
  };
}

/** The raider's emote pictures, or [] when Twitch is slow or has none. */
async function raiderImages(broadcasterId: string): Promise<string[]> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const result = await Promise.race([
    raiderEmotes.get(broadcasterId),
    new Promise<string[]>((resolve) => {
      timer = setTimeout(() => resolve([]), RAIDER_BUDGET_MS);
    }),
  ]);
  clearTimeout(timer);
  return result;
}

/** Raid throws get the raider's emotes to throw. */
async function deliver(events: TwitchBonkEvent[]): Promise<BonkDeliveredEvent[]> {
  const raiders = [
    ...new Set(
      events.flatMap((event) => (event.type === 'bonk' && event.raiderId ? [event.raiderId] : [])),
    ),
  ];
  if (raiders.length === 0) return events;
  const images = new Map(
    await Promise.all(raiders.map(async (id) => [id, await raiderImages(id)] as const)),
  );
  return events.map((event) =>
    event.type === 'bonk' && event.raiderId
      ? { ...event, images: images.get(event.raiderId) ?? [] }
      : event,
  );
}

/**
 * Mixes a stamp of the cached emote list into the settings version (and starts
 * a background lookup when that cache is cold or stale), so the overlay
 * fetches the settings again once the emotes arrive or change.
 */
function withEmoteStamp(input: BonkSettingsInput): BonkSettingsInput {
  if (!input.bonk.emotes.enabled || !input.channel) return input;
  return { ...input, emoteStamp: bonkEmoteStamp(peekChannelEmotes(input.channel)) };
}

/**
 * The body as JSON, null when it's too big or isn't JSON. Read as text whatever
 * the content type, so the overlay's goodbye beacon (text/plain) works too.
 */
async function readBody(request: Request): Promise<unknown> {
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > BONK_MAX_BODY_BYTES) return null;
  const text = await request.text().catch(() => '');
  if (!text || text.length > BONK_MAX_BODY_BYTES) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ key: string }> }) {
  const guildId = await verifyOverlayLinkKey((await params).key, 'bonk');
  if (!guildId) return json({ error: 'Not found' }, 404);
  const body = parseBonkOverlayRequest(await readBody(request));
  if (!body) return json({ error: 'Bad request' }, 400);

  if (body.action === 'poll') {
    const redis = getRedis();
    const status = bonkOverlayStatusFrom(body.status);
    // One transaction, so the sequence number and the list are read together:
    // an event pushed in between can't be skipped or delivered twice. The
    // heartbeat write is conditional (another open copy may hold a better one).
    const [results, input] = await Promise.all([
      redis
        .multi()
        .eval(BONK_HEARTBEAT_LUA, 1, bonkOverlayKey(guildId), ...bonkHeartbeatArgs(status))
        .get(bonkSeqKey(guildId))
        .lrange(bonkEventsKey(guildId), 0, -1)
        .exec()
        .catch(() => null),
      loadSettingsInput(guildId),
    ]);
    const heartbeatResult = results?.[0];
    const seqResult = results?.[1];
    const listResult = results?.[2];
    if (!seqResult || !listResult || seqResult[0] || listResult[0]) {
      return json({ error: 'Try again' }, 503);
    }
    const rawSeq = Number(seqResult[1] ?? 0);
    const raw = Array.isArray(listResult[1])
      ? (listResult[1] as unknown[]).filter((line): line is string => typeof line === 'string')
      : [];
    const events = body.after === null ? [] : bonkEventsAfter(raw, body.after);
    const seq = Math.max(
      Number.isSafeInteger(rawSeq) && rawSeq > 0 ? rawSeq : 0,
      ...events.map((event) => event.seq),
    );
    const response: BonkPollResponse = {
      on: input.on,
      seq,
      events: await deliver(events),
      settingsVersion: bonkSettingsVersion(withEmoteStamp(input)),
      holder: Boolean(heartbeatResult && !heartbeatResult[0] && Number(heartbeatResult[1]) === 1),
    };
    return json(response);
  }

  if (body.action === 'deck-claim') {
    let answer: string | null;
    try {
      answer = await getRedis().set(
        bonkDeckClaimKey(guildId, body.id),
        '1',
        'EX',
        BONK_DECK_CLAIM_TTL_SECONDS,
        'NX',
      );
    } catch {
      return json({ error: 'Try again' }, 503);
    }
    const claim: BonkDeckClaimResponse = { claimed: answer === 'OK' };
    return json(claim);
  }

  if (body.action === 'settings') {
    const input = await loadSettingsInput(guildId);
    let emotes: string[] | null = null;
    if (input.bonk.emotes.enabled) {
      emotes = input.channel
        ? await getChannelEmotes(input.channel)
            .then((groups) => bonkEmoteUrls(groups))
            .catch(() => [])
        : [];
    }
    // Stamped after the lookup, from the same cache the poll peeks at.
    const settings: BonkOverlaySettings = buildBonkSettings(withEmoteStamp(input), emotes);
    return json(settings);
  }

  // A calibration for the loaded model: only one the dashboard started (a
  // leaked overlay link can't overwrite or evict calibrations), and one save
  // per start. The ticket is taken before the write, so two saves can't both
  // pass; it's put back if the save fails, so the overlay can try again.
  const ticketKey = bonkCalibratingKey(guildId);
  let ticket: string | null;
  try {
    ticket = await getRedis().getdel(ticketKey);
  } catch {
    return json({ error: 'Try again' }, 503);
  }
  if (!ticket) return json({ error: 'No calibration was started from the dashboard' }, 403);
  const { modelId, modelName, data } = body;
  const stored = { min: { ...data.min }, max: { ...data.max } };
  try {
    const existing = await prisma.twitchBonkCalibration.findUnique({
      where: { guildId_modelId: { guildId, modelId } },
      select: { modelId: true },
    });
    if (!existing) {
      // Keep the list bounded: a new model past the limit replaces the oldest.
      const count = await prisma.twitchBonkCalibration.count({ where: { guildId } });
      if (count >= BONK_MAX_CALIBRATIONS) {
        const oldest = await prisma.twitchBonkCalibration.findMany({
          where: { guildId },
          orderBy: { updatedAt: 'asc' },
          take: count - BONK_MAX_CALIBRATIONS + 1,
          select: { modelId: true },
        });
        await prisma.twitchBonkCalibration.deleteMany({
          where: { guildId, modelId: { in: oldest.map((row) => row.modelId) } },
        });
      }
    }
    await prisma.twitchBonkCalibration.upsert({
      where: { guildId_modelId: { guildId, modelId } },
      create: { guildId, modelId, modelName, data: stored },
      update: { modelName, data: stored },
    });
  } catch {
    await getRedis()
      .set(ticketKey, ticket, 'EX', BONK_CALIBRATING_TTL_SECONDS, 'NX')
      .catch(() => undefined);
    return json({ error: 'Couldn’t save the calibration' }, 500);
  }
  return json({ ok: true });
}
