import { twitchPermissionRank, type TwitchPermission } from '@refx/shared';
import type { TwitchHelix } from '../lib/twitchChat/helix';
import type { ChannelState, ChatRuntime } from './twitchChatRuntime';

/**
 * What the bot asks Twitch about a viewer who used the viewer site (a web
 * reward redeem, a web TTS message) before their text goes on stream: their
 * level in the channel (chat reads it from badges; the web has none) and
 * whether they're banned or timed out. Shared by the reward and TTS outboxes,
 * so both answer the same way and a channel whose ban list can't be read is
 * only asked again every UNCHECKABLE_MS.
 */

/** A channel whose ban list can't be read isn't asked again for this long. */
const UNCHECKABLE_MS = 10 * 60_000;
/** Scopes that let a token read the channel's ban list. */
const BAN_SCOPES = ['moderation:read', 'moderator:manage:banned_users'];
/** Scopes that let a token read who holds each role (the filters' exemptions). */
const ROLE_SCOPES = {
  moderator: ['moderation:read', 'channel:manage:moderators'],
  vip: ['channel:read:vips', 'channel:manage:vips'],
  subscriber: ['channel:read:subscriptions'],
} as const;

/**
 * 'clear' / 'banned'; 'unchecked' when no token can read the ban list (the
 * text must not go out); 'retry' when Twitch didn't answer (ask again later).
 */
export type BanCheck = 'clear' | 'banned' | 'unchecked' | 'retry';

/** What Twitch's chat would do with the text (see chatCheck). */
export type ChatCheck =
  | 'clear'
  | 'held'
  | 'emote_only'
  | 'subscribers_only'
  | 'followers_only'
  | 'unchecked'
  | 'retry';

/** Scopes that let the broadcaster's token ask AutoMod about a message. */
const AUTOMOD_SCOPES = ['moderation:read'];

/** Twitch didn't answer (unreachable, rate limited, down): ask again later. */
const transient = (status: number) => status === 0 || status === 429 || status >= 500;

export class TwitchViewerChecks {
  /** broadcasterId → until when its ban list isn't asked for (no usable token). */
  private readonly uncheckable = new Map<string, number>();
  /** broadcasterId → until when AutoMod isn't asked (no usable token). */
  private readonly automodUncheckable = new Map<string, number>();

  constructor(private readonly rt: ChatRuntime) {}

  /**
   * A token that can make a call needing one of these scopes in this channel:
   * the broadcaster's, or the bot's own on its own channel. Scopes are
   * checked first: Twitch answers a missing one with 401, which would make
   * every call refresh the token.
   */
  private async channelHelix(state: ChannelState, scopes: readonly string[]): Promise<TwitchHelix | null> {
    const owner = await this.rt.broadcasterHelix(state);
    const account = owner ? await owner.account() : null;
    if (owner && account?.scopes.some((scope) => scopes.includes(scope))) return owner;
    if (this.rt.bot.id && this.rt.bot.id === state.broadcasterId) {
      const bot = await this.rt.helix.account();
      if (bot?.scopes.some((scope) => scopes.includes(scope))) return this.rt.helix;
    }
    return null;
  }

  /**
   * The viewer's level in the channel, as chat would read it from badges.
   * A role Twitch can't be asked about (a scope missing) counts as not held,
   * so the text is checked more strictly, never less; 'retry' when Twitch
   * didn't answer.
   */
  async viewerLevel(state: ChannelState, userId: string): Promise<TwitchPermission | 'retry'> {
    if (userId === state.broadcasterId) return 'broadcaster';
    for (const role of ['moderator', 'vip', 'subscriber'] as const) {
      const helix = await this.channelHelix(state, ROLE_SCOPES[role]);
      if (!helix) continue;
      const result = await helix.channelRole(role, state.broadcasterId, userId);
      if (result.listed) return role;
      if (result.listed === null && (result.status === 0 || result.status === 429 || result.status >= 500)) {
        return 'retry';
      }
    }
    return 'everyone';
  }

