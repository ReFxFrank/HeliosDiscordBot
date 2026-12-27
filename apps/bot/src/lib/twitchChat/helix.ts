import {
  TWITCH_BOT_ACCOUNT_ID,
  freshTwitchAccount,
  refreshTwitchAccount,
  type PrismaClient,
  type TwitchAccountTokens,
} from '@refx/database';

/**
 * Twitch Helix API as one of the instance's connected accounts: the chat bot
 * ("bot", a moderator in the channel) or a broadcaster ("broadcaster:<id>",
 * needed for subs/bits/hype/poll alerts and !settitle / !setgame).
 */

export const broadcasterAccountId = (twitchUserId: string) => `broadcaster:${twitchUserId}`;

export interface HelixResult<T> {
  status: number;
  data: T | null;
  message?: string;
}

export interface HelixUser {
  id: string;
  login: string;
  display_name: string;
  created_at?: string;
  profile_image_url?: string;
}

export interface HelixStream {
  id: string;
  started_at: string;
  game_name: string;
  title: string;
  viewer_count: number;
}

export interface HelixChannel {
  broadcaster_id: string;
  broadcaster_login: string;
  broadcaster_name: string;
  game_id: string;
  game_name: string;
  title: string;
}

/** A Creator Goal from GET /goals (Helix calls the follower goal "follower"). */
export interface HelixGoal {
  id: string;
  type: string;
  description: string;
  current_amount: number;
  target_amount: number;
  created_at?: string;
}

export interface HelixChatter {
  user_id: string;
  user_login: string;
  user_name: string;
}

type Query = Record<string, string | string[] | undefined>;

export class TwitchHelix {
  constructor(
    private readonly db: PrismaClient,
    readonly accountId: string = TWITCH_BOT_ACCOUNT_ID,
  ) {}

  /** The connected account, refreshed if near expiry; null if none. */
  account(): Promise<TwitchAccountTokens | null> {
    return freshTwitchAccount(this.db, this.accountId);
  }

  async request<T>(
    method: 'GET' | 'POST' | 'DELETE' | 'PATCH' | 'PUT',
    path: string,
    options: { query?: Query; body?: unknown } = {},
  ): Promise<HelixResult<T>> {
    const clientId = process.env.TWITCH_CLIENT_ID;
    let account = await this.account();
    if (!account || !clientId) return { status: 0, data: null, message: 'Not connected' };

    const url = new URL(`https://api.twitch.tv/helix${path}`);
    for (const [key, value] of Object.entries(options.query ?? {})) {
      if (value === undefined) continue;
      for (const item of Array.isArray(value) ? value : [value]) url.searchParams.append(key, item);
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      let res: Response;
      try {
        res = await fetch(url, {
          method,
          headers: {
            'Client-Id': clientId,
            Authorization: `Bearer ${account.accessToken}`,
            ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          },
          body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
          signal: AbortSignal.timeout(15_000),
        });
      } catch (err) {
        return {
          status: 0,
          data: null,
          message: err instanceof Error ? err.message : 'fetch failed',
        };
      }
      if (res.status === 401 && attempt === 0) {
        // Token revoked or expired early: refresh once and retry.
        const refreshed = await refreshTwitchAccount(this.db, this.accountId);
        if (!refreshed) return { status: 401, data: null, message: 'Account needs reconnecting' };
        account = refreshed;
        continue;
      }
      if (res.status === 204) return { status: 204, data: null };
      const json = (await res.json().catch(() => null)) as (T & { message?: string }) | null;
      return { status: res.status, data: res.ok ? json : null, message: json?.message };
    }
    return { status: 401, data: null, message: 'Unauthorized' };
  }

  // ── Users & channels ──────────────────────────────────────────────────────

