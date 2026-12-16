import { twitchAppGet } from './twitch-avatars';

/**
 * What the public homepage shows from Twitch: the channel's profile (avatar,
 * offline banner), whether it's live right now, and its top clips. Looked up
 * server-side with the app access token (twitch-avatars.ts) and kept in
 * memory, so a page view normally costs no Twitch call at all.
 *
 * Server only (the token helper reads TWITCH_CLIENT_SECRET).
 *
 * Nothing here throws or makes the page wait long: past `budgetMs` the page
 * renders with what's cached and the lookup finishes in the background. A
 * failed lookup keeps serving the last good answer, except "live", which is
 * only trusted for LIVE_STALE_MAX_MS: after that the page says nothing about
 * being live rather than show a LIVE badge that may be stale.
 */

export const PROFILE_TTL_MS = 6 * 60 * 60 * 1000;
export const LIVE_TTL_MS = 60 * 1000;
export const LIVE_STALE_MAX_MS = 3 * 60 * 1000;
export const CLIPS_TTL_MS = 60 * 60 * 1000;
export const DEFAULT_BUDGET_MS = 1_200;
const CLIP_COUNT = 6;

/** Only Twitch's CDNs go into an <img src> (and the page CSP allows only these). */
const TWITCH_IMAGE = /^https:\/\/(?:static-cdn\.jtvnw\.net|clips-media-assets2\.twitch\.tv)\/[\w\-./%]+$/;
const CLIP_URL = /^https:\/\/(?:clips\.twitch\.tv\/[\w-]+|(?:www\.)?twitch\.tv\/[a-z0-9_]{1,25}\/clip\/[\w-]+)$/i;
const TWITCH_LOGIN = /^[a-z0-9_]{1,25}$/;
const TWITCH_ID = /^\d{1,20}$/;

export interface ChannelProfile {
  id: string;
  login: string;
  displayName: string;
  /** 300x300 profile picture on Twitch's CDN. */
  avatar: string | null;
  /** The channel's offline banner (usually 1920x1080). */
  banner: string | null;
}

export interface LiveStream {
  title: string;
  game: string;
  viewers: number;
  startedAt: string;
  /** 640x360 live preview on Twitch's CDN. */
  thumbnail: string | null;
  /** The same preview at 1280x720, for high-density screens. */
  thumbnailHd: string | null;
}

/** 'unknown': Twitch couldn't be asked (or no credentials); say nothing about live. */
export type LiveState = { status: 'live'; stream: LiveStream } | { status: 'offline' } | { status: 'unknown' };

export interface ClipCard {
  id: string;
  title: string;
  url: string;
  thumbnail: string | null;
  views: number;
  durationSeconds: number;
  createdAt: string;
}

interface Entry<T> {
  value: T;
  fetchedAt: number;
}

const profiles = new Map<string, Entry<ChannelProfile | null>>();
const streams = new Map<string, Entry<LiveStream | null>>();
const clips = new Map<string, Entry<ClipCard[]>>();
const inflight = new Map<string, Promise<unknown>>();

function str(value: unknown, max: number): string {
  return typeof value === 'string' ? value.slice(0, max) : '';
}

function image(value: unknown): string | null {
  return typeof value === 'string' && TWITCH_IMAGE.test(value) ? value : null;
}

/** A live preview URL template ("…-{width}x{height}.jpg") at one size. */
function preview(template: unknown, width: number, height: number): string | null {
  return image(
    str(template, 300).replace('{width}', String(width)).replace('{height}', String(height)),
  );
}

/**
 * Wait at most `budgetMs` for `run` (shared with a lookup already running
 * for `key`), and say whether it finished. It keeps going past the budget.
 */
async function withinBudget(key: string, run: () => Promise<void>, budgetMs: number): Promise<void> {
  let pending = inflight.get(key) as Promise<void> | undefined;
  if (!pending) {
    pending = run()
      .catch(() => undefined)
      .finally(() => inflight.delete(key));
    inflight.set(key, pending);
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    pending,
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, budgetMs);
    }),
  ]);
  clearTimeout(timer);
}

