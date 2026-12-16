import { twitchAppGet } from './twitch-avatars';

/**
 * A channel's emotes as pictures for the public emotes page (/emotes/<guild>):
 * its own Twitch emotes plus 7TV, BTTV and FFZ. Fetched server side, cached in
 * memory, and served stale when a provider can't be reached. Image addresses
 * are built from validated ids on each provider's CDN only, so the page (and
 * its CSP) never loads anything else.
 *
 * Server only: Twitch is asked with the app token (TWITCH_CLIENT_SECRET).
 */

export type EmoteSource = 'twitch' | '7tv' | 'bttv' | 'ffz';

export interface PublicEmote {
  name: string;
  /** About 56px tall (the CDNs' 2x size). */
  url: string;
  animated: boolean;
}

export interface EmoteGroup {
  id: string;
  source: EmoteSource;
  title: string;
  /** How to get them ("Subscribe at Tier 2"…). */
  note: string;
  emotes: PublicEmote[];
}

/** How long a channel's emotes are reused before asking again. */
export const EMOTES_TTL_MS = 10 * 60_000;
/** After a failed lookup, how long until a provider is asked again. */
const RETRY_MS = 60_000;
const TIMEOUT_MS = 3_000;
/** Most a page waits for the providers before showing what's cached. */
const BUDGET_MS = 2_500;
const MAX_CHANNELS = 500;

const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const TWITCH_USER_ID = /^\d{1,20}$/;
const TWITCH_LOGIN = /^[a-z0-9_]{1,25}$/;

interface Entry {
  groups: EmoteGroup[];
  /** Ask again after this. */
  freshUntil: number;
}
const cache = new Map<string, Entry>();
const inflight = new Map<string, Promise<void>>();

const byName = (a: PublicEmote, b: PublicEmote) =>
  a.name.localeCompare(b.name, 'en', { sensitivity: 'base' });

/** The channel isn't on a provider at all (it answered 404). */
export const NOT_THERE = Symbol('not there');

/** A provider's JSON; NOT_THERE for a 404; null when it couldn't be asked. */
async function getJson(url: string): Promise<unknown> {
  try {
    const res = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status === 404) return NOT_THERE;
    if (!res.ok) return null;
    return (await res.json()) as unknown;
  } catch {
    return null;
  }
}

/**
 * Read a provider's answer: its group, an empty one when the channel isn't
 * there (so emotes it removed disappear), or null when it couldn't be asked
 * (the page keeps what it showed before).
 */
function readProvider(
  answer: unknown,
  parse: (json: unknown) => EmoteGroup | null,
  empty: EmoteGroup,
): EmoteGroup | null {
  if (answer === null) return null;
  if (answer === NOT_THERE) return empty;
  return parse(answer);
}

const emptyGroup = (source: '7tv' | 'bttv' | 'ffz', title: string): EmoteGroup => ({
  id: source,
  source,
  title,
  note: THIRD_PARTY_NOTE,
  emotes: [],
});

// ── Twitch ──────────────────────────────────────────────────────────────────

interface HelixEmote {
  id?: string;
  name?: string;
  tier?: string;
  emote_type?: string;
  format?: string[];
}