  /**
   * What Twitch itself does to a chat message before the bot ever sees it,
   * for text the viewer site would put on stream (a web TTS message, a web
   * reward's input): the channel's chat modes (emote-only, subscribers-only,
   * followers-only with its minimum follow time, with Twitch's exemptions:
   * mods and the broadcaster skip them all, VIPs skip followers-only and
   * subscribers-only, subscribers skip subscribers-only), then AutoMod (Check
   * AutoMod Status, the broadcaster's token with moderation:read; mods and the
   * broadcaster are never held). `levelOf` is the viewer's level, only asked
   * for when a mode is on or AutoMod would hold the text.
   *
   * 'held' = AutoMod would hold it; a mode = chat is in that mode and the
   * viewer couldn't talk; 'unchecked' = no token can ask (the text must not go
   * out); 'retry' = Twitch didn't answer (ask again later). What Twitch can't
   * be asked (verified email or phone, a minimum account age) isn't checked.
   */
  async chatCheck(
    state: ChannelState,
    message: { id: string; userId: string; text: string },
    levelOf: () => Promise<TwitchPermission | 'retry'>,
  ): Promise<ChatCheck> {
    if (message.userId === state.broadcasterId) return 'clear';

    const modes = await this.rt.helix.chatModes(state.broadcasterId);
    if (!modes.settings) return transient(modes.status) ? 'retry' : 'unchecked';
    const { settings } = modes;
    if (settings.emoteOnly || settings.subscribersOnly || settings.followersOnly) {
      const level = await levelOf();
      if (level === 'retry') return 'retry';
      const rank = twitchPermissionRank(level);
      if (rank < twitchPermissionRank('moderator')) {
        if (settings.emoteOnly) return 'emote_only';
        if (settings.subscribersOnly && rank < twitchPermissionRank('subscriber')) return 'subscribers_only';
        if (settings.followersOnly && rank < twitchPermissionRank('vip')) {
          const follow = await this.rt.helix.followState(state.broadcasterId, message.userId);
          if (follow.at === undefined) return transient(follow.status) ? 'retry' : 'unchecked';
          if (!follow.at || Date.now() - follow.at.getTime() < settings.followMinutes * 60_000) {
            return 'followers_only';
          }
        }
      }
    }

    const until = this.automodUncheckable.get(state.broadcasterId) ?? 0;
    if (until > Date.now()) return 'unchecked';
    const helix = await this.channelHelix(state, AUTOMOD_SCOPES);
    if (!helix) {
      this.automodUncheckable.set(state.broadcasterId, Date.now() + UNCHECKABLE_MS);
      this.rt.ctx.logger.warn(
        { channel: state.login },
        'Twitch viewer site: no token can ask AutoMod (reconnect the broadcaster); refunding website text',
      );
      return 'unchecked';
    }
    const automod = await helix.automodPermitted(state.broadcasterId, message.id, message.text);
    if (automod.permitted === true) return 'clear';
    if (automod.permitted === false) {
      const level = await levelOf();
      if (level === 'retry') return 'retry';
      return twitchPermissionRank(level) >= twitchPermissionRank('moderator') ? 'clear' : 'held';
    }
    if (transient(automod.status)) return 'retry';
    this.automodUncheckable.set(state.broadcasterId, Date.now() + UNCHECKABLE_MS);
    this.rt.ctx.logger.warn(
      { channel: state.login, status: automod.status },
      'Twitch viewer site: Twitch refused the AutoMod check; refunding website text for now',
    );
    return 'unchecked';
  }

  /** Whether the viewer is banned or timed out in the channel (Twitch's ban list). */
  async banCheck(state: ChannelState, userId: string, what = 'web redeems'): Promise<BanCheck> {
    if (userId === state.broadcasterId) return 'clear';
    const until = this.uncheckable.get(state.broadcasterId) ?? 0;
    if (until > Date.now()) return 'unchecked';
    const helix = await this.channelHelix(state, BAN_SCOPES);
    if (!helix) {
      this.uncheckable.set(state.broadcasterId, Date.now() + UNCHECKABLE_MS);
      this.rt.ctx.logger.warn(
        { channel: state.login },
        `Twitch viewer site: no token can read the ban list (reconnect the broadcaster); refunding ${what}`,
      );
      return 'unchecked';
    }
    const result = await helix.banState(state.broadcasterId, userId);
    if (result.banned !== null) return result.banned ? 'banned' : 'clear';
    // Twitch didn't answer: keep the lease, so it's asked again when it runs out.
    if (result.status === 0 || result.status === 429 || result.status >= 500) return 'retry';
    // Refused (a scope was taken away, the token needs reconnecting): not
    // asked again for a while, and refunded meanwhile.
    this.uncheckable.set(state.broadcasterId, Date.now() + UNCHECKABLE_MS);
    this.rt.ctx.logger.warn(
      { channel: state.login, status: result.status },
      `Twitch viewer site: Twitch refused the ban check; refunding ${what} for now`,
    );
    return 'unchecked';
  }
}