  async usersByLogin(logins: string[]): Promise<HelixUser[]> {
    const clean = logins.map((l) => l.replace(/^@/, '').toLowerCase()).filter(Boolean);
    if (clean.length === 0) return [];
    const res = await this.request<{ data: HelixUser[] }>('GET', '/users', {
      query: { login: clean.slice(0, 100) },
    });
    return res.data?.data ?? [];
  }

  /** One user by login: null when Twitch knows nobody by it, undefined when Twitch didn't answer. */
  async findUser(login: string): Promise<HelixUser | null | undefined> {
    const res = await this.request<{ data: HelixUser[] }>('GET', '/users', { query: { login } });
    return res.data ? (res.data.data[0] ?? null) : undefined;
  }

  async usersById(ids: string[]): Promise<HelixUser[]> {
    if (ids.length === 0) return [];
    const res = await this.request<{ data: HelixUser[] }>('GET', '/users', {
      query: { id: ids.slice(0, 100) },
    });
    return res.data?.data ?? [];
  }

  /** Live stream info, or null when offline; undefined when Twitch failed. */
  async stream(userId: string): Promise<HelixStream | null | undefined> {
    const res = await this.request<{ data: HelixStream[] }>('GET', '/streams', {
      query: { user_id: userId },
    });
    if (!res.data) return undefined;
    return res.data.data[0] ?? null;
  }

  async channel(userId: string): Promise<HelixChannel | null> {
    const res = await this.request<{ data: HelixChannel[] }>('GET', '/channels', {
      query: { broadcaster_id: userId },
    });
    return res.data?.data[0] ?? null;
  }

  /** Change title and/or category (broadcaster token). */
  async modifyChannel(
    broadcasterId: string,
    patch: { title?: string; game_id?: string },
  ): Promise<boolean> {
    const res = await this.request('PATCH', '/channels', {
      query: { broadcaster_id: broadcasterId },
      body: patch,
    });
    return res.status === 204;
  }

  async searchCategory(name: string): Promise<{ id: string; name: string } | null> {
    const res = await this.request<{ data: { id: string; name: string }[] }>(
      'GET',
      '/search/categories',
      { query: { query: name, first: '5' } },
    );
    const list = res.data?.data ?? [];
    return list.find((c) => c.name.toLowerCase() === name.toLowerCase()) ?? list[0] ?? null;
  }

  /** When `userId` followed, null if they don't; undefined when Twitch failed. */
  async followedAt(broadcasterId: string, userId: string): Promise<Date | null | undefined> {
    const res = await this.request<{ data: { followed_at: string }[] }>(
      'GET',
      '/channels/followers',
      { query: { broadcaster_id: broadcasterId, user_id: userId } },
    );
    if (!res.data) return undefined;
    const at = res.data.data[0]?.followed_at;
    return at ? new Date(at) : null;
  }

  async followerCount(broadcasterId: string): Promise<number | null> {
    const res = await this.request<{ total: number }>('GET', '/channels/followers', {
      query: { broadcaster_id: broadcasterId, first: '1' },
    });
    return res.data?.total ?? null;
  }

  /** Subscriber count (broadcaster token). */
  async subscriberCount(broadcasterId: string): Promise<number | null> {
    const res = await this.request<{ total: number }>('GET', '/subscriptions', {
      query: { broadcaster_id: broadcasterId, first: '1' },
    });
    return res.data?.total ?? null;
  }

  /**
   * The channel's subscriber count and sub points (tier 1 = 1, tier 2 = 2,
   * tier 3 = 6), as Twitch counts them (broadcaster token,
   * channel:read:subscriptions). Null when Twitch didn't answer.
   */
  async subscriptionSummary(
    broadcasterId: string,
  ): Promise<{ total: number; points: number } | null> {
    const res = await this.request<{ total?: number; points?: number }>('GET', '/subscriptions', {
      query: { broadcaster_id: broadcasterId, first: '1' },
    });
    const total = res.data?.total;
    if (typeof total !== 'number' || !Number.isFinite(total)) return null;
    const points = res.data?.points;
    return {
      total,
      points: typeof points === 'number' && Number.isFinite(points) ? points : total,
    };
  }

