import { prisma, verifyOverlayLinkKey } from '@refx/database';
import {
  STREAM_ALERTS_KEPT,
  STREAM_ALERTS_OVERLAY_TTL_SECONDS,
  streamAlertsEventsKey,
  streamAlertsOverlayKey,
  streamAlertsSeqKey,
  twitchChatConfigSchema,
  type TwitchStreamAlerts,
} from '@refx/shared';
import { getRedis } from '../../../../lib/redis';
import {
  STREAM_ALERTS_MAX_BODY_BYTES,
  defaultStreamAlertsSection,
  parseStreamAlertsPoll,
  streamAlertsReply,
} from '../../../../lib/stream-alerts';

export const dynamic = 'force-dynamic';

/**
 * The Stream Alerts overlay's API (the link's secret key is the only auth).
 * POST {after, version}: keep the "overlay open" heartbeat and get the events
 * after `after`, plus the settings when the overlay's version is out of date.
 * `after: null` (just opened) gets no events, only the newest number, so old
 * ones never replay. The overlay polls about once a second: one settings read
 * and one Redis transaction per call.
 */

const NO_STORE = { 'Cache-Control': 'no-store' };
const json = (data: unknown, status = 200) => Response.json(data, { status, headers: NO_STORE });

/**
 * The section and the module's switch, or null when the database couldn't be
 * read. A failed read must not look like "switched off": the reply would
 * still move the overlay's `after` on and the events in this poll would never
 * be asked for again.
 */
async function loadSection(
  guildId: string,
): Promise<{ moduleEnabled: boolean; section: TwitchStreamAlerts } | null> {
  let row: { config: unknown; enabled: boolean } | null;
  try {
    row = await prisma.guildModuleConfig.findUnique({
      where: { guildId_module: { guildId, module: 'TWITCH_CHAT' } },
      select: { config: true, enabled: true },
    });
  } catch {
    return null;
  }
  const parsed = twitchChatConfigSchema.safeParse(row?.config ?? {});
  if (!parsed.success) return { moduleEnabled: false, section: defaultStreamAlertsSection() };
  return { moduleEnabled: Boolean(row?.enabled), section: parsed.data.streamAlerts };
}

/** The body as JSON, null when it's too big or isn't JSON. */
async function readBody(request: Request): Promise<unknown> {
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > STREAM_ALERTS_MAX_BODY_BYTES) return null;
  const text = await request.text().catch(() => '');
  if (!text || text.length > STREAM_ALERTS_MAX_BODY_BYTES) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ key: string }> }) {
  const guildId = await verifyOverlayLinkKey((await params).key, 'alerts');
  if (!guildId) return json({ error: 'Not found' }, 404);
  const poll = parseStreamAlertsPoll(await readBody(request));
  if (!poll) return json({ error: 'Bad request' }, 400);

  // One transaction, so the number and the list are read together: an event
  // pushed in between can't be skipped or played twice.
  const [results, loaded] = await Promise.all([
    getRedis()
      .multi()
      .set(streamAlertsOverlayKey(guildId), '1', 'EX', STREAM_ALERTS_OVERLAY_TTL_SECONDS)
      .get(streamAlertsSeqKey(guildId))
      .lrange(streamAlertsEventsKey(guildId), -STREAM_ALERTS_KEPT, -1)
      .exec()
      .catch(() => null),
    loadSection(guildId),
  ]);
  const seqResult = results?.[1];
  const listResult = results?.[2];
  // Either read failed: an error, so the overlay keeps its `after` and the
  // next poll gets the same events.
  if (!loaded || !seqResult || !listResult || seqResult[0] || listResult[0]) {
    return json({ error: 'Try again' }, 503);
  }
  const lines = Array.isArray(listResult[1])
    ? (listResult[1] as unknown[]).filter((line): line is string => typeof line === 'string')
    : [];
  return json(
    streamAlertsReply({
      poll,
      rawSeq: seqResult[1],
      lines,
      section: loaded.section,
      moduleEnabled: loaded.moduleEnabled,
    }),
  );
}
