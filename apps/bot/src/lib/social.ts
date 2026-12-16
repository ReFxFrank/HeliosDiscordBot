/**
 * Social Alerts fetchers. YouTube (via its public RSS feed), TikTok (its public
 * creator embed page, see ./tiktok), Reddit (public JSON), Bluesky (public
 * AppView API), and generic RSS/Atom need no API keys;
 * Twitch needs an app token from TWITCH_CLIENT_ID/SECRET. Each fetcher returns
 * items newest-first; the poller dedups against the stored lastItemId.
 */
import { BRAND, SOCIAL_PLATFORMS, type SocialPlatform } from '@refx/shared';
import { safeFetchText } from './safeFetch';
import { fetchTikTokVideos } from './tiktok';

export { SOCIAL_PLATFORMS, type SocialPlatform };

export interface SocialItem {
  id: string;
  title: string;
  url: string;
  author?: string;
}

interface TwitchEnv {
  TWITCH_CLIENT_ID?: string;
  TWITCH_CLIENT_SECRET?: string;
}

const USER_AGENT = `${BRAND.name.replace(/[^A-Za-z0-9]/g, '')}/1.0 (Discord bot)`;
const MAX_ITEMS = 15;
const FETCH_TIMEOUT_MS = 10_000;
/** Real feeds are well under this; anything bigger is refused while it streams. */
const MAX_FEED_BYTES = 2 * 1024 * 1024;
/** Stop reading a feed after this many entries, even ones we skip. */
const MAX_BLOCKS = MAX_ITEMS * 4;

export function isSocialPlatform(value: string): value is SocialPlatform {
  return (SOCIAL_PLATFORMS as readonly string[]).includes(value);
}

/** Twitch is the only platform that needs credentials. */
export function platformAvailable(platform: SocialPlatform, env: TwitchEnv): boolean {
  return platform !== 'twitch' || Boolean(env.TWITCH_CLIENT_ID && env.TWITCH_CLIENT_SECRET);
}