/** Profile for a login (null: unknown login, or Twitch was never reachable). */
export async function getChannelProfile(
  login: string,
  now: number = Date.now(),
  budgetMs: number = DEFAULT_BUDGET_MS,
): Promise<ChannelProfile | null> {
  const key = login.toLowerCase();
  if (!TWITCH_LOGIN.test(key)) return null;
  const cached = profiles.get(key);
  if (!cached || now - cached.fetchedAt >= PROFILE_TTL_MS) {
    await withinBudget(
      `profile:${key}`,
      async () => {
        const json = await twitchAppGet<{ data?: Record<string, unknown>[] }>('/users', { login: key }, now);
        if (!json || !Array.isArray(json.data)) return; // failure: keep the old entry
        const user = json.data[0];
        const id = str(user?.id, 20);
        profiles.set(key, {
          fetchedAt: now,
          value:
            user && TWITCH_ID.test(id)
              ? {
                  id,
                  login: TWITCH_LOGIN.test(str(user.login, 25)) ? str(user.login, 25) : key,
                  displayName: str(user.display_name, 40) || key,
                  avatar: image(user.profile_image_url),
                  banner: image(user.offline_image_url),
                }
              : null,
        });
      },
      budgetMs,
    );
  }
  return profiles.get(key)?.value ?? null;
}

/** Live or not, per Get Streams; 'unknown' when Twitch can't say. */
export async function getLiveState(
  login: string,
  now: number = Date.now(),
  budgetMs: number = DEFAULT_BUDGET_MS,
): Promise<LiveState> {
  const key = login.toLowerCase();
  if (!TWITCH_LOGIN.test(key)) return { status: 'unknown' };
  const cached = streams.get(key);
  if (!cached || now - cached.fetchedAt >= LIVE_TTL_MS) {
    await withinBudget(
      `live:${key}`,
      async () => {
        const json = await twitchAppGet<{ data?: Record<string, unknown>[] }>(
          '/streams',
          { user_login: key, type: 'live' },
          now,
        );
        if (!json || !Array.isArray(json.data)) return;
        const stream = json.data[0];
        const viewers = Number(stream?.viewer_count);
        streams.set(key, {
          fetchedAt: now,
          value: stream
            ? {
                title: str(stream.title, 140),
                game: str(stream.game_name, 80),
                viewers: Number.isFinite(viewers) && viewers >= 0 ? Math.floor(viewers) : 0,
                startedAt: str(stream.started_at, 40),
                thumbnail: preview(stream.thumbnail_url, 640, 360),
                thumbnailHd: preview(stream.thumbnail_url, 1280, 720),
              }
            : null,
        });
      },
      budgetMs,
    );
  }
  const entry = streams.get(key);
  if (!entry || now - entry.fetchedAt > LIVE_STALE_MAX_MS) return { status: 'unknown' };
  return entry.value ? { status: 'live', stream: entry.value } : { status: 'offline' };
}

/** The channel's most viewed clips (empty when there are none or Twitch can't say). */
export async function getTopClips(
  broadcasterId: string,
  now: number = Date.now(),
  budgetMs: number = DEFAULT_BUDGET_MS,
): Promise<ClipCard[]> {
  if (!TWITCH_ID.test(broadcasterId)) return [];
  const cached = clips.get(broadcasterId);
  if (!cached || now - cached.fetchedAt >= CLIPS_TTL_MS) {
    await withinBudget(
      `clips:${broadcasterId}`,
      async () => {
        const json = await twitchAppGet<{ data?: Record<string, unknown>[] }>(
          '/clips',
          { broadcaster_id: broadcasterId, first: String(CLIP_COUNT) },
          now,
        );
        if (!json || !Array.isArray(json.data)) return;
        const cards: ClipCard[] = [];
        for (const clip of json.data) {
          const url = str(clip.url, 200);
          const id = str(clip.id, 100);
          if (!id || !CLIP_URL.test(url)) continue;
          const views = Number(clip.view_count);
          const duration = Number(clip.duration);
          cards.push({
            id,
            title: str(clip.title, 140) || 'Untitled clip',
            url,
            thumbnail: image(clip.thumbnail_url),
            views: Number.isFinite(views) && views >= 0 ? Math.floor(views) : 0,
            durationSeconds: Number.isFinite(duration) && duration > 0 ? Math.round(duration) : 0,
            createdAt: str(clip.created_at, 40),
          });
        }
        clips.set(broadcasterId, { fetchedAt: now, value: cards.slice(0, CLIP_COUNT) });
      },
      budgetMs,
    );
  }
  return clips.get(broadcasterId)?.value ?? [];
}

/** Test hook: forget everything cached here. */
export function resetChannelInfoCache(): void {
  profiles.clear();
  streams.clear();
  clips.clear();
  inflight.clear();
}
