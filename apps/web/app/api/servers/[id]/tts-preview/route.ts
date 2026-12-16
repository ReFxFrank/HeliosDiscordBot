import {
  PollyError,
  describePollyError,
  pollyCredentials,
  pollyErrorUnbilled,
  pollySynthesize,
  pollyUsageChars,
  prisma,
} from '@refx/database';
import { TTS_FALLBACK_VOICE, ttsPollyUsageKey, ttsVoiceInfo } from '@refx/shared';
import { assertCanManage, requireSession } from '../../../../../lib/auth-guards';
import { RateLimitError } from '../../../../../lib/rate-limit';
import { getRedis } from '../../../../../lib/redis';
import {
  TTS_FALLBACK_HEADER,
  TTS_FALLBACK_REASON_HEADER,
  parseTtsPreviewRequest,
  pollyGuildMonthlyCharLimit,
  pollyPreviewMonthlyCharLimit,
  releasePollyBudgets,
  reservePollyBudgets,
  ttsByteRange,
  ttsPollyGuildUsageKey,
  ttsPollyPreviewUsageKey,
  ttsPreviewLengthScale,
  ttsPreviewText,
} from '../../../../../lib/twitch-tts';
import { takeAllowances } from '../../../../../lib/usage-limits';

export const dynamic = 'force-dynamic';

type Provider = 'piper' | 'polly';

/**
 * The preview text is fixed and speed moves in 0.05 steps. Piper clips are
 * about 250 KB and Polly ones about 150 KB, so the cache stays under ~40 MB;
 * the oldest clips go first once it's full.
 */
const MAX_CACHED = 160;
const cache = new Map<string, Buffer>();

/** A finished preview: the audio, and why the built-in voice read it instead (if it did). */
interface Clip {
  audio: Buffer;
  fallback: string | null;
}
/** Why there's no clip: another one is being made, or the voice engine is offline. */
type NoClip = { busy: true } | { busy: false; error: string };
type Made = Clip | NoClip;

/**
 * Clips being made right now, per provider. Requests for the same clip share
 * one synthesis, and each provider makes only one new clip at a time: Piper
 * previews never crowd out the live TTS messages that share the engine, and
 * Polly previews can't run up the AWS bill. A Polly preview may run while a
 * Piper one is being made.
 */
const making: Record<Provider, Map<string, Promise<Made>>> = {
  piper: new Map(),
  polly: new Map(),
};
const MAX_MAKING = 1;
const ENGINE_TIMEOUT_MS = 15_000;
/** How long to wait for the Polly character counter in Redis. */
const COUNTER_TIMEOUT_MS = 3_000;

const ENGINE_OFFLINE = 'The voice engine is offline, so voices can’t be previewed right now.';

function fail(status: number, error: string): Response {
  return Response.json({ ok: false, error }, { status, headers: { 'Cache-Control': 'no-store' } });
}