/** Twitch's own emote groups, in the order viewers unlock them. */
export function groupTwitchEmotes(data: HelixEmote[]): EmoteGroup[] {
  const groups = new Map<string, EmoteGroup>();
  const add = (id: string, title: string, note: string, emote: PublicEmote) => {
    let group = groups.get(id);
    if (!group) {
      group = { id, source: 'twitch', title, note, emotes: [] };
      groups.set(id, group);
    }
    group.emotes.push(emote);
  };
  for (const e of data) {
    if (!e.id || !SAFE_ID.test(e.id) || !e.name) continue;
    const animated = e.format?.includes('animated') ?? false;
    const emote: PublicEmote = {
      name: e.name,
      url: `https://static-cdn.jtvnw.net/emoticons/v2/${e.id}/${animated ? 'animated' : 'static'}/dark/2.0`,
      animated,
    };
    if (e.emote_type === 'follower') {
      add('twitch-follower', 'Follower', 'Follow the channel to use these.', emote);
    } else if (e.emote_type === 'bitstier') {
      add('twitch-bits', 'Bits', 'Unlocked by cheering Bits in the channel.', emote);
    } else if (e.emote_type !== 'subscriptions') {
      // Twitch leaves the type blank for some (e.g. older or reward emotes).
      add('twitch-other', 'More emotes', 'More of the channel’s emotes.', emote);
    } else {
      const tier = e.tier === '3000' ? 3 : e.tier === '2000' ? 2 : 1;
      add(
        `twitch-tier${tier}`,
        `Subscriber · Tier ${tier}`,
        tier === 1 ? 'Subscribe to use these.' : `Subscribe at Tier ${tier} to use these.`,
        emote,
      );
    }
  }
  const order = [
    'twitch-follower',
    'twitch-tier1',
    'twitch-tier2',
    'twitch-tier3',
    'twitch-bits',
    'twitch-other',
  ];
  return order.flatMap((id) => {
    const group = groups.get(id);
    return group ? [{ ...group, emotes: group.emotes.sort(byName) }] : [];
  });
}

async function twitchGroups(userId: string): Promise<EmoteGroup[] | null> {
  const json = await twitchAppGet<{ data?: HelixEmote[] }>('/chat/emotes', {
    broadcaster_id: userId,
  });
  return json?.data ? groupTwitchEmotes(json.data) : null;
}

// ── 7TV, BTTV, FFZ ──────────────────────────────────────────────────────────

const THIRD_PARTY_NOTE = 'Shows for viewers with the extension installed.';

export function sevenTvGroup(json: unknown): EmoteGroup | null {
  const body = json as { emote_set?: { emotes?: unknown } | null } | null;
  // On 7TV but with no emote set picked: nothing to show.
  if (body && typeof body === 'object' && body.emote_set === null) return emptyGroup('7tv', '7TV');
  const set = body?.emote_set;
  if (!Array.isArray(set?.emotes)) return null;
  const emotes = (set.emotes as { id?: string; name?: string; data?: { animated?: boolean } }[])
    .filter((e) => e.id && SAFE_ID.test(e.id) && e.name)
    .map((e) => ({
      name: e.name as string,
      url: `https://cdn.7tv.app/emote/${e.id}/2x.webp`,
      animated: Boolean(e.data?.animated),
    }));
  return { id: '7tv', source: '7tv', title: '7TV', note: THIRD_PARTY_NOTE, emotes: emotes.sort(byName) };
}

export function bttvGroup(json: unknown): EmoteGroup | null {
  const body = json as { channelEmotes?: unknown; sharedEmotes?: unknown } | null;
  if (!body || (!Array.isArray(body.channelEmotes) && !Array.isArray(body.sharedEmotes))) {
    return null;
  }
  const list = [
    ...((Array.isArray(body.channelEmotes) ? body.channelEmotes : []) as unknown[]),
    ...((Array.isArray(body.sharedEmotes) ? body.sharedEmotes : []) as unknown[]),
  ] as { id?: string; code?: string; animated?: boolean; imageType?: string }[];
  const emotes = list
    .filter((e) => e.id && SAFE_ID.test(e.id) && e.code)
    .map((e) => ({
      name: e.code as string,
      url: `https://cdn.betterttv.net/emote/${e.id}/2x`,
      animated: Boolean(e.animated) || e.imageType === 'gif',
    }));
  return { id: 'bttv', source: 'bttv', title: 'BTTV', note: THIRD_PARTY_NOTE, emotes: emotes.sort(byName) };
}

export function ffzGroup(json: unknown): EmoteGroup | null {
  const sets = (json as { sets?: unknown } | null)?.sets;
  if (!sets || typeof sets !== 'object') return null;
  const emotes = Object.values(sets as Record<string, { emoticons?: unknown }>)
    .flatMap((set) => (Array.isArray(set?.emoticons) ? set.emoticons : []))
    .map((e) => e as { id?: number | string; name?: string; animated?: unknown })
    .filter((e) => e.id !== undefined && SAFE_ID.test(String(e.id)) && e.name)
    .map((e) => {
      const animated = Boolean(e.animated);
      return {
        name: e.name as string,
        url: animated
          ? `https://cdn.frankerfacez.com/emote/${e.id}/animated/2.webp`
          : `https://cdn.frankerfacez.com/emote/${e.id}/2`,
        animated,
      };
    });
  return { id: 'ffz', source: 'ffz', title: 'FFZ', note: THIRD_PARTY_NOTE, emotes: emotes.sort(byName) };
}

