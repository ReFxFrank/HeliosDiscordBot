import {
  handleDeckDeviceRequest,
  recordDeckDeviceHello,
  touchDeckDevice,
} from '../../../../../lib/frog-deck-device';
import { loadDeckConfig, prismaDeckDeps, runDeckPress } from '../../../../../lib/frog-deck-press';
import { clientIp } from '../../../../../lib/public-rate-limit';
import { getRedis } from '../../../../../lib/redis';
import {
  deckDeviceEndpointAllowed,
  deckDeviceIpAllowed,
} from '../../../../../lib/viewer-rate-limit';

export const dynamic = 'force-dynamic';

/**
 * The Frog Deck device's API: POST /api/deck-device/<key>/<endpoint>, where
 * the endpoint is hello, deck, status or press (docs/plans/FROG-DECK-DEVICE-API.md).
 * The key in the path is the only auth; anything wrong with it, or any
 * other endpoint, is an empty 404. Other methods get Next's 405.
 *
 * The key is never logged: a failure names only the channel.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ key: string; endpoint: string }> },
) {
  const { key, endpoint } = await params;
  try {
    return await handleDeckDeviceRequest(request, { key, endpoint }, clientIp(request.headers), {
      now: () => Date.now(),
      ipAllowed: (ip) => deckDeviceIpAllowed(ip),
      deviceAllowed: (guildId, deviceId, name) =>
        deckDeviceEndpointAllowed(guildId, deviceId, name),
      loadConfig: loadDeckConfig,
      readStatus: (guildId) => prismaDeckDeps.readStatus(guildId),
      press: (input) => runDeckPress(input, prismaDeckDeps),
      touch: (guildId, deviceId, now) => touchDeckDevice(getRedis(), guildId, deviceId, now),
      hello: (guildId, deviceId, info) =>
        recordDeckDeviceHello(getRedis(), guildId, deviceId, info),
    });
  } catch (error) {
    const guildId = /^(\d{17,20})-/.exec(key)?.[1] ?? null;
    console.error('Frog Deck device request failed', {
      guildId,
      endpoint: endpoint.slice(0, 12),
      error: error instanceof Error ? error.message : String(error),
    });
    return Response.json(
      { ok: false, reason: 'error', message: 'Something went wrong. Try again in a moment.' },
      { status: 503, headers: { 'Cache-Control': 'no-store', 'Retry-After': '10' } },
    );
  }
}
