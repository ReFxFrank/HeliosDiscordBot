import {
  freshTwitchAccount,
  guildBroadcasterAccount,
  prisma,
  refreshTwitchAccount,
  type TwitchAccountTokens,
} from '@refx/database';
import { TWITCH_BROADCASTER_CLIP_SCOPES, twitchChatConfigSchema } from '@refx/shared';
import { z } from 'zod';
import { twitchConfigured } from '../../twitch-oauth';
import type { Twitch, Vod } from '../model';
import { EditorError } from './access';
import { editorTwitchOff } from './settings';

/**
 * What the editor asks of Twitch, as the channel's own account: the connection
 * the dashboard already has. Its tokens never leave the server.
 */

const LOST = 'Twitch didn’t accept the connection. Connect it again, or try again in a moment.';
const AWAY = 'Twitch can’t be reached right now. Try again in a moment.';

async function find(guildId: string) {
  const row = await prisma.guildModuleConfig.findUnique({
    where: { guildId_module: { guildId, module: 'TWITCH_CHAT' } },
    select: { config: true },
  });
  const config = twitchChatConfigSchema.safeParse(row?.config ?? {});
  const channel = config.success ? config.data.channel : null;
  return { channel, account: await guildBroadcasterAccount(prisma, guildId, channel ?? null) };
}

const canClip = (scopes: readonly string[]) =>
  TWITCH_BROADCASTER_CLIP_SCOPES.every((scope) => scopes.includes(scope));

export async function twitchState(guildId: string): Promise<Twitch> {
  const [{ channel, account }, off] = await Promise.all([find(guildId), editorTwitchOff(guildId)]);
  if (!account) {
    const setup = !channel || !twitchConfigured();
    return { state: setup ? 'setup' : 'none', name: null, login: null, clips: false };
  }
  const about = {
    name: account.displayName,
    login: account.login,
    clips: canClip(account.scopes),
  };
  if (off) return { state: 'off', ...about };
  return { state: (await freshTwitchAccount(prisma, account.id)) ? 'on' : 'lost', ...about };
}

/** The connected channel's account, for the editor to use. */
export async function twitchAccount(guildId: string): Promise<TwitchAccountTokens> {
  const [{ account }, off] = await Promise.all([find(guildId), editorTwitchOff(guildId)]);
  if (!account || off) throw new EditorError(409, 'Connect Twitch first.');
  const fresh = await freshTwitchAccount(prisma, account.id);
  if (!fresh) throw new EditorError(502, LOST);
  return fresh;
}

/** Twitch said no: its status, and its own words. */
export class TwitchRefusal extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** One question to Twitch. An access token that ran out early is renewed once. */
async function helix<T>(
  account: TwitchAccountTokens,
  method: 'GET' | 'POST',
  path: string,
  query: Record<string, string>,
  answer: z.ZodType<T, z.ZodTypeDef, unknown>,
): Promise<T> {
  const url = `https://api.twitch.tv/helix/${path}?${new URLSearchParams(query)}`;
  const ask = async (token: string) => {
    try {
      const res = await fetch(url, {
        method,
        cache: 'no-store',
        headers: {
          'Client-Id': process.env.TWITCH_CLIENT_ID ?? '',
          Authorization: `Bearer ${token}`,
        },
        signal: AbortSignal.timeout(20_000),
      });
      return { status: res.status, body: (await res.json().catch(() => null)) as unknown };
    } catch {
      throw new EditorError(502, AWAY);
    }
  };
  let { status, body } = await ask(account.accessToken);
  if (status === 401) {
    const again = await refreshTwitchAccount(prisma, account.id);
    if (!again) throw new EditorError(502, LOST);
    ({ status, body } = await ask(again.accessToken));
    if (status === 401) throw new EditorError(502, LOST);
  }
  if (status >= 500 || status === 429) throw new EditorError(502, AWAY);
  if (status >= 400) {
    const said = z.object({ message: z.string() }).safeParse(body);
    throw new TwitchRefusal(status, said.success ? said.data.message.slice(0, 200) : '');
  }
  const read = answer.safeParse(body);
  if (!read.success) throw new EditorError(502, AWAY);
  return read.data;
}

// ── Past streams ────────────────────────────────────────────────────────────