async function synthesize(
  text: string,
  voice: string,
  lengthScale: number,
): Promise<Buffer | null> {
  const url = process.env.TTS_URL;
  if (!url) return null;
  try {
    const res = await fetch(`${url.replace(/\/+$/, '')}/synthesize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, voice, length_scale: lengthScale }),
      signal: AbortSignal.timeout(ENGINE_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    // Piper sends no proper Content-Type: any 2xx body is the WAV.
    const audio = Buffer.from(await res.arrayBuffer());
    return audio.length >= 44 && audio.toString('ascii', 0, 4) === 'RIFF' ? audio : null;
  } catch {
    return null;
  }
}

/** Who a preview is for: the server (and its share of Polly) and the person asking. */
interface Requester {
  guildId: string;
  userId: string;
}

/**
 * Previews that reach Amazon Polly (not ones already in the cache), per hour:
 * per person and per server. On top of each server's monthly preview budget.
 */
const POLLY_PREVIEWS_PER_USER_PER_HOUR = 20;
const POLLY_PREVIEWS_PER_GUILD_PER_HOUR = 40;

/** Any preview, per minute (the cache makes most of them free; this stops scripted loops). */
const PREVIEWS_PER_USER_PER_MINUTE = 30;
const PREVIEWS_PER_GUILD_PER_MINUTE = 60;

/** Whether the bot is in the server, so a server without it can't spend this instance's Polly. */
async function botInstalled(guildId: string): Promise<boolean> {
  const guild = await prisma.guild
    .findUnique({ where: { id: guildId }, select: { leftAt: true } })
    .catch(() => null);
  return Boolean(guild && !guild.leftAt);
}

/** `work` within the Redis wait, or 'timeout'; 'error' when it threw. */
async function withinCounterWait<T>(work: Promise<T>): Promise<T | 'timeout' | 'error'> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    work,
    new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), COUNTER_TIMEOUT_MS);
    }),
  ])
    .catch(() => 'error' as const)
    .finally(() => clearTimeout(timer));
}

/** Why a Polly preview budget refused, by its place in the list `synthesizePolly` builds. */
const BUDGET_USED_UP = [
  'this month’s Amazon Polly limit is used up',
  'this server’s share of this month’s Amazon Polly characters is used up',
  'this server’s Amazon Polly previews for this month are used up',
];

/**
 * Amazon Polly reads `text`, after reserving its characters on this month's
 * counter (shared with the bot, so previews count towards the limit too), on
 * the server's share of it, and on the server's own small preview budget, so
 * previews can never use up what live messages need. Only for servers the bot
 * is in, and only so many new clips an hour per person and per server.
 * Returns the WAV, or a plain reason (never a key) why Polly wasn't used.
 */
async function synthesizePolly(
  text: string,
  voiceId: string,
  speed: number,
  who: Requester,
): Promise<{ audio: Buffer } | { reason: string }> {
  const creds = pollyCredentials();
  if (!creds) return { reason: describePollyError(new PollyError(0, 'NotConfigured')) };
  if (!(await botInstalled(who.guildId))) return { reason: 'the bot isn’t in this server' };
  const redis = getRedis();

  const allowances = [
    {
      key: `ttspreview:polly:user:${who.userId}`,
      limit: POLLY_PREVIEWS_PER_USER_PER_HOUR,
      windowSeconds: 3600,
    },
    {
      key: `ttspreview:polly:guild:${who.guildId}`,
      limit: POLLY_PREVIEWS_PER_GUILD_PER_HOUR,
      windowSeconds: 3600,
    },
  ];
  const allowed = await withinCounterWait(takeAllowances(redis, allowances));
  if (allowed === 'timeout' || allowed === 'error') {
    return { reason: 'the usage counter isn’t reachable' };
  }
  if (allowed !== null) {
    return { reason: 'there were a lot of new previews in the last hour, try again later' };
  }

  const month = ttsPollyUsageKey();
  const budgets = [
    { key: month, limit: creds.monthlyCharLimit },
    {
      key: ttsPollyGuildUsageKey(month, who.guildId),
      limit: pollyGuildMonthlyCharLimit(creds.monthlyCharLimit, process.env),
    },
    {
      key: ttsPollyPreviewUsageKey(month, who.guildId),
      limit: pollyPreviewMonthlyCharLimit(process.env),
    },
  ];
  const chars = pollyUsageChars(text);
  const release = () => void releasePollyBudgets(redis, budgets, chars).catch(() => undefined);
  // Redis commands wait for a reconnect, so give up on the counter after a while.
  const reservation = reservePollyBudgets(redis, budgets, chars);
  const reserved = await withinCounterWait(reservation);
  if (reserved === 'timeout' || reserved === 'error') {
    // A reservation that lands later is given back.
    if (reserved === 'timeout') {
      void reservation.then((full) => full === null && release()).catch(() => {});
    }
    // Without the counter the limit can't be kept, so don't spend anything.
    return { reason: 'the usage counter isn’t reachable' };
  }
  if (reserved !== null) return { reason: BUDGET_USED_UP[reserved] ?? BUDGET_USED_UP[0]! };
  try {
    const audio = await pollySynthesize({
      text,
      voiceId,
      speed,
      signal: AbortSignal.timeout(ENGINE_TIMEOUT_MS),
    });
    return { audio };
  } catch (err) {
    // Only a call AWS refused (or never got) is surely free; keep the rest counted.
    if (pollyErrorUnbilled(err)) release();
    return { reason: describePollyError(err) };
  }
}

function remember(key: string, audio: Buffer): void {
  cache.set(key, audio);
  while (cache.size > MAX_CACHED) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

/**
 * The clip under `key` from the cache, from a synthesis already running for
 * it, or from `make` when this provider isn't busy with another clip.
 */
function clip(
  provider: Provider,
  key: string,
  make: () => Promise<Made>,
): Promise<Made> | NoClip | Clip {
  const audio = cache.get(key);
  if (audio) return { audio, fallback: null };
  const running = making[provider];
  let pending = running.get(key);
  if (!pending) {
    if (running.size >= MAX_MAKING) return { busy: true };
    pending = make().catch((): Made => ({ busy: false, error: ENGINE_OFFLINE }));
    running.set(key, pending);
    void pending.finally(() => running.delete(key));
  }
  return pending;
}

/** A Piper clip; a new one is cached. */
function piperClip(voice: string, speed: number, announceName: boolean): Promise<Made> {
  const key = `piper|${voice}|${speed}|${announceName ? 1 : 0}`;
  return Promise.resolve(
    clip('piper', key, async () => {
      const made = await synthesize(
        ttsPreviewText(announceName),
        voice,
        ttsPreviewLengthScale(speed),
      );
      if (!made) return { busy: false, error: ENGINE_OFFLINE };
      remember(key, made);
      return { audio: made, fallback: null };
    }),
  );
}

/**
 * The built-in voice's clip for a Polly fallback. Rather than refuse a Polly
 * preview because a different Piper preview is being made, wait for that one
 * and try once more.
 */
async function fallbackClip(speed: number, announceName: boolean): Promise<Made> {
  const first = await piperClip(TTS_FALLBACK_VOICE, speed, announceName);
  if ('audio' in first || !first.busy) return first;
  await Promise.allSettled([...making.piper.values()]);
  return piperClip(TTS_FALLBACK_VOICE, speed, announceName);
}

/**
 * A Polly clip; a new one is cached. When Polly can't be used (no key, limit
 * reached, AWS error) the built-in voice reads it instead, like the bot does on
 * stream, and the reason comes along. Fallback clips aren't cached under the
 * Polly key, so the next preview tries Polly again.
 */
function pollyClip(
  voice: string,
  pollyId: string,
  speed: number,
  announceName: boolean,
  who: Requester,
): Promise<Made> {
  const key = `polly|${voice}|${speed}|${announceName ? 1 : 0}`;
  return Promise.resolve(
    clip('polly', key, async () => {
      const made = await synthesizePolly(ttsPreviewText(announceName), pollyId, speed, who);
      if ('audio' in made) {
        remember(key, made.audio);
        return { audio: made.audio, fallback: null };
      }
      const backup = await fallbackClip(speed, announceName);
      if (!('audio' in backup)) {
        return backup.busy
          ? backup
          : {
              busy: false,
              error: `${pollyId} isn’t available (${made.reason}), and the built-in voice engine is offline.`,
            };
      }
      return { audio: backup.audio, fallback: made.reason };
    }),
  );
}

/**
 * A short sample of one text to speech voice at a given speed, for the
 * dashboard's Preview button. Only server managers can call it, and the text
 * is fixed, so it can't be used to make the voice say anything.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id: guildId } = await params;
  let userId: string;
  try {
    const session = await requireSession();
    await assertCanManage(session, guildId);
    userId = session.user.id;
  } catch (err) {
    const message = err instanceof Error ? err.message : '';
    if (message === 'Unauthorized') return fail(401, 'Your session ended. Sign in again.');
    if (message.startsWith('Forbidden')) {
      return fail(403, 'You need Manage Server to preview voices.');
    }
    if (err instanceof RateLimitError) {
      return fail(429, 'Too many previews at once. Wait a moment and try again.');
    }
    return fail(500, 'The preview couldn’t be made. Try again.');
  }

  const preview = parseTtsPreviewRequest(new URL(request.url).searchParams);
  const voice = preview && ttsVoiceInfo(preview.voice);
  if (!preview || !voice) return fail(400, 'Pick one of the listed voices.');

  // Counted for every preview, cached or not. Fails open: Polly keeps its own
  // counters (which fail closed), and a cached or built-in clip costs nothing.
  const tooMany = await takeAllowances(getRedis(), [
    { key: `ttspreview:user:${userId}`, limit: PREVIEWS_PER_USER_PER_MINUTE, windowSeconds: 60 },
    { key: `ttspreview:guild:${guildId}`, limit: PREVIEWS_PER_GUILD_PER_MINUTE, windowSeconds: 60 },
  ]).catch(() => null);
  if (tooMany !== null) return fail(429, 'Too many previews at once. Wait a moment and try again.');

  const made =
    voice.provider === 'polly' && voice.pollyId
      ? await pollyClip(voice.id, voice.pollyId, preview.speed, preview.announceName, {
          guildId,
          userId,
        })
      : await piperClip(voice.id, preview.speed, preview.announceName);
  if (!('audio' in made)) {
    return made.busy
      ? fail(429, 'Another preview is being made. Try again in a moment.')
      : fail(503, made.error);
  }

  const { audio, fallback } = made;
  const headers: Record<string, string> = {
    'Content-Type': 'audio/wav',
    'Accept-Ranges': 'bytes',
    // A fallback clip isn't what was asked for: don't let the browser keep it.
    'Cache-Control': fallback === null ? 'private, max-age=600' : 'no-store',
    ...(fallback === null
      ? {}
      : {
          [TTS_FALLBACK_HEADER]: '1',
          [TTS_FALLBACK_REASON_HEADER]: encodeURIComponent(fallback),
        }),
  };
  // Safari's audio player asks for byte ranges and won't play without them.
  const range = ttsByteRange(request.headers.get('range'), audio.length);
  if (range === 'invalid') {
    return new Response(null, {
      status: 416,
      headers: { ...headers, 'Content-Range': `bytes */${audio.length}` },
    });
  }
  if (range) {
    const part = audio.subarray(range.start, range.end + 1);
    return new Response(new Uint8Array(part), {
      status: 206,
      headers: {
        ...headers,
        'Content-Length': String(part.length),
        'Content-Range': `bytes ${range.start}-${range.end}/${audio.length}`,
      },
    });
  }
  return new Response(new Uint8Array(audio), {
    headers: { ...headers, 'Content-Length': String(audio.length) },
  });
}
