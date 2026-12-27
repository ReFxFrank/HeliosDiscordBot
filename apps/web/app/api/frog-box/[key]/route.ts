import { prisma, verifyOverlayLinkKey } from '@refx/database';
import {
  frogEventsAfter,
  frogOverlaySettings,
  pollFrogEvents,
  type FrogOverlaySettings,
} from '@refx/shared';
import {
  FROG_POLL_MAX_BODY_BYTES,
  parseFrogPoll,
  type FrogOverlayReply,
} from '../../../../lib/frog-overlay';
import { getRedis } from '../../../../lib/redis';

export const dynamic = 'force-dynamic';

/**
 * The frog box overlay's API (the link's secret key is the only auth).
 * POST {played, instance, obs, after}: keep the "overlay open" marker, save
 * how far this copy has played (chat waits for that), and get the events after
 * `after` with the settings. `after: null` (just opened) gets no events, only
 * the newest number, so old ones never replay. The overlay polls about once a
 * second: one settings read and one Redis script per call.
 *
 * Works while the frog box is switched off: only the bot and the dashboard's
 * test button push events, so she can set OBS up first, and boxes already on
 * their way when she turns it off still play.
 */

const NO_STORE = { 'Cache-Control': 'no-store' };
const json = (data: unknown, status = 200) => Response.json(data, { status, headers: NO_STORE });

/** The saved settings, or null when the database couldn't be read. */
async function loadSettings(guildId: string): Promise<FrogOverlaySettings | null> {
  try {
    const row = await prisma.guildModuleConfig.findUnique({
      where: { guildId_module: { guildId, module: 'TWITCH_CHAT' } },
      select: { config: true },
    });
    // Only this section, kept in range field by field: a mistake elsewhere in
    // the config must not move her frogs.
    const config = row?.config as { frogBox?: unknown } | null | undefined;
    return frogOverlaySettings(config?.frogBox);
  } catch {
    return null;
  }
}

/** The body as JSON, null when it's too big or isn't JSON. */
async function readBody(request: Request): Promise<unknown> {
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > FROG_POLL_MAX_BODY_BYTES) return null;
  const text = await request.text().catch(() => '');
  if (!text || text.length > FROG_POLL_MAX_BODY_BYTES) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ key: string }> }) {
  const guildId = await verifyOverlayLinkKey((await params).key, 'frogs');
  if (!guildId) return json({ error: 'Not found' }, 404);
  const poll = parseFrogPoll(await readBody(request));
  if (!poll) return json({ error: 'Bad request' }, 400);

  const [polled, settings] = await Promise.all([
    // Gives up by itself when Redis hangs.
    pollFrogEvents(getRedis(), guildId, poll).catch(() => null),
    loadSettings(guildId),
  ]);
  // An error, so the overlay keeps its place and asks for the same events again.
  if (!polled || !settings) return json({ error: 'Try again' }, 503);
  return json({
    seq: polled.seq,
    cleared: polled.cleared,
    events: poll.after === null ? [] : frogEventsAfter(polled.events, poll.after),
    settings,
  } satisfies FrogOverlayReply);
}