async function fetchText(
  url: string,
  headers: Record<string, string> = {},
): Promise<string | null> {
  try {
    // These hosts are fixed (Reddit, Bluesky, Twitch), but a hung answer would
    // still stall the poll queue, so the deadline covers the body as well.
    const res = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT, ...headers },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

async function fetchJson<T>(url: string, headers: Record<string, string> = {}): Promise<T | null> {
  const text = await fetchText(url, headers);
  if (text === null) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

// ── RSS / Atom (hand-scanned — no XML dependency) ───────────────────────────
//
// Feeds come from whatever server a manager points us at, so the parser only
// ever scans forward with indexOf. Lazy regexes like /<entry>([\s\S]*?)<\/entry>/
// rescan to the end of the document for every unclosed tag, which turned a feed
// of "<entry <entry <entry…" into minutes of frozen event loop.

/** Lowercase ASCII only, so every index still lines up with the original. */
function asciiLower(value: string): string {
  return value.replace(/[A-Z]+/g, (run) => run.toLowerCase());
}

/** The next `<name …>` at or after `from` in an already-lowercased string. */
function findOpenTag(
  lower: string,
  name: string,
  from: number,
): { start: number; end: number } | null {
  const needle = `<${name}`;
  for (let at = lower.indexOf(needle, from); at !== -1; at = lower.indexOf(needle, at + 1)) {
    const next = lower.charAt(at + needle.length);
    if (next === '>' || next === '/' || /\s/.test(next)) {
      const close = lower.indexOf('>', at + needle.length);
      return close === -1 ? null : { start: at, end: close + 1 };
    }
  }
  return null;
}

interface TagBlock {
  /** What sits between the tag name and its closing `>`. */
  attrs: string;
  inner: string;
}

/** Every `<name …>…</name>` in order. Linear: each search starts where the last ended. */
function* tagBlocks(xml: string, name: string, lower = asciiLower(xml)): Generator<TagBlock> {
  const tag = name.toLowerCase();
  const closing = `</${tag}>`;
  let pos = 0;
  for (;;) {
    const open = findOpenTag(lower, tag, pos);
    if (!open) return;
    const closeAt = lower.indexOf(closing, open.end);
    if (closeAt === -1) return; // no closing tag anywhere after this: nothing more to find
    yield {
      attrs: xml.slice(open.start + tag.length + 1, open.end - 1),
      inner: xml.slice(open.end, closeAt),
    };
    pos = closeAt + closing.length;
  }
}

/** Every `<name …>` opening tag's attributes, in order (for self-closing tags). */
function* openTagAttrs(xml: string, name: string): Generator<string> {
  const lower = asciiLower(xml);
  const tag = name.toLowerCase();
  let pos = 0;
  for (;;) {
    const open = findOpenTag(lower, tag, pos);
    if (!open) return;
    yield xml.slice(open.start + tag.length + 1, open.end - 1);
    pos = open.end;
  }
}

function stripCdata(value: string): string {
  let out = '';
  let pos = 0;
  for (;;) {
    const start = value.indexOf('<![CDATA[', pos);
    if (start === -1) break;
    const end = value.indexOf(']]>', start + 9);
    if (end === -1) break;
    out += value.slice(pos, start) + value.slice(start + 9, end);
    pos = end + 3;
  }
  return out + value.slice(pos);
}

function decodeEntities(value: string): string {
  return stripCdata(value)
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .trim();
}

function firstTag(block: string, name: string): string | null {
  const inner = tagBlocks(block, name).next().value?.inner;
  if (inner === undefined) return null;
  const decoded = decodeEntities(inner);
  // Treat an empty/whitespace tag as missing so `??` fallbacks kick in.
  return decoded === '' ? null : decoded;
}

/** Atom entries have multiple <link> tags; prefer the human page (rel="alternate"). */
function atomLink(block: string): string {
  const links = [...openTagAttrs(block, 'link')].slice(0, 20);
  const href = (attrs: string): string | undefined => attrs.match(/href="([^"]+)"/i)?.[1];
  const alternate = links.find((a) => /rel="alternate"/i.test(a));
  const noRel = links.find((a) => !/\brel=/i.test(a));
  for (const candidate of [alternate, noRel, ...links]) {
    if (candidate !== undefined) {
      const url = href(candidate);
      if (url) return url;
    }
  }
  return '';
}

/**
 * Guard against SSRF: only allow http(s) to public hosts. Blocks loopback,
 * RFC1918, link-local (incl. the 169.254.169.254 cloud-metadata endpoint), and
 * IPv6 ULA/loopback. (A hostname that later resolves to a private IP — DNS
 * rebinding — is a residual risk noted for the RSS platform.)
 */
export function isSafePublicUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost')) return false;
  if (/^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(host)) return false;
  const b = host.match(/^172\.(\d{1,3})\./);
  if (b && Number(b[1]) >= 16 && Number(b[1]) <= 31) return false;
  if (host === '::1' || /^(fc|fd|fe80)/.test(host)) return false;
  return true;
}

export function parseFeed(xml: string): SocialItem[] {
  const items: SocialItem[] = [];
  const lower = asciiLower(xml);

  // Atom (<entry>) — used by YouTube and many blogs.
  let seen = 0;
  for (const { inner: block } of tagBlocks(xml, 'entry', lower)) {
    if (items.length >= MAX_ITEMS || ++seen > MAX_BLOCKS) break;
    if (!block) continue;
    const id = firstTag(block, 'yt:videoId') ?? firstTag(block, 'id');
    if (!id) continue;
    items.push({
      id,
      title: firstTag(block, 'title') ?? 'New post',
      url: atomLink(block) || (firstTag(block, 'link') ?? ''),
      author: firstTag(block, 'name') ?? undefined,
    });
  }
  if (items.length > 0) return items;

  // RSS (<item>).
  seen = 0;
  for (const { inner: block } of tagBlocks(xml, 'item', lower)) {
    if (items.length >= MAX_ITEMS || ++seen > MAX_BLOCKS) break;
    if (!block) continue;
    const id = firstTag(block, 'guid') ?? firstTag(block, 'link');
    if (!id) continue;
    items.push({
      id,
      title: firstTag(block, 'title') ?? 'New post',
      url: firstTag(block, 'link') ?? '',
    });
  }
  return items;
}