const videoSchema = z.object({
  id: z.string().regex(/^\d{1,20}$/),
  user_id: z.string(),
  title: z.string(),
  created_at: z.string().datetime(),
  thumbnail_url: z.string(),
  duration: z.string(),
});
const videosSchema = z.object({
  data: z.array(videoSchema),
  pagination: z.object({ cursor: z.string().optional() }).optional(),
});

/** "3h8m33s" in seconds. */
export function secondsOf(duration: string): number {
  const [, h, m, s] = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(duration) ?? [];
  return Number(h ?? 0) * 3600 + Number(m ?? 0) * 60 + Number(s ?? 0);
}

const asVod = (video: z.infer<typeof videoSchema>): Vod => ({
  id: video.id,
  title: video.title || 'Untitled stream',
  at: video.created_at,
  seconds: secondsOf(video.duration),
  // One that is still being made has a stand-in from an address the page doesn't load from.
  thumb: video.thumbnail_url.startsWith('https://static-cdn.jtvnw.net/')
    ? video.thumbnail_url.replace('%{width}', '320').replace('%{height}', '180')
    : null,
});

/** The channel's past streams, newest first. `after`: where the last answer ended. */
export async function listVods(
  guildId: string,
  after: string | null,
): Promise<{ vods: Vod[]; next: string | null }> {
  if (after && !/^[\w=+/-]{1,500}$/.test(after)) {
    throw new EditorError(400, 'That couldn’t be read.');
  }
  const account = await twitchAccount(guildId);
  const { data, pagination } = await helix(
    account,
    'GET',
    'videos',
    {
      user_id: account.twitchUserId,
      type: 'archive',
      sort: 'time',
      first: '30',
      ...(after ? { after } : {}),
    },
    videosSchema,
  ).catch((err: unknown) => {
    // Twitch says "not found" for a channel without any.
    if (err instanceof TwitchRefusal && err.status === 404)
      return { data: [], pagination: undefined };
    if (err instanceof TwitchRefusal) throw new EditorError(502, AWAY);
    throw err;
  });
  return { vods: data.map(asVod), next: (data.length && pagination?.cursor) || null };
}

const VOD_GONE = 'Twitch doesn’t have this stream any more.';

/** One past stream of this channel. */
export async function vodOf(account: TwitchAccountTokens, id: string): Promise<Vod> {
  const { data } = await helix(account, 'GET', 'videos', { id }, videosSchema).catch(
    (err: unknown) => {
      if (err instanceof TwitchRefusal) throw new EditorError(404, VOD_GONE);
      throw err;
    },
  );
  const video = data.find((each) => each.id === id && each.user_id === account.twitchUserId);
  if (!video) throw new EditorError(404, VOD_GONE);
  return asVod(video);
}

// ── Clips ───────────────────────────────────────────────────────────────────

const madeSchema = z.object({
  data: z.array(z.object({ id: z.string().regex(/^[\w-]{1,200}$/) })).min(1),
});

/** Has Twitch make a clip of a part of a past stream. It is public on the channel at once. */
export async function makeClip(
  account: TwitchAccountTokens,
  part: { vodId: string; from: number; length: number; title: string },
): Promise<string> {
  const { data } = await helix(
    account,
    'POST',
    'videos/clips',
    {
      editor_id: account.twitchUserId,
      broadcaster_id: account.twitchUserId,
      vod_id: part.vodId,
      // Twitch counts from where the clip ends.
      vod_offset: String(part.from + part.length),
      duration: String(part.length),
      title: part.title,
    },
    madeSchema,
  );
  return data[0]!.id;
}

const downloadsSchema = z.object({
  data: z.array(
    z.object({
      clip_id: z.string(),
      landscape_download_url: z.string().nullish(),
      portrait_download_url: z.string().nullish(),
    }),
  ),
});

/** Where a clip can be downloaded, for a short while; null while Twitch is still making it. */
export async function clipDownload(
  account: TwitchAccountTokens,
  clipId: string,
): Promise<string | null> {
  const { data } = await helix(
    account,
    'GET',
    'clips/downloads',
    {
      editor_id: account.twitchUserId,
      broadcaster_id: account.twitchUserId,
      clip_id: clipId,
    },
    downloadsSchema,
  );
  const clip = data.find((each) => each.clip_id === clipId);
  const url = clip?.landscape_download_url ?? clip?.portrait_download_url;
  return url?.startsWith('https://') ? url : null;
}