  /**
   * The channel's active Creator Goals (broadcaster token, channel:read:goals).
   * Null when Twitch didn't answer (or the scope is missing).
   */
  async goals(broadcasterId: string): Promise<HelixGoal[] | null> {
    const res = await this.request<{ data: HelixGoal[] }>('GET', '/goals', {
      query: { broadcaster_id: broadcasterId },
    });
    if (res.status !== 200 || !res.data || !Array.isArray(res.data.data)) return null;
    return res.data.data;
  }

  /** People in chat (up to 1000 sampled) and the total. */
  async chatters(
    broadcasterId: string,
    moderatorId: string,
  ): Promise<{ total: number; logins: string[] } | null> {
    const res = await this.request<{ data: { user_login: string }[]; total: number }>(
      'GET',
      '/chat/chatters',
      { query: { broadcaster_id: broadcasterId, moderator_id: moderatorId, first: '1000' } },
    );
    if (!res.data) return null;
    return { total: res.data.total, logins: res.data.data.map((c) => c.user_login) };
  }

  /**
   * Everyone in chat, 1000 a page (bot token + moderator:read:chatters).
   * Null when the first page fails; a later failure keeps what was read.
   */
  async allChatters(
    broadcasterId: string,
    moderatorId: string,
    maxPages = 20,
  ): Promise<HelixChatter[] | null> {
    const out: HelixChatter[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < maxPages; page++) {
      const res = await this.request<{ data: HelixChatter[]; pagination?: { cursor?: string } }>(
        'GET',
        '/chat/chatters',
        {
          query: {
            broadcaster_id: broadcasterId,
            moderator_id: moderatorId,
            first: '1000',
            after: cursor,
          },
        },
      );
      if (!res.data) return page === 0 ? null : out;
      out.push(...res.data.data);
      cursor = res.data.pagination?.cursor;
      if (!cursor) break;
    }
    return out;
  }

  /** Channels where the bot account is a moderator. */
  async moderatedChannelIds(botId: string): Promise<Set<string> | null> {
    const ids = new Set<string>();
    let cursor: string | undefined;
    for (let page = 0; page < 10; page++) {
      const res = await this.request<{
        data: { broadcaster_id: string }[];
        pagination?: { cursor?: string };
      }>('GET', '/moderation/channels', {
        query: { user_id: botId, first: '100', after: cursor },
      });
      if (!res.data) return null;
      for (const row of res.data.data) ids.add(row.broadcaster_id);
      cursor = res.data.pagination?.cursor;
      if (!cursor) break;
    }
    return ids;
  }

  async channelEmotes(broadcasterId: string): Promise<string[]> {
    const res = await this.request<{ data: { name: string }[] }>('GET', '/chat/emotes', {
      query: { broadcaster_id: broadcasterId },
    });
    return (res.data?.data ?? []).map((e) => e.name);
  }

  // ── Chat ──────────────────────────────────────────────────────────────────

  async sendMessage(
    broadcasterId: string,
    senderId: string,
    message: string,
    replyTo?: string,
  ): Promise<{ ok: boolean; reason?: string }> {
    const res = await this.request<{
      data: { is_sent: boolean; drop_reason?: { message?: string } | null }[];
    }>('POST', '/chat/messages', {
      body: {
        broadcaster_id: broadcasterId,
        sender_id: senderId,
        message: message.slice(0, 500),
        ...(replyTo ? { reply_parent_message_id: replyTo } : {}),
      },
    });
    const result = res.data?.data[0];
    if (!result) return { ok: false, reason: res.message ?? `HTTP ${res.status}` };
    return result.is_sent
      ? { ok: true }
      : { ok: false, reason: result.drop_reason?.message ?? 'dropped' };
  }

