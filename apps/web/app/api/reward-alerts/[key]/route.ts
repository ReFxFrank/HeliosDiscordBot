import { prisma, verifyOverlayLinkKey } from '@refx/database';
import {
  REWARD_ALERTS_OVERLAY_TTL_SECONDS,
  rewardAlertsKey,
  rewardAlertsOverlayKey,
  rewardAlertsSeqKey,
  twitchChatConfigSchema,
} from '@refx/shared';
import { getRedis } from '../../../../lib/redis';
import {
  DEFAULT_REWARD_ALERTS_SETTINGS,
  REWARD_ALERTS_MAX_BODY_BYTES,
  parseRewardAlertsPoll,
  rewardAlertsReply,
  rewardAlertsSettings,
  type RewardAlertsSettings,
} from '../../../../lib/reward-alerts';

export const dynamic = 'force-dynamic';

/**
 * The OBS reward alerts overlay's API (the link's secret key is the only
 * auth). POST {after}: keep the "overlay open" heartbeat and get the alerts
 * after `after`, with the settings the overlay needs. `after: null` (just
 * opened) gets no alerts, only the newest number, so old ones never replay.
 * The overlay polls about once a second: one settings read and one Redis
 * transaction per call.
 */

const NO_STORE = { 'Cache-Control': 'no-store' };
const json = (data: unknown, status = 200) => Response.json(data, { status, headers: NO_STORE });

/**
 * Whether the alerts are on, and their settings, or null when the database
 * couldn't be read. A failed read must not look like "switched off": the
 * reply would still move the overlay's `after` on and the real redeems in
 * this poll would never be asked for again.
 */
async function loadSettings(
  guildId: string,
): Promise<{ on: boolean; settings: RewardAlertsSettings } | null> {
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
  if (!parsed.success) return { on: false, settings: DEFAULT_REWARD_ALERTS_SETTINGS };
  const { rewards } = parsed.data;
  return {
    on: Boolean(row?.enabled) && rewards.enabled && rewards.overlay.enabled,
    settings: rewardAlertsSettings(rewards.overlay),
  };
}

/** The body as JSON, null when it's too big or isn't JSON. */
async function readBody(request: Request): Promise<unknown> {
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > REWARD_ALERTS_MAX_BODY_BYTES) return null;
  const text = await request.text().catch(() => '');
  if (!text || text.length > REWARD_ALERTS_MAX_BODY_BYTES) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ key: string }> }) {
  const guildId = await verifyOverlayLinkKey((await params).key, 'rewards');
  if (!guildId) return json({ error: 'Not found' }, 404);
  const body = parseRewardAlertsPoll(await readBody(request));
  if (!body) return json({ error: 'Bad request' }, 400);

  // One transaction, so the number and the list are read together: an alert
  // pushed in between can't be skipped or shown twice.
  const [results, loaded] = await Promise.all([
    getRedis()
      .multi()
      .set(rewardAlertsOverlayKey(guildId), '1', 'EX', REWARD_ALERTS_OVERLAY_TTL_SECONDS)
      .get(rewardAlertsSeqKey(guildId))
      .lrange(rewardAlertsKey(guildId), 0, -1)
      .exec()
      .catch(() => null),
    loadSettings(guildId),
  ]);
  const seqResult = results?.[1];
  const listResult = results?.[2];
  // Either read failed: an error, so the overlay keeps its `after` and the
  // next poll gets the same alerts.
  if (!loaded || !seqResult || !listResult || seqResult[0] || listResult[0]) {
    return json({ error: 'Try again' }, 503);
  }
  const lines = Array.isArray(listResult[1])
    ? (listResult[1] as unknown[]).filter((line): line is string => typeof line === 'string')
    : [];
  // Switched off: only the dashboard's tests show (like Bonk's, a test works
  // either way).
  return json(
    rewardAlertsReply({
      after: body.after,
      rawSeq: seqResult[1],
      lines,
      on: loaded.on,
      settings: loaded.settings,
    }),
  );
}