async function fetchRss(feedUrl: string): Promise<SocialItem[]> {
  // RSS feed URLs are user-supplied, so fetch through the SSRF-guarded fetcher:
  // it resolves DNS once, rejects private/reserved addresses and connects to the
  // address it checked (defeating a hostname that resolves, or later rebinds,
  // to an internal IP), re-checks every redirect hop, and caps the size and
  // time of the whole download — none of which the string-only
  // isSafePublicUrl catches.
  if (!isSafePublicUrl(feedUrl)) return []; // cheap first-pass reject
  try {
    const xml = await safeFetchText(feedUrl, {
      headers: { 'User-Agent': USER_AGENT },
      maxBytes: MAX_FEED_BYTES,
      timeoutMs: FETCH_TIMEOUT_MS,
      maxRedirects: 3,
    });
    return parseFeed(xml);
  } catch {
    return [];
  }
}

async function fetchYouTube(channelId: string): Promise<SocialItem[]> {
  return fetchRss(
    `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(channelId)}`,
  );
}

interface RedditListing {
  data?: { children?: { data?: { id: string; title: string; permalink: string } }[] };
}

async function fetchReddit(subreddit: string): Promise<SocialItem[]> {
  const clean = subreddit.replace(/^\/?(r\/)?/i, '');
  const listing = await fetchJson<RedditListing>(
    `https://www.reddit.com/r/${encodeURIComponent(clean)}/new.json?limit=10`,
  );
  const children = listing?.data?.children ?? [];
  return children.flatMap((child) =>
    child.data
      ? [
          {
            id: child.data.id,
            title: child.data.title,
            url: `https://www.reddit.com${child.data.permalink}`,
          },
        ]
      : [],
  );
}

// ── Bluesky (public AppView — no credentials) ────────────────────────────────

/**
 * Web URL for a post: the at-uri's record key + the author handle.
 * `at://did:plc:xyz/app.bsky.feed.post/3k44…` → `https://bsky.app/profile/{handle}/post/3k44…`
 */
export function blueskyPostUrl(uri: string, handle: string): string {
  const rkey = uri.split('/').pop() ?? '';
  return `https://bsky.app/profile/${encodeURIComponent(handle)}/post/${encodeURIComponent(rkey)}`;
}

/** First line of the post text, truncated for an embed title. */
export function blueskyTitle(text: string | undefined): string {
  const firstLine = (text ?? '').split('\n')[0]?.trim() ?? '';
  if (!firstLine) return 'New post';
  return firstLine.length > 120 ? `${firstLine.slice(0, 117)}…` : firstLine;
}

interface BskyAuthorFeed {
  feed?: {
    /** Present on reposts (reasonRepost) — we only alert on original posts. */
    reason?: unknown;
    post?: {
      uri?: string;
      author?: { handle?: string; displayName?: string };
      record?: { text?: string };
    };
  }[];
}

async function fetchBluesky(handle: string): Promise<SocialItem[]> {
  const actor = handle.replace(/^@/, '').trim();
  const feed = await fetchJson<BskyAuthorFeed>(
    `https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=${encodeURIComponent(actor)}&limit=${MAX_ITEMS}&filter=posts_no_replies`,
  );
  const entries = feed?.feed ?? [];
  const items: SocialItem[] = [];
  for (const entry of entries) {
    if (entry.reason) continue; // repost, not an original
    const post = entry.post;
    if (!post?.uri) continue;
    const author = post.author?.handle ?? actor;
    items.push({
      id: post.uri,
      title: blueskyTitle(post.record?.text),
      url: blueskyPostUrl(post.uri, author),
      author: post.author?.displayName || author,
    });
    if (items.length >= MAX_ITEMS) break;
  }
  return items;
}

// ── Twitch (app token → live check) ─────────────────────────────────────────

let twitchToken: { token: string; expiresAt: number } | null = null;

async function twitchAppToken(env: TwitchEnv): Promise<string | null> {
  if (!env.TWITCH_CLIENT_ID || !env.TWITCH_CLIENT_SECRET) return null;
  if (twitchToken && twitchToken.expiresAt > Date.now() + 60_000) return twitchToken.token;
  try {
    // Credentials go in the form body, never the URL: URLs end up in proxy
    // logs and in Sentry's outgoing-request breadcrumbs (query string included).
    const res = await fetch('https://id.twitch.tv/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: env.TWITCH_CLIENT_ID,
        client_secret: env.TWITCH_CLIENT_SECRET,
        grant_type: 'client_credentials',
      }),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { access_token: string; expires_in: number };
    twitchToken = { token: json.access_token, expiresAt: Date.now() + json.expires_in * 1000 };
    return json.access_token;
  } catch {
    return null;
  }
}