  /** Whisper (the bot account needs a verified phone number). */
  async whisper(fromId: string, toId: string, message: string): Promise<boolean> {
    const res = await this.request('POST', '/whispers', {
      query: { from_user_id: fromId, to_user_id: toId },
      body: { message: message.slice(0, 500) },
    });
    return res.status === 204;
  }

  async deleteMessage(
    broadcasterId: string,
    moderatorId: string,
    messageId: string,
  ): Promise<boolean> {
    const res = await this.request('DELETE', '/moderation/chat', {
      query: { broadcaster_id: broadcasterId, moderator_id: moderatorId, message_id: messageId },
    });
    return res.status === 204;
  }

  /** Time out (seconds) or ban (seconds = null). */
  async ban(
    broadcasterId: string,
    moderatorId: string,
    userId: string,
    seconds: number | null,
    reason: string,
  ): Promise<boolean> {
    const res = await this.request('POST', '/moderation/bans', {
      query: { broadcaster_id: broadcasterId, moderator_id: moderatorId },
      body: {
        data: {
          user_id: userId,
          ...(seconds !== null ? { duration: Math.max(1, Math.min(1_209_600, seconds)) } : {}),
          reason: reason.slice(0, 500),
        },
      },
    });
    return res.status === 200;
  }

  /**
   * Whether a user is banned or timed out in a channel right now. Twitch only
   * answers this for the broadcaster's own token (moderation:read or
   * moderator:manage:banned_users). `banned` is null when Twitch didn't
   * answer; `status` says why (0 = unreachable).
   */
  async banState(
    broadcasterId: string,
    userId: string,
    now = Date.now(),
  ): Promise<{ status: number; banned: boolean | null }> {
    const res = await this.request<{ data: { user_id: string; expires_at: string }[] }>(
      'GET',
      '/moderation/banned',
      { query: { broadcaster_id: broadcasterId, user_id: userId } },
    );
    if (res.status !== 200 || !res.data) return { status: res.status, banned: null };
    const banned = res.data.data.some((row) => {
      if (row.user_id !== userId) return false;
      // "" = a permanent ban; otherwise a timeout until expires_at.
      if (!row.expires_at) return true;
      const until = Date.parse(row.expires_at);
      return !Number.isFinite(until) || until > now;
    });
    return { status: 200, banned };
  }

  /**
   * Whether the user holds a role in the channel (broadcaster token):
   * moderator (moderation:read), VIP (channel:read:vips) or subscriber
   * (channel:read:subscriptions). `listed` is null when Twitch didn't answer;
   * `status` says why (0 = unreachable).
   */
  async channelRole(
    role: 'moderator' | 'vip' | 'subscriber',
    broadcasterId: string,
    userId: string,
  ): Promise<{ status: number; listed: boolean | null }> {
    const path =
      role === 'moderator' ? '/moderation/moderators' : role === 'vip' ? '/channels/vips' : '/subscriptions';
    const res = await this.request<{ data: { user_id: string }[] }>('GET', path, {
      query: { broadcaster_id: broadcasterId, user_id: userId },
    });
    if (res.status !== 200 || !res.data || !Array.isArray(res.data.data)) {
      return { status: res.status, listed: null };
    }
    return { status: 200, listed: res.data.data.some((row) => row.user_id === userId) };
  }

  /**
   * Whether Twitch would let this text into the channel's chat (Check AutoMod
   * Status; the broadcaster's own token with moderation:read). `permitted` is
   * false when AutoMod would hold it; null when Twitch didn't answer, and
   * `status` says why (0 = unreachable).
   */
  async automodPermitted(
    broadcasterId: string,
    msgId: string,
    text: string,
  ): Promise<{ status: number; permitted: boolean | null }> {
    const res = await this.request<{ data: { msg_id: string; is_permitted: boolean }[] }>(
      'POST',
      '/moderation/enforcements/status',
      { query: { broadcaster_id: broadcasterId }, body: { data: [{ msg_id: msgId, msg_text: text }] } },
    );
    if (res.status !== 200 || !res.data || !Array.isArray(res.data.data)) {
      return { status: res.status, permitted: null };
    }
    const row = res.data.data.find((entry) => entry.msg_id === msgId);
    return { status: 200, permitted: typeof row?.is_permitted === 'boolean' ? row.is_permitted : null };
  }

