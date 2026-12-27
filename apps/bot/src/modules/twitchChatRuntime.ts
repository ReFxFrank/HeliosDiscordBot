import type { TwitchChatConfig, TwitchPermission, TwitchResponseType } from '@refx/shared';
import type { BotContext } from '../framework/context';
import type { BlockedTermMatcher } from '../lib/twitchChat/filters';
import type { CompiledKeyword } from '../lib/twitchChat/keywords';
import type { ChatHistory, NukeSpec } from '../lib/twitchChat/nuke';
import type { HelixChannel, HelixStream, TwitchHelix } from '../lib/twitchChat/helix';
import type { VariableContext } from '../lib/twitchChat/variables';
import type { ModLogEntry } from './twitchChatData';
import type { TwitchFrogs } from './twitchFrogs';
import type { TwitchPoints } from './twitchPoints';
import type { TwitchTts } from './twitchTts';

/** Types shared by the Twitch chat service and its handlers. */

export interface ChatEvent {
  broadcaster_user_id: string;
  broadcaster_user_login: string;
  chatter_user_id: string;
  chatter_user_login: string;
  chatter_user_name: string;
  message_id: string;
  message: { text: string; fragments?: { type: string; text: string }[] };
  badges?: { set_id: string }[];
  reply?: { parent_user_login?: string } | null;
  cheer?: { bits: number } | null;
  /** Set during Shared Chat when the message came from a partner channel. */
  source_broadcaster_user_id?: string | null;
}

export interface Radiation {
  spec: NukeSpec;
  until: number;
  logId: string | null;
  hit: Set<string>;
}

export interface ChannelState {
  guildId: string;
  login: string;
  broadcasterId: string;
  config: TwitchChatConfig;
  /**
   * HOMEPAGE_CHANNEL when this channel is it and this server is the one it
   * belongs to (twitchChannelOwner, the rule the web's short addresses use),
   * for publicPagePath; null: the long links (which redirect when needed).
   */
  publicHome: string | null;
  blocked: BlockedTermMatcher;
  keywords: CompiledKeyword[];
  live: boolean;
  timerLastSent: Map<string, number>;
  timerLines: Map<string, number>;
  timerIndex: Map<string, number>;
  /** Live/offline mode the timer clocks were started in (see pickDueTimer). */
  timerMode: 'live' | 'offline' | null;
  /** When any timer last posted here. */
  timerLastAny: number;
  /** When a chat alert last posted here (timers keep their distance from it). */
  lastAlertAt: number;
  cooldowns: Map<string, number>;
  /** login → permit expiry. */
  permits: Map<string, number>;
  /** userId → last filter offence (for escalation). */
  offences: Map<string, number>;
  history: ChatHistory;
  radiation: Radiation[];
  votekick: { targetId: string; target: string; voters: Set<string>; until: number } | null;
  voteskip: { songId: string; voters: Set<string> } | null;
  filesay: { cancelled: boolean } | null;
  /** Followers already thanked this session. */
  thanked: Set<string>;
  stream: { at: number; value: HelixStream | null } | null;
  /**
   * The stream the last stream.online event announced (cleared on
   * stream.offline). Helix's GET /streams lags going live by 30–90 s, so this
   * covers that gap. Its id is the same Twitch stream id Helix reports.
   */
  liveStream: { id: string | null; at: number } | null;
  channelInfo: { at: number; value: HelixChannel | null } | null;
}

export interface Chatter {
  id: string;
  login: string;
  name: string;
  level: TwitchPermission;
  messageId?: string;
}

export type SendResult = 'sent' | 'budget' | 'failed';

export interface ChatRuntime {
  ctx: BotContext;
  /** The bot account's API client. */
  helix: TwitchHelix;
  /** The broadcaster's API client, when they connected their account. */
  broadcasterHelix(state: ChannelState): Promise<TwitchHelix | null>;
  /**
   * The EventSub types the broadcaster's own socket is subscribed to right now
   * (empty without one), e.g. whether channel.bits.use counts bit goals.
   */
  broadcasterEvents(state: ChannelState): ReadonlySet<string>;
  bot: { id: string; login: string };
  startedAt: number;
  /** Loyalty points: earning, game state, refunds. */
  points: TwitchPoints;
  /** Text to speech: the queue the OBS overlay plays, refunds, mod controls. */
  tts: TwitchTts;
  /** Frog box: replies waiting for their reveal, and what goes on the overlay. */
  frogs: TwitchFrogs;
  /**
   * Send a message and say how it went. Only 'budget' is worth another try:
   * nothing left the bot. 'failed' may still have reached chat (a timeout).
   */
  send(state: ChannelState, message: string, replyTo?: string): Promise<SendResult>;
  /** True when Twitch took the message (false: no bot, the send budget, or Twitch refused). */
  say(state: ChannelState, message: string, replyTo?: string): Promise<boolean>;
  /**
   * Answer a chatter the way a command is set to. A whisper that can't be
   * delivered falls back to a chat reply unless `publicFallback` is false.
   */
  respond(
    state: ChannelState,
    chatter: Chatter | null,
    message: string,
    type: TwitchResponseType,
    options?: { publicFallback?: boolean },
  ): Promise<void>;
  variables(
    state: ChannelState,
    chatter: Chatter | null,
    args: string[],
    extra?: { commandId?: string; bits?: number; values?: Record<string, string | number> },
  ): VariableContext;
  stream(state: ChannelState): Promise<HelixStream | null>;
  channel(state: ChannelState): Promise<HelixChannel | null>;
  log(state: ChannelState, entry: ModLogEntry): Promise<string | null>;
  /** Act on a chatter: delete their message, time them out or ban them. */
  punish(
    state: ChannelState,
    chatter: { id: string; login: string; messageId?: string },
    action: 'delete' | 'timeout' | 'ban',
    seconds: number,
    reason: string,
  ): Promise<boolean>;
  dashboardUrl(path: string): string | null;
  /** The current state for a channel (timers started earlier hold an old one). */
  channelState(broadcasterId: string): ChannelState | undefined;
}