interface TwitchStreams {
  data?: {
    id: string;
    title: string;
    user_name: string;
    user_login: string;
    started_at: string;
    game_name?: string;
    viewer_count?: number;
    thumbnail_url?: string;
  }[];
}

interface TwitchUsers {
  data?: { login: string; profile_image_url?: string }[];
}

/** A stream that is live right now. */
export interface TwitchStream {
  /** Stable for one continuous broadcast (unlike the stream id, which can
   *  rotate mid-stream), so a new value means a genuine new go-live. */
  startedAt: string;
  title: string;
  userName: string;
  userLogin: string;
  url: string;
  game: string;
  viewers: number;
  /** Preview template containing `{width}x{height}`. */
  thumbnailUrl: string;
  avatarUrl: string | null;
}

/**
 * `unknown` means Twitch couldn't be reached or answered badly. The poller must
 * not treat that as "went offline", or a blip would end a live alert.
 */
export type TwitchState =
  { status: 'live'; stream: TwitchStream } | { status: 'offline' } | { status: 'unknown' };

const AVATAR_TTL_MS = 6 * 60 * 60 * 1000;
const twitchAvatars = new Map<string, { url: string | null; at: number }>();

async function twitchAvatar(
  login: string,
  headers: Record<string, string>,
): Promise<string | null> {
  const cached = twitchAvatars.get(login);
  if (cached && Date.now() - cached.at < AVATAR_TTL_MS) return cached.url;
  const users = await fetchJson<TwitchUsers>(
    `https://api.twitch.tv/helix/users?login=${encodeURIComponent(login)}`,
    headers,
  );
  if (!users) return cached?.url ?? null; // keep a stale avatar over none
  const url = users.data?.[0]?.profile_image_url ?? null;
  twitchAvatars.set(login, { url, at: Date.now() });
  return url;
}

/** Whether a Twitch channel is live right now, with the stream's details. */
export async function fetchTwitchState(login: string, env: TwitchEnv): Promise<TwitchState> {
  const token = await twitchAppToken(env);
  if (!token || !env.TWITCH_CLIENT_ID) return { status: 'unknown' };
  const headers = { 'Client-Id': env.TWITCH_CLIENT_ID, Authorization: `Bearer ${token}` };
  const streams = await fetchJson<TwitchStreams>(
    `https://api.twitch.tv/helix/streams?user_login=${encodeURIComponent(login)}`,
    headers,
  );
  if (!streams || !Array.isArray(streams.data)) return { status: 'unknown' };
  const stream = streams.data[0];
  if (!stream) return { status: 'offline' };
  return {
    status: 'live',
    stream: {
      startedAt: stream.started_at || stream.id,
      title: stream.title,
      userName: stream.user_name,
      userLogin: stream.user_login,
      url: `https://twitch.tv/${stream.user_login}`,
      game: stream.game_name ?? '',
      viewers: stream.viewer_count ?? 0,
      thumbnailUrl: stream.thumbnail_url ?? '',
      avatarUrl: await twitchAvatar(stream.user_login, headers),
    },
  };
}

async function fetchTwitch(login: string, env: TwitchEnv): Promise<SocialItem[]> {
  const state = await fetchTwitchState(login, env);
  // Offline (or unreachable): the poller keeps lastItemId, so the next go-live posts.
  if (state.status !== 'live') return [];
  const { stream } = state;
  return [
    {
      id: stream.startedAt,
      title: `${stream.userName} is live — ${stream.title}`,
      url: stream.url,
      author: stream.userName,
    },
  ];
}

/** Fetch the latest items for a subscription, newest-first. Never throws. */
export async function fetchLatest(
  platform: SocialPlatform,
  target: string,
  env: TwitchEnv,
): Promise<SocialItem[]> {
  switch (platform) {
    case 'youtube':
      return fetchYouTube(target);
    case 'tiktok': {
      // The poller reads TikTok itself (it needs more than a title and link).
      const videos = await fetchTikTokVideos(target);
      return (videos ?? []).map((v) => ({
        id: v.id,
        title: v.description.split('\n')[0] || 'New TikTok',
        url: v.url,
        author: v.authorName,
      }));
    }
    case 'reddit':
      return fetchReddit(target);
    case 'bluesky':
      return fetchBluesky(target);
    case 'rss':
      return fetchRss(target);
    case 'twitch':
      return fetchTwitch(target, env);
    default:
      return [];
  }
}