  /**
   * The channel's chat modes (Get Chat Settings; any user token). `settings`
   * is null when Twitch didn't answer; `status` says why (0 = unreachable).
   */
  async chatModes(broadcasterId: string): Promise<{
    status: number;
    settings: {
      emoteOnly: boolean;
      subscribersOnly: boolean;
      followersOnly: boolean;
      /** How long a viewer must have followed in followers-only mode. */
      followMinutes: number;
    } | null;
  }> {
    const res = await this.request<{
      data: {
        emote_mode?: boolean;
        subscriber_mode?: boolean;
        follower_mode?: boolean;
        follower_mode_duration?: number | null;
      }[];
    }>('GET', '/chat/settings', { query: { broadcaster_id: broadcasterId } });
    const row = res.status === 200 && Array.isArray(res.data?.data) ? res.data.data[0] : undefined;
    if (!row) return { status: res.status === 200 ? 502 : res.status, settings: null };
    return {
      status: 200,
      settings: {
        emoteOnly: row.emote_mode === true,
        subscribersOnly: row.subscriber_mode === true,
        followersOnly: row.follower_mode === true,
        followMinutes: Math.max(0, Number(row.follower_mode_duration) || 0),
      },
    };
  }

  /**
   * When `userId` followed the channel (the bot's moderator token,
   * moderator:read:followers): `at` is null when they don't follow, undefined
   * when Twitch didn't answer, and `status` says why (0 = unreachable).
   */
  async followState(broadcasterId: string, userId: string): Promise<{ status: number; at: Date | null | undefined }> {
    const res = await this.request<{ data: { user_id: string; followed_at: string }[] }>(
      'GET',
      '/channels/followers',
      { query: { broadcaster_id: broadcasterId, user_id: userId } },
    );
    if (res.status !== 200 || !res.data || !Array.isArray(res.data.data)) return { status: res.status, at: undefined };
    const row = res.data.data.find((entry) => entry.user_id === userId);
    const at = row ? Date.parse(row.followed_at) : NaN;
    // An unreadable date counts as just now: the stricter answer.
    return { status: 200, at: row ? (Number.isFinite(at) ? new Date(at) : new Date()) : null };
  }

  async unban(broadcasterId: string, moderatorId: string, userId: string): Promise<boolean> {
    const res = await this.request('DELETE', '/moderation/bans', {
      query: { broadcaster_id: broadcasterId, moderator_id: moderatorId, user_id: userId },
    });
    return res.status === 204;
  }

  async shoutout(fromId: string, toId: string, moderatorId: string): Promise<HelixResult<unknown>> {
    return this.request('POST', '/chat/shoutouts', {
      query: { from_broadcaster_id: fromId, to_broadcaster_id: toId, moderator_id: moderatorId },
    });
  }

  /** Create a clip; returns its URL once Twitch has made it. */
  async createClip(broadcasterId: string): Promise<string | null> {
    const res = await this.request<{ data: { id: string }[] }>('POST', '/clips', {
      query: { broadcaster_id: broadcasterId },
    });
    const id = res.data?.data[0]?.id;
    return id ? `https://clips.twitch.tv/${id}` : null;
  }

  async subscribe(
    type: string,
    version: string,
    condition: Record<string, string>,
    sessionId: string,
  ): Promise<HelixResult<{ data: { id: string; status: string }[] }>> {
    return this.request('POST', '/eventsub/subscriptions', {
      body: { type, version, condition, transport: { method: 'websocket', session_id: sessionId } },
    });
  }
}