// ── Loading ─────────────────────────────────────────────────────────────────

async function userIdFor(login: string): Promise<string | null> {
  const json = await twitchAppGet<{ data?: { id?: string }[] }>('/users', { login });
  const id = json?.data?.[0]?.id;
  return id && TWITCH_USER_ID.test(id) ? id : null;
}

async function refresh(login: string, now: number): Promise<void> {
  const previous = cache.get(login);
  const userId = await userIdFor(login);
  if (!userId) {
    cache.set(login, { groups: previous?.groups ?? [], freshUntil: now + RETRY_MS });
    return;
  }
  const [twitch, seven, bttv, ffz] = await Promise.all([
    twitchGroups(userId),
    getJson(`https://7tv.io/v3/users/twitch/${userId}`).then((a) =>
      readProvider(a, sevenTvGroup, emptyGroup('7tv', '7TV')),
    ),
    getJson(`https://api.betterttv.net/3/cached/users/twitch/${userId}`).then((a) =>
      readProvider(a, bttvGroup, emptyGroup('bttv', 'BTTV')),
    ),
    getJson(`https://api.frankerfacez.com/v1/room/id/${userId}`).then((a) =>
      readProvider(a, ffzGroup, emptyGroup('ffz', 'FFZ')),
    ),
  ]);
  // A provider that couldn't be asked keeps what it showed last time; one
  // that says the channel isn't there (any more) shows nothing.
  const kept = (source: EmoteSource) => previous?.groups.filter((g) => g.source === source) ?? [];
  const groups = [
    ...(twitch ?? kept('twitch')),
    ...(seven ? [seven] : kept('7tv')),
    ...(bttv ? [bttv] : kept('bttv')),
    ...(ffz ? [ffz] : kept('ffz')),
  ].filter((g) => g.emotes.length > 0);
  const failed = !twitch;
  cache.delete(login);
  cache.set(login, { groups, freshUntil: now + (failed ? RETRY_MS : EMOTES_TTL_MS) });
  while (cache.size > MAX_CHANNELS) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

/**
 * The running lookup for the channel when its cached emotes are missing or
 * stale (one shared lookup per channel), or null when the cache is fresh.
 */
function refreshIfStale(login: string, now: number): Promise<void> | null {
  const entry = cache.get(login);
  if (entry && entry.freshUntil > now) return null;
  let run = inflight.get(login);
  if (!run) {
    run = refresh(login, now)
      .catch(() => undefined)
      .finally(() => inflight.delete(login));
    inflight.set(login, run);
  }
  return run;
}

/**
 * The channel's cached emote groups right now, without waiting: null when
 * nothing is cached yet. A missing or stale entry starts a lookup in the
 * background (the Bonk overlay's poll calls this every second, so the
 * providers are still asked at most once per EMOTES_TTL_MS, or RETRY_MS after
 * a failure).
 */
export function peekChannelEmotes(channel: string, now: number = Date.now()): EmoteGroup[] | null {
  const login = channel.toLowerCase();
  if (!TWITCH_LOGIN.test(login)) return null;
  void refreshIfStale(login, now);
  return cache.get(login)?.groups ?? null;
}

/**
 * The channel's emote groups (empty ones left out). Waits at most a couple of
 * seconds for the providers; a slow lookup finishes in the background and
 * fills the cache for the next view.
 */
export async function getChannelEmotes(
  channel: string,
  now: number = Date.now(),
): Promise<EmoteGroup[]> {
  const login = channel.toLowerCase();
  if (!TWITCH_LOGIN.test(login)) return [];
  const run = refreshIfStale(login, now);
  if (run) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      run,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, BUDGET_MS);
      }),
    ]);
    clearTimeout(timer);
  }
  return cache.get(login)?.groups ?? [];
}

/** Test hook. */
export function resetEmoteCache(): void {
  cache.clear();
  inflight.clear();
}
