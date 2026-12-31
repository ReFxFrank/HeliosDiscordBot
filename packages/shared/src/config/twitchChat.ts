import { z } from 'zod';
import {
  TWITCH_BONK_BUILTIN_ITEMS,
  TWITCH_BONK_MAX_COUNT,
  TWITCH_BONK_MAX_ITEMS,
  TWITCH_BONK_MAX_REWARDS,
  TWITCH_BONK_MAX_SOUNDS,
  bonkBuiltinImage,
  bonkCustomSoundId,
  bonkImagePath,
  bonkSoundPath,
  isBonkSoundRef,
  TWITCH_MODEL_ACTION_KINDS,
  TWITCH_MODEL_EXPRESSION_MODES,
  type TwitchBonkSoundRef,
} from '../twitchBonk';
import {
  DECK_MEDIA_MODES,
  DECK_MUTE_MODES,
  DECK_OBS_NAME_MAX,
  DECK_SOURCE_MODES,
  DECK_STREAM_MODES,
  TWITCH_DECK_BUTTONS_MAX,
  TWITCH_DECK_COLUMNS_MAX,
  TWITCH_DECK_COLUMNS_MIN,
  TWITCH_DECK_LABEL_MAX,
  TWITCH_DECK_SAY_MAX,
  DECK_DEVICE_ID,
  DECK_DEVICE_KINDS,
  DECK_DEVICE_NONCE,
  TWITCH_DECK_DEVICES_MAX,
  TWITCH_DECK_DEVICE_NAME_MAX,
  isDeckColor,
  isDeckEmoji,
  isDeckIcon,
} from '../twitchDeck';
import {
  REWARD_ALERT_COLOR,
  REWARD_ALERT_DEFAULT_COLOR,
  REWARD_ALERT_NO_SOUND,
  REWARD_ALERT_SOUND_VOLUME_DEFAULT,
  REWARD_ALERT_SECONDS_DEFAULT,
  REWARD_ALERT_SECONDS_MAX,
  REWARD_ALERT_SECONDS_MIN,
  REWARD_ALERT_VOLUME_DEFAULT,
  rewardIconPath,
} from '../twitchRewardAlerts';
import { FROG_DEFAULT_ODDS, type FROG_RARITIES, frogOddsTotal } from '../frogs';
import {
  FROG_POSITIONS,
  FROG_SIZE_DEFAULT,
  FROG_SIZE_MAX,
  FROG_SIZE_MIN,
  FROG_VOLUME_DEFAULT,
} from '../twitchFrogs';
import { twitchHomepageSchema } from './twitchHomepage';
import { twitchStreamAlertsSchema } from './twitchStreamAlerts';

/**
 * Twitch Chat module: a Fossabot-style bot in the streamer's Twitch chat.
 * Custom and default `!commands` with `$(variables)`, keywords, timers, spam
 * filters, blocked terms, chat alerts, quotes, counters, song requests and
 * moderation tools. The bot posts as its own Twitch account (connected once on
 * the dashboard, a moderator in the channel); a few features also need the
 * broadcaster to connect their account.
 */

// ── Permissions ─────────────────────────────────────────────────────────────

/** Who may use something (Twitch chat badges, lowest to highest). */
export const TWITCH_PERMISSIONS = [
  'everyone',
  'subscriber',
  'vip',
  'moderator',
  'broadcaster',
] as const;
export type TwitchPermission = (typeof TWITCH_PERMISSIONS)[number];

export const TWITCH_PERMISSION_LABELS: Record<TwitchPermission, string> = {
  everyone: 'Everyone',
  subscriber: 'Subscribers',
  vip: 'VIPs',
  moderator: 'Moderators',
  broadcaster: 'Broadcaster only',
};

/** Rank for comparisons: a VIP may use subscriber commands, and so on. */
export function twitchPermissionRank(level: TwitchPermission): number {
  return TWITCH_PERMISSIONS.indexOf(level);
}

/** Highest level a chatter holds, from their chat badges' set ids. */
export function twitchLevelFromBadges(badges: readonly string[]): TwitchPermission {
  const has = (id: string) => badges.includes(id);
  if (has('broadcaster')) return 'broadcaster';
  if (has('moderator') || has('lead_moderator')) return 'moderator';
  if (has('vip')) return 'vip';
  if (has('subscriber') || has('founder')) return 'subscriber';
  return 'everyone';
}

export function twitchCanUse(user: TwitchPermission, required: TwitchPermission): boolean {
  return twitchPermissionRank(user) >= twitchPermissionRank(required);
}

// ── Limits ──────────────────────────────────────────────────────────────────

/** Twitch's chat message limit. */
export const TWITCH_MESSAGE_MAX = 500;
export const TWITCH_COMMANDS_MAX = 300;
export const TWITCH_TIMERS_MAX = 30;
export const TWITCH_KEYWORDS_MAX = 100;
export const TWITCH_BLOCKED_TERMS_MAX = 500;
export const TWITCH_TIMER_MESSAGES_MAX = 10;

const id = z.string().regex(/^[a-z0-9-]{1,40}$/);

// ── Variables (documentation for the dashboard; the bot implements them) ──

export interface TwitchVariableDoc {
  token: string;
  desc: string;
  group:
    'Chat' | 'Stream' | 'Users' | 'Counters' | 'Points' | 'Utility' | 'Fun' | 'Socials' | 'Games';
}

export const TWITCH_VARIABLES: TwitchVariableDoc[] = [
  { token: '$(user)', desc: 'Who used the command', group: 'Chat' },
  { token: '$(touser)', desc: 'The first word after the command, or the user', group: 'Chat' },
  { token: '$(query)', desc: 'Everything after the command', group: 'Chat' },
  { token: '$(1)', desc: 'A word after the command: $(1), $(2)…', group: 'Chat' },
  { token: '$(2:)', desc: 'Words from the 2nd on ($(1:3) = 1st to 3rd)', group: 'Chat' },
  { token: '$(channel)', desc: 'The channel name', group: 'Chat' },
  { token: '$(chatters)', desc: 'How many people are in chat', group: 'Chat' },
  { token: '$(msgid)', desc: 'The id of the message that triggered it', group: 'Chat' },
  { token: '$(bits)', desc: 'Bits cheered in the message', group: 'Chat' },
  { token: '$(echo text)', desc: 'Just the text (handy inside other variables)', group: 'Chat' },
  { token: '$(uptime)', desc: 'How long the stream has been live', group: 'Stream' },
  { token: '$(downtime)', desc: 'How long since the last stream ended', group: 'Stream' },
  { token: '$(game)', desc: 'The current category', group: 'Stream' },
  { token: '$(gamesplayed)', desc: 'Categories played this stream', group: 'Stream' },
  { token: '$(title)', desc: 'The stream title', group: 'Stream' },
  { token: '$(viewers)', desc: 'Current viewer count', group: 'Stream' },
  { token: '$(followers)', desc: 'Follower count', group: 'Stream' },
  { token: '$(subcount)', desc: 'Subscriber count (broadcaster connected)', group: 'Stream' },
  { token: '$(botuptime)', desc: 'How long the bot has been running', group: 'Stream' },
  { token: '$(followage)', desc: 'How long the user (or $(touser)) has followed', group: 'Users' },
  { token: '$(followdate)', desc: 'When the user (or $(touser)) followed', group: 'Users' },
  {
    token: '$(accountage)',
    desc: 'How old the user’s (or $(touser)’s) account is',
    group: 'Users',
  },
  { token: '$(accountdate)', desc: 'When the account was made', group: 'Users' },
  { token: '$(randomchatter)', desc: 'A random person in chat', group: 'Users' },
  {
    token: '$(count)',
    desc: 'Times this command was used (counts up each use)',
    group: 'Counters',
  },
  { token: '$(count name)', desc: 'Add 1 to a named counter and show it', group: 'Counters' },
  { token: '$(points)', desc: 'Points of the user (or $(points name))', group: 'Points' },
  { token: '$(pointsrank)', desc: 'Leaderboard place by points', group: 'Points' },
  { token: '$(watchtime)', desc: 'Time watched live (or $(watchtime name))', group: 'Points' },
  { token: '$(pointsname)', desc: 'What points are called here', group: 'Points' },
  {
    token: '$(getcount name)',
    desc: 'Show a named counter without changing it',
    group: 'Counters',
  },
  { token: '$(countdown 2026-12-25)', desc: 'Time left until a date', group: 'Counters' },
  { token: '$(countup 2024-01-01)', desc: 'Time since a date', group: 'Counters' },
  { token: '$(quote)', desc: 'A random quote ($(quote 5) = quote #5)', group: 'Counters' },
  { token: '$(random 1-100)', desc: 'A random number in a range', group: 'Utility' },
  { token: '$(pick a,b,c)', desc: 'One of the options, at random', group: 'Utility' },
  { token: '$(math 2*(3+4))', desc: 'Work out a sum', group: 'Utility' },
  { token: '$(time America/New_York)', desc: 'The time in a timezone', group: 'Utility' },
  { token: '$(weather London)', desc: 'Current weather for a place', group: 'Utility' },
  { token: '$(repeat 3 hi)', desc: 'Repeat text a number of times', group: 'Utility' },
  { token: '$(customapi https://…)', desc: 'The text a web address returns', group: 'Utility' },
  { token: '$(urlencode text)', desc: 'Text made safe for a link', group: 'Utility' },
  { token: '$(8ball)', desc: 'A magic 8-ball answer', group: 'Fun' },
  { token: '$(dadjoke)', desc: 'A random dad joke', group: 'Fun' },
  { token: '$(fact)', desc: 'A random fact', group: 'Fun' },
  { token: '$(twitchemotes)', desc: 'The channel’s Twitch emotes', group: 'Fun' },
  { token: '$(7tvemotes)', desc: 'The channel’s 7TV emotes', group: 'Fun' },
  { token: '$(bttvemotes)', desc: 'The channel’s BTTV emotes', group: 'Fun' },
  { token: '$(ffzemotes)', desc: 'The channel’s FFZ emotes', group: 'Fun' },
  {
    token: '$(youtube)',
    desc: 'Latest video from the YouTube channel set in Integrations',
    group: 'Socials',
  },
  {
    token: '$(tiktok)',
    desc: 'Latest TikTok from the account set in Integrations',
    group: 'Socials',
  },
  {
    token: '$(mastodon)',
    desc: 'Latest post from the Mastodon account set in Integrations',
    group: 'Socials',
  },
  { token: '$(lastfm)', desc: 'What’s playing on Last.fm', group: 'Games' },
  { token: '$(leagueoflegends)', desc: 'League of Legends rank', group: 'Games' },
  { token: '$(teamfighttactics)', desc: 'Teamfight Tactics rank', group: 'Games' },
  { token: '$(valorant)', desc: 'Valorant rank', group: 'Games' },
];

// ── Commands ────────────────────────────────────────────────────────────────

export const TWITCH_RESPONSE_TYPES = ['say', 'mention', 'reply', 'whisper'] as const;
export type TwitchResponseType = (typeof TWITCH_RESPONSE_TYPES)[number];
export const TWITCH_RESPONSE_TYPE_LABELS: Record<TwitchResponseType, string> = {
  say: 'Say (normal message)',
  mention: 'Mention (@user, message)',
  reply: 'Reply (Twitch reply)',
  whisper: 'Whisper (private message)',
};

export const twitchCommandName = z
  .string()
  .trim()
  .toLowerCase()
  .transform((name) => name.replace(/^!+/, ''))
  .pipe(
    z.string().regex(/^[a-z0-9_]{1,30}$/, 'Command names use letters, numbers and _ (up to 30).'),
  );

export const twitchCommandSchema = z.preprocess(
  (raw) => {
    // v1 stored `reply: true` instead of a response type.
    if (raw && typeof raw === 'object' && !('responseType' in raw) && 'reply' in raw) {
      const { reply, ...rest } = raw as Record<string, unknown>;
      return { ...rest, responseType: reply ? 'reply' : 'say' };
    }
    return raw;
  },
  z.object({
    id,
    name: twitchCommandName,
    aliases: z.array(twitchCommandName).max(10).default([]),
    response: z.string().trim().min(1, 'Write a response.').max(TWITCH_MESSAGE_MAX),
    permission: z.enum(TWITCH_PERMISSIONS).default('everyone'),
    responseType: z.enum(TWITCH_RESPONSE_TYPES).default('say'),
    /** Seconds before anyone can use it again. */
    cooldown: z.number().int().min(0).max(86_400).default(5),
    /** Seconds before the same person can use it again. */
    userCooldown: z.number().int().min(0).max(86_400).default(15),
    whenLive: z.boolean().default(true),
    whenOffline: z.boolean().default(true),
    /** Left out of !commands but still works. */
    hidden: z.boolean().default(false),
    /** Whisper the response to someone who hits the cooldown. */
    whisperOnCooldown: z.boolean().default(false),
    /** Disable or delete the command at this time (ISO); null = never. */
    expiresAt: z.string().datetime().nullable().default(null),
    expireAction: z.enum(['disable', 'delete']).default('disable'),
    enabled: z.boolean().default(true),
    /** Who made it from chat (!addcmd), for the logs. */
    createdBy: z.string().max(50).nullable().default(null),
  }),
);
export type TwitchCommand = z.infer<typeof twitchCommandSchema>;

// ── Default commands ────────────────────────────────────────────────────────

export interface TwitchDefaultDoc {
  key: string;
  name: string;
  aliases?: string[];
  usage?: string;
  permission: TwitchPermission;
  group: 'Information' | 'Users' | 'Fun' | 'Points' | 'Songs' | 'TTS' | 'Bonk' | 'Management';
  desc: string;
  /** Default shared cooldown in seconds (5 when unset). */
  cooldown?: number;
  /** Off until switched on (things that act on chatters or cost API calls). */
  offByDefault?: boolean;
  /** Needs the broadcaster's own Twitch connected. */
  broadcaster?: boolean;
  /**
   * Steps aside: a custom command, reward or model action with its name (or an
   * alias) answers instead, and isn't reported as a clash.
   */
  yields?: boolean;
}

export const TWITCH_DEFAULTS = [
  {
    key: 'commands',
    name: 'commands',
    permission: 'everyone',
    group: 'Information',
    desc: 'Links to a page with every chat command and what it does.',
  },
  {
    key: 'game',
    name: 'game',
    permission: 'everyone',
    group: 'Information',
    desc: 'The current category.',
  },
  {
    key: 'gamesplayed',
    name: 'gamesplayed',
    permission: 'everyone',
    group: 'Information',
    desc: 'Categories played this stream, with times.',
  },
  {
    key: 'title',
    name: 'title',
    permission: 'everyone',
    group: 'Information',
    desc: 'The stream title.',
  },
  {
    key: 'uptime',
    name: 'uptime',
    permission: 'everyone',
    group: 'Information',
    desc: 'How long the stream has been live.',
  },
  {
    key: 'downtime',
    name: 'downtime',
    permission: 'everyone',
    group: 'Information',
    desc: 'How long since the last stream.',
  },
  {
    key: 'ping',
    name: 'ping',
    permission: 'everyone',
    group: 'Information',
    desc: 'How long the bot has been running.',
  },
  // Answers only in the homepage channel (the bot checks): it's that community's server.
  {
    key: 'minecraft',
    name: 'minecraft',
    aliases: ['modpack', 'mc'],
    permission: 'everyone',
    group: 'Information',
    desc: 'The Minecraft server: its modpack, address, who’s on and how to join.',
    cooldown: 10,
    yields: true,
  },
  {
    key: 'followage',
    name: 'followage',
    usage: '[user]',
    permission: 'everyone',
    group: 'Users',
    desc: 'How long someone has followed.',
  },
  {
    key: 'followdate',
    name: 'followdate',
    usage: '[user]',
    permission: 'everyone',
    group: 'Users',
    desc: 'When someone followed.',
  },
  {
    key: 'accountage',
    name: 'accountage',
    usage: '[user]',
    permission: 'everyone',
    group: 'Users',
    desc: 'How old someone’s account is.',
  },
  {
    key: 'accountdate',
    name: 'accountdate',
    usage: '[user]',
    permission: 'everyone',
    group: 'Users',
    desc: 'When someone’s account was made.',
  },
  {
    key: 'eightball',
    name: '8ball',
    aliases: ['eightball'],
    usage: '<question>',
    permission: 'everyone',
    group: 'Fun',
    desc: 'Ask the magic 8-ball.',
  },
  {
    key: 'dadjoke',
    name: 'dadjoke',
    permission: 'everyone',
    group: 'Fun',
    desc: 'A random dad joke.',
  },
  { key: 'fact', name: 'fact', permission: 'everyone', group: 'Fun', desc: 'A random fact.' },
  {
    key: 'dictionary',
    name: 'dictionary',
    aliases: ['define'],
    usage: '<word>',
    permission: 'everyone',
    group: 'Fun',
    desc: 'Dictionary definition.',
  },
  {
    key: 'urban',
    name: 'urban',
    aliases: ['urbandictionary'],
    usage: '<word>',
    permission: 'everyone',
    group: 'Fun',
    desc: 'Urban Dictionary definition.',
    offByDefault: true,
  },
  {
    key: 'emotes',
    name: 'emotes',
    permission: 'everyone',
    group: 'Fun',
    desc: 'Links to a page with the channel’s Twitch, 7TV, BTTV and FFZ emotes.',
  },
  {
    key: 'clip',
    name: 'clip',
    permission: 'everyone',
    group: 'Fun',
    desc: 'Clips the last 30 seconds and posts the link.',
  },
  {
    key: 'vanish',
    name: 'vanish',
    permission: 'everyone',
    group: 'Fun',
    desc: 'Times out the sender for 1 second (clears their messages).',
  },
  {
    key: 'votekick',
    name: 'votekick',
    usage: '<user>',
    permission: 'everyone',
    group: 'Fun',
    desc: 'Chat votes to time someone out.',
    offByDefault: true,
  },
  {
    key: 'quote',
    name: 'quote',
    usage: '[number|search] · add/edit/del (mods)',
    permission: 'everyone',
    group: 'Fun',
    desc: 'Show, add and manage quotes.',
  },
  {
    key: 'song',
    name: 'song',
    aliases: ['currentsong'],
    permission: 'everyone',
    group: 'Songs',
    desc: 'The song playing now.',
  },
  {
    key: 'sr',
    name: 'sr',
    aliases: ['songrequest'],
    usage: '<link or search>',
    permission: 'everyone',
    group: 'Songs',
    desc: 'Request a song.',
  },
  {
    key: 'queue',
    name: 'queue',
    aliases: ['songqueue', 'songs'],
    permission: 'everyone',
    group: 'Songs',
    desc: 'Link to the song queue.',
  },
  {
    key: 'wrongsong',
    name: 'wrongsong',
    permission: 'everyone',
    group: 'Songs',
    desc: 'Removes your latest request.',
  },
  {
    key: 'voteskip',
    name: 'voteskip',
    permission: 'everyone',
    group: 'Songs',
    desc: 'Vote to skip the current song.',
  },
  {
    key: 'skip',
    name: 'skip',
    permission: 'moderator',
    group: 'Songs',
    desc: 'Skip the current song.',
  },
  {
    key: 'volume',
    name: 'volume',
    usage: '[0-100]',
    permission: 'moderator',
    group: 'Songs',
    desc: 'Show or set the player volume.',
  },
  {
    key: 'clearqueue',
    name: 'clearqueue',
    aliases: ['clearsongs'],
    permission: 'moderator',
    group: 'Songs',
    desc: 'Empty the song queue.',
  },
  {
    key: 'cmd',
    name: 'cmd',
    usage: 'add|edit|del|show|alias|cooldown|level <name> …',
    permission: 'moderator',
    group: 'Management',
    desc: 'Manage custom commands from chat.',
  },
  {
    key: 'addcmd',
    name: 'addcmd',
    usage: '<name> <response>',
    permission: 'moderator',
    group: 'Management',
    desc: 'Create a custom command.',
  },
  {
    key: 'editcmd',
    name: 'editcmd',
    usage: '<name> <response>',
    permission: 'moderator',
    group: 'Management',
    desc: 'Change a custom command’s response.',
  },
  {
    key: 'delcmd',
    name: 'delcmd',
    usage: '<name>',
    permission: 'moderator',
    group: 'Management',
    desc: 'Delete a custom command.',
  },
  {
    key: 'setcommand',
    name: 'setcommand',
    usage: '<name> <response>',
    permission: 'moderator',
    group: 'Management',
    desc: 'Create or update a custom command.',
  },
  {
    key: 'count',
    name: 'count',
    usage: '<name> [+n|-n|=n|reset]',
    permission: 'moderator',
    group: 'Management',
    desc: 'Show or change a named counter.',
  },
  {
    key: 'permit',
    name: 'permit',
    usage: '<user> [seconds]',
    permission: 'moderator',
    group: 'Management',
    desc: 'Let someone skip the spam filters for a while.',
  },
  {
    key: 'nuke',
    name: 'nuke',
    usage: '<phrase|/regex/> [scrollback] [timeout|delete|ban] [-r=length]',
    permission: 'moderator',
    group: 'Management',
    desc: 'Punish everyone who said something recently.',
  },
  {
    key: 'so',
    name: 'so',
    aliases: ['shoutout'],
    usage: '<user>',
    permission: 'moderator',
    group: 'Management',
    desc: 'Shoutout with a chat message and Twitch’s card.',
  },
  {
    key: 'filesay',
    name: 'filesay',
    usage: '<link to a .txt>',
    permission: 'broadcaster',
    group: 'Management',
    desc: 'Send every line of a text file to chat.',
  },
  {
    key: 'filesaystop',
    name: 'filesaystop',
    permission: 'moderator',
    group: 'Management',
    desc: 'Stop a running !filesay.',
  },
  {
    key: 'settitle',
    name: 'settitle',
    usage: '<title>',
    permission: 'moderator',
    group: 'Management',
    desc: 'Change the stream title.',
    broadcaster: true,
  },
  {
    key: 'setgame',
    name: 'setgame',
    usage: '<category>',
    permission: 'moderator',
    group: 'Management',
    desc: 'Change the stream category.',
    broadcaster: true,
  },
  // Loyalty points: these only answer while points are switched on.
  {
    key: 'points',
    name: 'points',
    usage: '[user] · add|remove|set <user> <n> · addall <n>',
    permission: 'everyone',
    group: 'Points',
    desc: 'Show points; mods can add, remove or set them.',
    cooldown: 0,
  },
  {
    key: 'watchtime',
    name: 'watchtime',
    usage: '[user]',
    permission: 'everyone',
    group: 'Points',
    desc: 'How long someone has watched live.',
    cooldown: 0,
  },
  {
    key: 'top',
    name: 'top',
    aliases: ['leaderboard'],
    usage: '[points|watchtime]',
    permission: 'everyone',
    group: 'Points',
    desc: 'The top 5 and a link to the full leaderboard.',
  },
  {
    key: 'give',
    name: 'give',
    usage: '<user> <amount>',
    permission: 'everyone',
    group: 'Points',
    desc: 'Give some of your points to someone.',
    cooldown: 0,
  },
  {
    key: 'gamble',
    name: 'gamble',
    aliases: ['roulette'],
    usage: '<amount|all|50%>',
    permission: 'everyone',
    group: 'Points',
    desc: 'Double it or lose it.',
    cooldown: 0,
  },
  {
    key: 'slots',
    name: 'slots',
    usage: '<amount>',
    permission: 'everyone',
    group: 'Points',
    desc: 'Spin three reels; matches pay out.',
    cooldown: 0,
  },
  {
    key: 'duel',
    name: 'duel',
    usage: '<user> <amount>',
    permission: 'everyone',
    group: 'Points',
    desc: 'Challenge someone; the winner takes both bets.',
    cooldown: 0,
  },
  {
    key: 'duelaccept',
    name: 'accept',
    permission: 'everyone',
    group: 'Points',
    desc: 'Accept a duel.',
    cooldown: 0,
  },
  {
    key: 'dueldeny',
    name: 'deny',
    permission: 'everyone',
    group: 'Points',
    desc: 'Turn down a duel.',
    cooldown: 0,
  },
  {
    key: 'heist',
    name: 'heist',
    usage: '<amount|all|50%>',
    permission: 'everyone',
    group: 'Points',
    desc: 'Start or join a group heist.',
    cooldown: 0,
  },
  {
    key: 'raffle',
    name: 'raffle',
    usage: '<ticket price> [time] · free <prize> · end · cancel',
    permission: 'moderator',
    group: 'Points',
    desc: 'Start a raffle: viewers buy tickets with !join and the winner takes the pot.',
    cooldown: 0,
  },
  {
    key: 'join',
    name: 'join',
    usage: '[tickets|max]',
    permission: 'everyone',
    group: 'Points',
    desc: 'Enter the running raffle; buy more tickets for better odds.',
    cooldown: 0,
  },
  // Rewards: only answers while the Rewards page has a switched-on reward
  // (Points may be off when they're all free).
  {
    key: 'rewards',
    name: 'rewards',
    permission: 'everyone',
    group: 'Points',
    desc: 'Lists the rewards you can redeem with points and what they cost.',
    cooldown: 10,
  },
  // Check-in: only answers while check-ins are on (Points may be off). No shared
  // cooldown: everyone checks in at once when the stream starts, and each
  // viewer is limited to once per stream anyway.
  {
    key: 'checkin',
    name: 'ribbit',
    permission: 'everyone',
    group: 'Points',
    desc: 'Check in once per stream: a ribbit plays on stream and you get points.',
    cooldown: 0,
  },
  // Text to speech: only answers while TTS and its !tts command are on.
  {
    key: 'tts',
    name: 'tts',
    usage: '<message>',
    permission: 'everyone',
    group: 'TTS',
    desc: 'Read a message aloud on stream (costs points). Mods: !tts skip | pause | resume | clear.',
    cooldown: 0,
  },
  // Bonk: only answers while Bonk and that command are on.
  {
    key: 'bonk',
    name: 'bonk',
    permission: 'everyone',
    group: 'Bonk',
    desc: 'Throw something at the streamer’s model on stream (costs points).',
    cooldown: 0,
  },
  {
    key: 'barrage',
    name: 'barrage',
    permission: 'everyone',
    group: 'Bonk',
    desc: 'Throw a whole barrage of things at the streamer’s model (costs points).',
    cooldown: 0,
  },
] as const satisfies readonly TwitchDefaultDoc[];
export type TwitchDefaultKey = (typeof TWITCH_DEFAULTS)[number]['key'];

const defaultSetting = z.object({
  enabled: z.boolean(),
  permission: z.enum(TWITCH_PERMISSIONS),
  cooldown: z.number().int().min(0).max(3600).default(5),
});
export type TwitchDefaultSetting = z.infer<typeof defaultSetting>;

const defaultsSchema = z
  .record(z.string(), defaultSetting.partial())
  .default({})
  .transform((stored) => {
    const out = {} as Record<TwitchDefaultKey, TwitchDefaultSetting>;
    for (const doc of TWITCH_DEFAULTS) {
      const saved = stored[doc.key] ?? {};
      out[doc.key] = {
        enabled: saved.enabled ?? !('offByDefault' in doc && doc.offByDefault),
        permission: saved.permission ?? doc.permission,
        cooldown: saved.cooldown ?? ('cooldown' in doc ? doc.cooldown : 5),
      };
    }
    return out;
  });

// ── Timers ──────────────────────────────────────────────────────────────────

export const twitchTimerSchema = z.preprocess(
  (raw) => {
    // v1: one `message`, `interval`, `onlineOnly`.
    if (raw && typeof raw === 'object' && 'message' in raw && !('messages' in raw)) {
      const v1 = raw as Record<string, unknown>;
      const interval = typeof v1.interval === 'number' ? v1.interval : 15;
      return {
        ...v1,
        messages: [v1.message],
        liveInterval: interval,
        offlineInterval: v1.onlineOnly === false ? interval : 0,
      };
    }
    return raw;
  },
  z.object({
    id,
    name: z.string().trim().min(1).max(40),
    /** Posted in turn, one per run. */
    messages: z
      .array(z.string().trim().min(1, 'A timer message is empty.').max(TWITCH_MESSAGE_MAX))
      .min(1, 'Add a message.')
      .max(TWITCH_TIMER_MESSAGES_MAX),
    /** Minutes between posts while live (0 = not while live). */
    liveInterval: z.number().int().min(0).max(1440).default(15),
    /** Minutes between posts while offline (0 = not while offline). */
    offlineInterval: z.number().int().min(0).max(1440).default(0),
    /** Chat lines needed since the last post. */
    minLines: z.number().int().min(0).max(500).default(5),
    enabled: z.boolean().default(true),
  }),
);
export type TwitchTimer = z.infer<typeof twitchTimerSchema>;

export const TWITCH_TIMER_GAP_MIN_MINUTES = 1;
export const TWITCH_TIMER_GAP_MAX_MINUTES = 60;

const timerOptionsSchema = z
  .object({
    /**
     * A timer waits until this long after the bot's last timer or chat alert,
     * so its own messages never pile up in chat.
     */
    gapMinutes: z
      .number()
      .int()
      .min(TWITCH_TIMER_GAP_MIN_MINUTES)
      .max(TWITCH_TIMER_GAP_MAX_MINUTES)
      .default(5),
  })
  .default({});

// ── Keywords ────────────────────────────────────────────────────────────────

/**
 * A phrase may start with flags: `regex:`, `sensitive:` and `negative:`,
 * chained in any order (`negative:regex:^hi`). A group matches when every
 * phrase in it matches; any matching group triggers the keyword.
 */
export const TWITCH_KEYWORD_FLAGS = ['regex', 'sensitive', 'negative'] as const;

export const twitchKeywordSchema = z.object({
  id,
  name: z.string().trim().min(1).max(40),
  groups: z
    .array(z.array(z.string().trim().min(1).max(200)).min(1).max(10))
    .min(1, 'Add a phrase.')
    .max(10),
  target: z.enum(['message', 'username', 'both']).default('message'),
  response: z.string().trim().min(1, 'Write a response.').max(TWITCH_MESSAGE_MAX),
  responseType: z.enum(TWITCH_RESPONSE_TYPES).default('say'),
  /** Who triggers it (chatters at or above this level). */
  permission: z.enum(TWITCH_PERMISSIONS).default('everyone'),
  cooldown: z.number().int().min(0).max(86_400).default(30),
  userCooldown: z.number().int().min(0).max(86_400).default(60),
  whenLive: z.boolean().default(true),
  whenOffline: z.boolean().default(true),
  enabled: z.boolean().default(true),
});
export type TwitchKeyword = z.infer<typeof twitchKeywordSchema>;

// ── Spam filters ────────────────────────────────────────────────────────────

export const TWITCH_FILTER_ACTIONS = ['delete', 'timeout', 'ban'] as const;
export type TwitchFilterAction = (typeof TWITCH_FILTER_ACTIONS)[number];

const filterBase = {
  enabled: z.boolean().default(false),
  action: z.enum(TWITCH_FILTER_ACTIONS).default('timeout'),
  /** Timeout length when the action is "timeout". */
  timeoutSeconds: z.number().int().min(1).max(1_209_600).default(600),
  /** Said in chat after acting; blank says nothing. $(user) works. */
  message: z.string().trim().max(200).default(''),
};

function filter<T extends z.ZodRawShape>(message: string, extra: T) {
  // preprocess (not .default) so the generic shape still type-checks.
  return z.preprocess(
    (value) => value ?? {},
    z.object({ ...filterBase, message: filterBase.message.default(message), ...extra }),
  );
}

export const TWITCH_FILTERS = [
  {
    key: 'links',
    title: 'Links',
    desc: 'Any link, unless the site is allowed or a mod used !permit.',
  },
  { key: 'caps', title: 'Caps', desc: 'Long messages that are mostly CAPITAL LETTERS.' },
  {
    key: 'symbols',
    title: 'Symbols',
    desc: 'Messages with too many symbols (emotes don’t count).',
  },
  { key: 'length', title: 'Message length', desc: 'Messages over a set number of characters.' },
  {
    key: 'height',
    title: 'Message height',
    desc: 'Messages that would fill too many lines of chat.',
  },
  {
    key: 'wordRepeat',
    title: 'Repetition',
    desc: 'The same word or emote repeated over and over in one message.',
  },
  {
    key: 'repeat',
    title: 'Repeated messages',
    desc: 'The same message sent again and again within a minute.',
  },
  { key: 'emotes', title: 'Emote spam', desc: 'Too many emotes in one message.' },
  { key: 'zalgo', title: 'Zalgo text', desc: 'G̷l̸i̵t̶c̷h̴y text stacked with combining marks.' },
  { key: 'mentions', title: 'Mass mentions', desc: 'Too many @mentions in one message.' },
  { key: 'longWord', title: 'Long words', desc: 'A single “word” that is absurdly long.' },
  { key: 'unicode', title: 'Fancy text', desc: 'Mostly 𝓯𝓪𝓷𝓬𝔂 or non-standard characters.' },
] as const;
export type TwitchFilterKey = (typeof TWITCH_FILTERS)[number]['key'];

export const twitchFiltersSchema = z.preprocess(
  (raw) => {
    // v1 kept banned words here; they moved to blockedTerms.
    if (raw && typeof raw === 'object' && 'words' in raw) {
      const { words: _words, ...rest } = raw as Record<string, unknown>;
      return rest;
    }
    return raw;
  },
  z
    .object({
      /** Chatters at or above this level are never filtered. Mods always are. */
      exempt: z.enum(['subscriber', 'vip', 'moderator']).default('vip'),
      /**
       * Fossabot-style escalation: a first offence only deletes the message
       * (or a short timeout) with a [warning]; offences within the window get
       * the filter's real action.
       */
      escalation: z
        .object({
          enabled: z.boolean().default(true),
          windowMinutes: z.number().int().min(1).max(1440).default(60),
          /** 0 = just delete. */
          warningTimeout: z.number().int().min(0).max(600).default(30),
        })
        .default({}),
      links: filter('$(user), please ask a mod before posting links.', {
        allowed: z.array(z.string().trim().toLowerCase().max(100)).max(100).default([]),
        /** Subscribers may post links. */
        allowSubscribers: z.boolean().default(false),
      }),
      caps: filter('$(user), easy on the caps please.', {
        minLength: z.number().int().min(5).max(500).default(15),
        maxPercent: z.number().int().min(10).max(100).default(80),
      }),
      symbols: filter('$(user), please don’t spam symbols.', {
        minLength: z.number().int().min(5).max(500).default(15),
        maxPercent: z.number().int().min(10).max(100).default(50),
        maxCount: z.number().int().min(1).max(500).default(15),
      }),
      length: filter('$(user), that message is too long.', {
        maxLength: z.number().int().min(20).max(500).default(400),
      }),
      height: filter('$(user), that message is too tall.', {
        /** Estimated lines in a ~340px chat column. */
        maxLines: z.number().int().min(2).max(30).default(8),
      }),
      wordRepeat: filter('$(user), that message is too repetitive.', {
        maxRepeats: z.number().int().min(2).max(100).default(8),
      }),
      repeat: filter('$(user), please don’t repeat yourself.', {
        /** Same message this many times in 60 seconds. */
        count: z.number().int().min(2).max(10).default(3),
      }),
      emotes: filter('$(user), too many emotes.', {
        maxEmotes: z.number().int().min(1).max(200).default(15),
      }),
      zalgo: filter('$(user), please don’t use glitchy text.', {}),
      mentions: filter('$(user), too many mentions.', {
        maxMentions: z.number().int().min(1).max(50).default(5),
      }),
      longWord: filter('$(user), that word is too long.', {
        maxLength: z.number().int().min(10).max(500).default(50),
      }),
      unicode: filter('$(user), please use normal text.', {
        minLength: z.number().int().min(3).max(500).default(10),
        maxPercent: z.number().int().min(10).max(100).default(50),
      }),
    })
    .default({}),
);
export type TwitchFilters = z.infer<typeof twitchFiltersSchema>;

// ── Blocked terms ───────────────────────────────────────────────────────────

/** Characters swapped for letters before matching blocked terms. */
export const TWITCH_DEFAULT_LOOKALIKES: Record<string, string> = {
  '0': 'o',
  '1': 'i',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '7': 't',
  '8': 'b',
  '@': 'a',
  $: 's',
  '!': 'i',
  '|': 'l',
  '€': 'e',
};

export const twitchBlockedTermSchema = z.object({
  id,
  /** Plain text (matched anywhere, * = any letters) or a /regex/. */
  phrase: z.string().trim().min(1, 'A blocked term is empty.').max(200),
  regex: z.boolean().default(false),
  action: z.enum(TWITCH_FILTER_ACTIONS).default('timeout'),
  timeoutSeconds: z.number().int().min(1).max(1_209_600).default(600),
  /** Shown in the moderation reason and logs. */
  reason: z.string().trim().max(200).default(''),
  enabled: z.boolean().default(true),
});
export type TwitchBlockedTerm = z.infer<typeof twitchBlockedTermSchema>;

const blockedTermsSchema = z
  .object({
    /** Match 3→e, 0→o, @→a… so "fr0g" still matches "frog". */
    lookalikes: z.boolean().default(true),
    /** Extra swaps, one per line like `ß=b`. */
    extraLookalikes: z.string().max(1000).default(''),
    /** Chat message after acting; blank says nothing. */
    message: z.string().trim().max(200).default(''),
    terms: z.array(twitchBlockedTermSchema).max(TWITCH_BLOCKED_TERMS_MAX).default([]),
  })
  .default({});

// ── Chat alerts ─────────────────────────────────────────────────────────────

/** Bounds for how early the ad break warning is posted. */
export const TWITCH_AD_WARNING_MIN_SECONDS = 15;
export const TWITCH_AD_WARNING_MAX_SECONDS = 600;

export interface TwitchAlertDoc {
  key: string;
  title: string;
  message: string;
  vars: string;
  /** Needs the broadcaster's own Twitch connected. */
  broadcaster?: boolean;
  /** On out of the box. */
  on?: boolean;
}

export const TWITCH_ALERTS = [
  {
    key: 'follow',
    title: 'Follows',
    message: 'Thanks for the follow, $(user)! 🐸',
    vars: '$(user)',
  },
  {
    key: 'sub',
    title: 'New subs',
    message: '$(user) just subscribed! Welcome to the pond 💚',
    vars: '$(user) $(tier)',
    on: true,
  },
  {
    key: 'resub',
    title: 'Resubs',
    message: '$(user) resubscribed for $(months) months! $(message)',
    vars: '$(user) $(months) $(streak) $(tier) $(message)',
    on: true,
  },
  {
    key: 'giftsub',
    title: 'Gifted subs',
    message: '$(user) gifted a sub to $(recipient)! 🎁',
    vars: '$(user) $(recipient) $(tier) $(total)',
    on: true,
  },
  {
    key: 'giftbomb',
    title: 'Gift bombs',
    message: '$(user) is gifting $(amount) subs to the community! 🎁',
    vars: '$(user) $(amount) $(tier) $(total)',
    on: true,
  },
  {
    key: 'bits',
    title: 'Bits',
    message: 'Thank you for the $(bits) bits, $(user)!',
    vars: '$(user) $(bits) $(message)',
    on: true,
  },
  {
    key: 'raid',
    title: 'Raids',
    message: '$(user) is raiding with $(viewers) viewers! Welcome raiders 🐸',
    vars: '$(user) $(viewers)',
    on: true,
  },
  { key: 'live', title: 'Going live', message: '', vars: '$(title) $(game)' },
  { key: 'offline', title: 'Stream ended', message: '', vars: '$(uptime)' },
  {
    key: 'titleChange',
    title: 'Title changes',
    message: 'Title changed to: $(title)',
    vars: '$(title)',
  },
  {
    key: 'gameChange',
    title: 'Category changes',
    message: 'Now playing: $(game)',
    vars: '$(game)',
  },
  {
    key: 'hypeTrainBegin',
    title: 'Hype train starts',
    message: 'A hype train has started! Choo choo 🚂',
    vars: '$(level)',
    broadcaster: true,
  },
  {
    key: 'hypeTrainEnd',
    title: 'Hype train ends',
    message: 'The hype train reached level $(level)! Thank you all!',
    vars: '$(level)',
    broadcaster: true,
  },
  {
    key: 'pollBegin',
    title: 'Polls start',
    message: 'Poll: $(title) — vote now!',
    vars: '$(title) $(choices)',
    broadcaster: true,
  },
  {
    key: 'pollEnd',
    title: 'Polls end',
    message: 'Poll “$(title)” ended. Winner: $(winner)',
    vars: '$(title) $(winner)',
    broadcaster: true,
  },
  {
    key: 'predictionBegin',
    title: 'Predictions start',
    message: 'Prediction: $(title) — place your points!',
    vars: '$(title) $(outcomes)',
    broadcaster: true,
  },
  {
    key: 'predictionLock',
    title: 'Predictions lock',
    message: 'Predictions are locked!',
    vars: '$(title)',
    broadcaster: true,
  },
  {
    key: 'predictionEnd',
    title: 'Predictions end',
    message: 'Prediction “$(title)” ended. Winner: $(winner)',
    vars: '$(title) $(winner)',
    broadcaster: true,
  },
  {
    key: 'charity',
    title: 'Charity donations',
    message: '$(user) donated $(amount) to $(charity)! 💚',
    vars: '$(user) $(amount) $(charity)',
    broadcaster: true,
  },
  {
    key: 'adWarning',
    title: 'Ad break warning',
    message: 'Heads up: ads start in $(timeleft)! Grab a snack 🍿',
    vars: '$(timeleft) $(seconds) $(duration)',
    broadcaster: true,
  },
  {
    key: 'adBreak',
    title: 'Ad breaks',
    message: 'Ads are running for $(duration) seconds. Grab a drink! 🍵',
    vars: '$(duration)',
    broadcaster: true,
  },
  {
    key: 'adBreakEnd',
    title: 'Ad break over',
    message: 'Ads are over, welcome back! 🐸',
    vars: '$(duration)',
    broadcaster: true,
  },
  {
    key: 'reward',
    title: 'Channel point rewards',
    message: '',
    vars: '$(user) $(reward) $(input)',
    broadcaster: true,
  },
] as const satisfies readonly TwitchAlertDoc[];
export type TwitchAlertKey = (typeof TWITCH_ALERTS)[number]['key'];

const alertsSchema = z
  .record(
    z.string(),
    z.object({ enabled: z.boolean(), message: z.string().max(TWITCH_MESSAGE_MAX) }).partial(),
  )
  .default({})
  .transform((stored) => {
    const out = {} as Record<TwitchAlertKey, { enabled: boolean; message: string }>;
    for (const doc of TWITCH_ALERTS) {
      const saved = stored[doc.key] ?? {};
      out[doc.key] = {
        enabled: saved.enabled ?? ('on' in doc && doc.on === true),
        message: saved.message ?? doc.message,
      };
    }
    return out;
  });

const alertOptionsSchema = z
  .object({
    /** Bits below this don't get a thank-you. */
    minBits: z.number().int().min(1).max(1_000_000).default(1),
    /** Raids smaller than this don't get an alert. */
    minRaidViewers: z.number().int().min(0).max(1_000_000).default(0),
    /** Run !so for raiders automatically. */
    autoShoutoutRaids: z.boolean().default(true),
    /** How long before Twitch's next scheduled ad break the warning is posted. */
    adWarningSeconds: z
      .number()
      .int()
      .min(TWITCH_AD_WARNING_MIN_SECONDS)
      .max(TWITCH_AD_WARNING_MAX_SECONDS)
      .default(60),
  })
  .default({});

// ── Quotes, songs, fun, integrations ────────────────────────────────────────

const quotesSchema = z
  .object({
    /** Who may add quotes (editing and deleting is always mods). */
    addPermission: z.enum(TWITCH_PERMISSIONS).default('moderator'),
  })
  .default({});

const songsSchema = z
  .object({
    enabled: z.boolean().default(false),
    /** Who may request. */
    permission: z.enum(TWITCH_PERMISSIONS).default('everyone'),
    maxDurationSeconds: z
      .number()
      .int()
      .min(30)
      .max(3 * 3600)
      .default(600),
    maxPerUser: z.number().int().min(1).max(50).default(3),
    maxQueue: z.number().int().min(1).max(500).default(50),
    /** Share of chatters (by recent activity) needed for !voteskip. */
    voteSkipVotes: z.number().int().min(1).max(100).default(3),
    volume: z.number().int().min(0).max(100).default(50),
    allowSearch: z.boolean().default(true),
    /** Only while live. */
    liveOnly: z.boolean().default(true),
  })
  .default({});

const funSchema = z
  .object({
    votekickVotes: z.number().int().min(2).max(100).default(5),
    votekickSeconds: z.number().int().min(1).max(600).default(60),
  })
  .default({});

const integrationsSchema = z
  .object({
    youtubeChannelId: z
      .string()
      .trim()
      .regex(/^(UC[\w-]{20,24})?$/, 'YouTube channel ids start with UC.')
      .default(''),
    tiktokUser: z
      .string()
      .trim()
      .toLowerCase()
      .transform((v) => v.replace(/^@/, ''))
      .pipe(z.string().regex(/^([a-z0-9_.]{2,24})?$/, 'That isn’t a TikTok username.'))
      .default(''),
    /** user@instance.social */
    mastodon: z
      .string()
      .trim()
      .transform((v) => v.replace(/^@/, ''))
      .pipe(z.string().regex(/^([\w.]+@[\w.-]+\.\w+)?$/, 'Use name@instance.social.'))
      .default(''),
    lastfmUser: z.string().trim().max(50).default(''),
    /** Riot ID like Name#TAG, for League and TFT. */
    riotId: z
      .string()
      .trim()
      .regex(/^(.{3,16}#[A-Za-z0-9]{2,5})?$/, 'Use a Riot ID like Name#TAG.')
      .default(''),
    /** Riot platform for League/TFT ranks, e.g. na1, euw1. */
    riotRegion: z
      .enum([
        'na1',
        'euw1',
        'eun1',
        'kr',
        'jp1',
        'br1',
        'la1',
        'la2',
        'oc1',
        'tr1',
        'ru',
        'ph2',
        'sg2',
        'th2',
        'tw2',
        'vn2',
        'me1',
      ])
      .default('na1'),
    /** Valorant region for the HenrikDev API. */
    valorantRegion: z.enum(['na', 'eu', 'ap', 'kr', 'latam', 'br']).default('na'),
  })
  .default({});

const analyticsSchema = z
  .object({
    /** Discord channel that gets a recap when a stream ends; null = off. */
    recapChannelId: z
      .string()
      .regex(/^\d{17,20}$/, 'Pick a channel.')
      .nullable()
      .default(null),
  })
  .default({});

// ── Loyalty points ──────────────────────────────────────────────────────────

/** Most points one viewer can hold (fits a Postgres int). */
export const TWITCH_POINTS_MAX = 2_000_000_000;

export const TWITCH_RAFFLE_MODES = ['tickets', 'free'] as const;
export type TwitchRaffleMode = (typeof TWITCH_RAFFLE_MODES)[number];
export const TWITCH_RAFFLE_MAX_TICKETS = 1000;

/** Bots that shouldn't collect points; editable on the dashboard. */
export const TWITCH_POINTS_DEFAULT_IGNORED = [
  'streamelements',
  'nightbot',
  'moobot',
  'fossabot',
  'streamlabs',
  'wizebot',
  'sery_bot',
  'soundalerts',
  'kofistreambot',
  'commanderroot',
];

const pointAmount = (fallback: number) =>
  z.number().int().min(0).max(TWITCH_POINTS_MAX).default(fallback);
const gameBase = {
  enabled: z.boolean().default(true),
  /** Smallest and largest bet; max 0 = no limit. */
  min: pointAmount(10),
  max: pointAmount(0),
  /** Seconds before the same person can play again. */
  cooldown: z.number().int().min(0).max(3600).default(30),
};

const pointsSchema = z
  .object({
    enabled: z.boolean().default(false),
    /** What chat calls them: "points", "frogcoins"… */
    name: z.string().trim().min(1).max(20).default('points'),
    /** Points everyone in chat earns each interval while live. */
    perInterval: pointAmount(10),
    intervalMinutes: z.number().int().min(1).max(60).default(5),
    /** Extra per interval for people who chatted during it. */
    activeBonus: pointAmount(5),
    /** Points per interval while offline; 0 = none. */
    offlinePerInterval: pointAmount(0),
    /** Subscribers' interval points are multiplied by this. */
    subMultiplier: z.number().min(1).max(10).default(1),
    /** One-off bonuses. */
    followBonus: pointAmount(0),
    subBonus: pointAmount(0),
    /** Per gifted sub, to the gifter. */
    giftBonus: pointAmount(0),
    /** Per 100 bits cheered. */
    bitsBonus: pointAmount(0),
    /** To the streamer who raids in. */
    raidBonus: pointAmount(0),
    /** Logins that never earn (other bots). */
    ignored: z
      .array(
        z
          .string()
          .trim()
          .toLowerCase()
          .regex(/^[a-z0-9_]{1,25}$/, 'That isn’t a Twitch username.'),
      )
      .max(100)
      .default(TWITCH_POINTS_DEFAULT_IGNORED),
    /** Show the leaderboard on a public page. */
    publicLeaderboard: z.boolean().default(true),
    gamble: z
      .object({ ...gameBase, winChance: z.number().int().min(1).max(99).default(50) })
      .default({}),
    slots: z
      .object({
        ...gameBase,
        symbols: z
          .array(z.string().trim().min(1).max(40))
          .min(2)
          .max(12)
          .default(['🍒', '🍋', '🍇', '🔔', '💎', '7️⃣']),
        /** Bet multiplier for three of a kind / two of a kind. */
        threeMultiplier: z.number().min(0).max(1000).default(10),
        twoMultiplier: z.number().min(0).max(100).default(1.5),
      })
      .default({}),
    duel: z
      .object({
        ...gameBase,
        /** Seconds the other person has to !accept. */
        timeout: z.number().int().min(10).max(600).default(120),
      })
      .default({}),
    heist: z
      .object({
        ...gameBase,
        /** Seconds between heists (channel-wide). */
        cooldown: z.number().int().min(0).max(7200).default(300),
        /** Seconds chat has to join once someone starts one. */
        joinSeconds: z.number().int().min(10).max(600).default(90),
        /** Chance each crew member gets away. */
        successChance: z.number().int().min(1).max(99).default(45),
        /** Bet multiplier paid to those who get away. */
        payout: z.number().min(1).max(100).default(2),
      })
      .default({}),
    raffle: z
      .object({
        /** Seconds a raffle stays open when no time is given. */
        seconds: z.number().int().min(10).max(1800).default(60),
        /**
         * What `!raffle <amount>` starts: a ticket pot (viewers buy tickets,
         * the winner takes every point paid in) or a free raffle for a
         * prize the bot makes up. `!raffle free …` / `!raffle tickets …`
         * pick one either way.
         */
        mode: z.enum(TWITCH_RAFFLE_MODES).default('tickets'),
        /** Most tickets one viewer may hold in a ticket pot. */
        maxTickets: z.number().int().min(1).max(TWITCH_RAFFLE_MAX_TICKETS).default(10),
      })
      .default({}),
  })
  .default({});

/** Average payout per point bet on slots (below 1 = the house wins). */
export function twitchSlotsReturn(slots: {
  symbols: readonly string[];
  threeMultiplier: number;
  twoMultiplier: number;
}): number {
  const n = slots.symbols.length;
  if (n < 2) return Infinity;
  const three = 1 / (n * n);
  const two = (3 * (n - 1)) / (n * n);
  return three * slots.threeMultiplier + two * slots.twoMultiplier;
}

// ── Text to speech ──────────────────────────────────────────────────────────

/** Where a voice is synthesized: the self-hosted Piper container or Amazon Polly. */
export type TwitchTtsProvider = 'piper' | 'polly';

/** Who a voice sounds like, so a message in another language gets a similar voice. */
export type TwitchTtsGender = 'male' | 'female' | 'child';

/**
 * Every voice TTS can use. Piper voices are baked into the tts container (all
 * cleared for commercial use) and come first, so the first entry is always a
 * Piper voice. Polly voices are Amazon Polly *standard* voices (the classic
 * stream TTS sound) and need the instance's own AWS key. Saved configs store
 * the ids, so never rename one.
 */
const TTS_VOICE_LIST = [
  { id: 'en_US-joe-medium', label: 'Joe (US, male)', gender: 'male', provider: 'piper' },
  {
    id: 'en_US-kristin-medium',
    label: 'Kristin (US, female)',
    gender: 'female',
    provider: 'piper',
  },
  { id: 'en_US-norman-medium', label: 'Norman (US, male)', gender: 'male', provider: 'piper' },
  { id: 'en_GB-cori-medium', label: 'Cori (UK, female)', gender: 'female', provider: 'piper' },
  {
    id: 'polly-brian',
    label: 'Brian (UK, male) — the classic stream voice',
    gender: 'male',
    provider: 'polly',
    pollyId: 'Brian',
  },
  {
    id: 'polly-amy',
    label: 'Amy (UK, female)',
    gender: 'female',
    provider: 'polly',
    pollyId: 'Amy',
  },
  {
    id: 'polly-emma',
    label: 'Emma (UK, female)',
    gender: 'female',
    provider: 'polly',
    pollyId: 'Emma',
  },
  {
    id: 'polly-geraint',
    label: 'Geraint (Welsh, male)',
    gender: 'male',
    provider: 'polly',
    pollyId: 'Geraint',
  },
  {
    id: 'polly-joey',
    label: 'Joey (US, male)',
    gender: 'male',
    provider: 'polly',
    pollyId: 'Joey',
  },
  {
    id: 'polly-matthew',
    label: 'Matthew (US, male)',
    gender: 'male',
    provider: 'polly',
    pollyId: 'Matthew',
  },
  {
    id: 'polly-joanna',
    label: 'Joanna (US, female)',
    gender: 'female',
    provider: 'polly',
    pollyId: 'Joanna',
  },
  {
    id: 'polly-kimberly',
    label: 'Kimberly (US, female)',
    gender: 'female',
    provider: 'polly',
    pollyId: 'Kimberly',
  },
  {
    id: 'polly-salli',
    label: 'Salli (US, female)',
    gender: 'female',
    provider: 'polly',
    pollyId: 'Salli',
  },
  { id: 'polly-ivy', label: 'Ivy (US, child)', gender: 'child', provider: 'polly', pollyId: 'Ivy' },
  {
    id: 'polly-russell',
    label: 'Russell (Australian, male)',
    gender: 'male',
    provider: 'polly',
    pollyId: 'Russell',
  },
  {
    id: 'polly-nicole',
    label: 'Nicole (Australian, female)',
    gender: 'female',
    provider: 'polly',
    pollyId: 'Nicole',
  },
  {
    id: 'polly-raveena',
    label: 'Raveena (Indian, female)',
    gender: 'female',
    provider: 'polly',
    pollyId: 'Raveena',
  },
] as const satisfies readonly {
  id: string;
  label: string;
  provider: TwitchTtsProvider;
  pollyId?: string;
  gender: TwitchTtsGender;
}[];
export type TwitchTtsVoice = (typeof TTS_VOICE_LIST)[number]['id'];

export interface TwitchTtsVoiceInfo {
  id: TwitchTtsVoice;
  label: string;
  provider: TwitchTtsProvider;
  /** Amazon Polly's VoiceId (Polly voices only). */
  pollyId?: string;
  gender: TwitchTtsGender;
}

export const TWITCH_TTS_VOICES: readonly TwitchTtsVoiceInfo[] = TTS_VOICE_LIST;

/** The Piper voice used by default and whenever a Polly voice can't be used. */
export const TTS_FALLBACK_VOICE = 'en_US-joe-medium' satisfies TwitchTtsVoice;

/** A voice by id, or undefined for an id that isn't (or is no longer) offered. */
export function ttsVoiceInfo(id: string): TwitchTtsVoiceInfo | undefined {
  return TWITCH_TTS_VOICES.find((voice) => voice.id === id);
}

/** The Piper voice to use for `id`: itself when it's a Piper voice, else the fallback. */
export function ttsPiperVoice(id: string): TwitchTtsVoice {
  const voice = ttsVoiceInfo(id);
  return voice?.provider === 'piper' ? voice.id : TTS_FALLBACK_VOICE;
}

/**
 * Languages the English voices can't read, by writing system: a message
 * mostly in one of these is read by an Amazon Polly standard voice for it
 * (the settings' voice still says "<name> says:"). Needs the AWS key.
 */
export const TWITCH_TTS_LANGUAGES = {
  zh: { label: 'Chinese', female: 'Zhiyu', male: 'Zhiyu' },
  ja: { label: 'Japanese', female: 'Mizuki', male: 'Takumi' },
  ko: { label: 'Korean', female: 'Seoyeon', male: 'Seoyeon' },
  ru: { label: 'Russian', female: 'Tatyana', male: 'Maxim' },
  ar: { label: 'Arabic', female: 'Zeina', male: 'Zeina' },
  hi: { label: 'Hindi', female: 'Aditi', male: 'Aditi' },
} as const satisfies Record<string, { label: string; female: string; male: string }>;
export type TwitchTtsLanguage = keyof typeof TWITCH_TTS_LANGUAGES;

/** The Polly VoiceId that reads `language`, matched to the settings' voice (male or not). */
export function ttsLanguageVoice(language: TwitchTtsLanguage, voice: string): string {
  const entry = TWITCH_TTS_LANGUAGES[language];
  return ttsVoiceInfo(voice)?.gender === 'male' ? entry.male : entry.female;
}

/** "Chinese, Japanese, Korean, Russian, Arabic and Hindi". */
export const TWITCH_TTS_LANGUAGE_NAMES = (() => {
  const names = Object.values(TWITCH_TTS_LANGUAGES).map((language) => language.label);
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
})();

const TTS_VOICE_IDS = TWITCH_TTS_VOICES.map((voice) => voice.id) as [
  TwitchTtsVoice,
  ...TwitchTtsVoice[],
];

/** Longest message TTS will read, whatever the settings say. */
export const TWITCH_TTS_MAX_CHARS = 500;
/** Longest text a stream pet's chat command may carry (Twitch takes 500 characters in all). */
export const TWITCH_TTS_PET_MAX_CHARS = 400;
/** Longest a message may wait before it expires, whatever the settings say. */
export const TWITCH_TTS_MAX_AGE_MINUTES = 120;

const ttsSchema = z
  .object({
    enabled: z.boolean().default(false),
    voice: z.enum(TTS_VOICE_IDS).default(TTS_FALLBACK_VOICE),
    /** Speaking speed (1 = normal). */
    speed: z.number().min(0.7).max(1.5).default(1),
    /** Overlay volume. */
    volume: z.number().int().min(0).max(100).default(80),
    /** Longer messages are cut at a word boundary. */
    maxChars: z.number().int().min(20).max(TWITCH_TTS_MAX_CHARS).default(200),
    /** Say "<name> says:" first. */
    announceName: z.boolean().default(true),
    /**
     * Read messages in Chinese, Japanese, Korean, Russian, Arabic or Hindi
     * with an Amazon Polly voice for that language (TWITCH_TTS_LANGUAGES).
     */
    otherLanguages: z.boolean().default(true),
    /** Only while live (the dashboard test always works). */
    liveOnly: z.boolean().default(true),
    /** New messages wait for a mod to approve them. */
    requireApproval: z.boolean().default(false),
    /** Most messages waiting or playing at once. */
    maxQueue: z.number().int().min(1).max(50).default(10),
    /** Messages not played within this many minutes expire (and are refunded). */
    maxAgeMinutes: z.number().int().min(1).max(TWITCH_TTS_MAX_AGE_MINUTES).default(10),
    /** Longest clip in seconds; longer ones are refused and refunded. */
    maxSeconds: z.number().int().min(5).max(120).default(30),
    /** Seconds before the same viewer can send another (any trigger). */
    userCooldown: z.number().int().min(0).max(3600).default(60),
    /** Words that are never read out (matched loosely, inside other words too). */
    blockedWords: z.array(z.string().trim().min(1).max(50)).max(200).default([]),
    /** Twitch logins that can't use TTS. */
    blockedUsers: z
      .array(
        z
          .string()
          .trim()
          .toLowerCase()
          .transform((v) => v.replace(/^@/, ''))
          .pipe(z.string().regex(/^[a-z0-9_]{1,25}$/, 'That isn’t a Twitch username.')),
      )
      .max(500)
      .default([]),
    /** !tts <message>, paid with loyalty points. */
    command: z
      .object({
        enabled: z.boolean().default(true),
        cost: pointAmount(500),
      })
      .default({}),
    /** A channel point reward with the message as its input. */
    reward: z
      .object({
        enabled: z.boolean().default(false),
        /** The reward the bot created on Twitch; null = match by title. */
        rewardId: z.string().trim().min(1).max(100).nullable().default(null),
        title: z.string().trim().min(1).max(45).default('Text to speech'),
        cost: z.number().int().min(1).max(1_000_000).default(1000),
        /** Seconds between redemptions (channel-wide). */
        cooldown: z.number().int().min(0).max(3600).default(60),
      })
      .default({}),
    /** Cheers of at least `min` bits read their message. */
    bits: z
      .object({
        enabled: z.boolean().default(false),
        min: z.number().int().min(1).max(1_000_000).default(100),
      })
      .default({}),
    /** Resub messages are read out. */
    resub: z.object({ enabled: z.boolean().default(false) }).default({}),
    /**
     * A stream pet (a chat widget such as StreamElements') that shows a bubble
     * for "!say <message>": when the overlay starts reading a message, the bot
     * sends that command to chat. The words are cut to `maxChars` there; the
     * whole message is still read aloud.
     */
    pet: z
      .object({
        enabled: z.boolean().default(false),
        /** The pet's own chat command. It never starts anything here. */
        command: twitchCommandName.default('say'),
        maxChars: z.number().int().min(10).max(TWITCH_TTS_PET_MAX_CHARS).default(80),
      })
      .default({}),
    /**
     * Text to speech from the viewer site (/c/<channel>/tts): a signed-in
     * viewer types a message, picks a voice and pays what !tts costs them
     * (ttsPrice: the Rewards page's role pricing). It goes through the same
     * queue, checks and refunds as !tts. Off = the page answers 404.
     */
    web: z
      .object({
        enabled: z.boolean().default(false),
        /**
         * Voices viewers may pick besides the main voice above (which they can
         * always pick). [] = only the main voice.
         */
        voices: z
          .array(z.enum(TTS_VOICE_IDS))
          .max(TTS_VOICE_IDS.length)
          .transform((voices) => [...new Set(voices)])
          .default([]),
      })
      .default({}),
  })
  .default({});

/**
 * The voices a viewer may pick on the website, the main voice first, then the
 * streamer's other picks in the list's order (no repeats).
 */
export function ttsWebVoices(tts: {
  voice: TwitchTtsVoice;
  web: { voices: readonly TwitchTtsVoice[] };
}): TwitchTtsVoice[] {
  const picked = new Set<string>(tts.web.voices);
  return [
    tts.voice,
    ...TWITCH_TTS_VOICES.filter((voice) => voice.id !== tts.voice && picked.has(voice.id)).map(
      (voice) => voice.id,
    ),
  ];
}

// ── Bonk ────────────────────────────────────────────────────────────────────

const bonkKind = z.enum(['single', 'barrage']);
const bonkSoundRef = z.custom<TwitchBonkSoundRef>(isBonkSoundRef, 'Pick a sound.');

export const twitchBonkItemSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,40}$/),
  name: z.string().trim().min(1).max(40),
  /** "builtin:<id>", or an image uploaded to this dashboard (/media/<id>.<ext>). */
  image: z
    .string()
    .trim()
    .max(500)
    .refine((value) => bonkImagePath(value) !== null, 'Upload the item’s image on this page.'),
  enabled: z.boolean().default(true),
  /** How often it's picked compared with the others (1–10). */
  weight: z.number().int().min(1).max(10).default(1),
  /** Size on top of the overlay's item size. */
  scale: z.number().min(0.25).max(4).default(1),
  /** A built-in sound, "default", "random" (an uploaded one) or "custom:<sound id>". */
  sound: bonkSoundRef.default('bonk'),
});
export type TwitchBonkItem = z.infer<typeof twitchBonkItemSchema>;

/** A hit sound uploaded on the Bonk page. */
export const twitchBonkSoundSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,40}$/),
  name: z.string().trim().min(1).max(40),
  /** The uploaded file (/media/<id>.mp3|ogg|wav on this dashboard). */
  url: z
    .string()
    .trim()
    .max(500)
    .refine((value) => bonkSoundPath(value) !== null, 'Upload the sound on this page.'),
  /** This sound's own loudness, on top of the overlay volume (0–100). */
  volume: z.number().int().min(0).max(100).default(100),
});
export type TwitchBonkSoundFile = z.infer<typeof twitchBonkSoundSchema>;

export const TWITCH_BONK_DEFAULT_ITEMS: TwitchBonkItem[] = TWITCH_BONK_BUILTIN_ITEMS.map(
  (item) => ({
    id: item.id,
    name: item.name,
    image: bonkBuiltinImage(item.id),
    enabled: true,
    weight: 1,
    scale: 1,
    sound: item.sound,
  }),
);

/** A trigger that throws one item or a barrage of `count`. */
const bonkTrigger = (enabled: boolean, kind: 'single' | 'barrage' = 'single', count = 10) =>
  z
    .object({
      enabled: z.boolean().default(enabled),
      kind: bonkKind.default(kind),
      /** Items in a barrage. */
      count: z.number().int().min(1).max(TWITCH_BONK_MAX_COUNT).default(count),
    })
    .default({});

export const twitchBonkRewardSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,40}$/),
  enabled: z.boolean().default(true),
  /** The channel point reward's title on Twitch (matched ignoring case). */
  title: z.string().trim().min(1).max(45),
  kind: bonkKind.default('single'),
  count: z.number().int().min(1).max(TWITCH_BONK_MAX_COUNT).default(10),
});
export type TwitchBonkReward = z.infer<typeof twitchBonkRewardSchema>;

const bonkSchema = z
  .object({
    enabled: z.boolean().default(false),
    /** Only while live (the dashboard's test buttons always work). */
    liveOnly: z.boolean().default(true),
    /** VTube Studio's API port on the streamer's PC (VTube Studio → Settings → Start API). */
    vtsPort: z.number().int().min(1024).max(65535).default(8001),
    /** Sound volume. */
    volume: z.number().int().min(0).max(100).default(60),
    /** Item size in pixels on a 1080p overlay (before each item's own scale). */
    itemSize: z.number().int().min(20).max(400).default(110),
    /** How long a throw takes to reach the model. */
    throwMs: z.number().int().min(200).max(3000).default(650),
    /** How high the throw arcs (0 = straight line). */
    arc: z.number().int().min(0).max(100).default(35),
    /** Which side of the screen throws come from. */
    side: z.enum(['both', 'left', 'right']).default('both'),
    /** Gap between items in a barrage. */
    barrageGapMs: z.number().int().min(30).max(2000).default(120),
    /** Most items flying at once; more wait their turn. */
    maxOnScreen: z.number().int().min(1).max(100).default(30),
    /** How hard the model flinches (0 = not at all). */
    flinch: z.number().int().min(0).max(100).default(60),
    /** How long the model takes to settle back after a hit. */
    recoverMs: z.number().int().min(100).max(5000).default(1200),
    /** The model shuts its eyes when hit. */
    closeEyes: z.boolean().default(true),
    /** Hit sounds uploaded on the Bonk page. */
    sounds: z.array(twitchBonkSoundSchema).max(TWITCH_BONK_MAX_SOUNDS).default([]),
    /**
     * The sound for items set to "default", and for emotes and bit gems: a
     * built-in sound, "random" (an uploaded one) or "custom:<sound id>".
     */
    defaultSound: bonkSoundRef.refine((ref) => ref !== 'default', 'Pick a sound.').default('bonk'),
    /** Play each hit slightly higher or lower so a barrage doesn't sound robotic. */
    varyPitch: z.boolean().default(true),
    /**
     * Where to aim before the overlay is calibrated for the loaded model, in %
     * of the screen from the top left.
     */
    aim: z
      .object({
        x: z.number().min(0).max(100).default(50),
        y: z.number().min(0).max(100).default(35),
      })
      .default({}),
    items: z
      .array(twitchBonkItemSchema)
      .max(TWITCH_BONK_MAX_ITEMS)
      .default(TWITCH_BONK_DEFAULT_ITEMS),
    /** Mix the channel's own emotes in with the items. */
    emotes: z
      .object({
        enabled: z.boolean().default(false),
        /** Picked this often compared with one item of weight 1. */
        weight: z.number().int().min(1).max(10).default(3),
      })
      .default({}),
    /** !bonk: throw one item, paid with loyalty points. */
    command: z
      .object({
        enabled: z.boolean().default(true),
        cost: pointAmount(100),
        /** Seconds before the same viewer can bonk again. */
        userCooldown: z.number().int().min(0).max(3600).default(30),
      })
      .default({}),
    /** !barrage: throw `count` items one after another, paid with loyalty points. */
    barrageCommand: z
      .object({
        enabled: z.boolean().default(true),
        cost: pointAmount(1000),
        count: z.number().int().min(2).max(TWITCH_BONK_MAX_COUNT).default(15),
        userCooldown: z.number().int().min(0).max(3600).default(120),
      })
      .default({}),
    /** Seconds between any two chat command bonks, channel-wide. */
    globalCooldown: z.number().int().min(0).max(600).default(3),
    /** Reply in chat after a !bonk or !barrage throws, with what it cost and the points left. */
    confirm: z.boolean().default(true),
    rewards: z.array(twitchBonkRewardSchema).max(TWITCH_BONK_MAX_REWARDS).default([]),
    /** Cheers throw bit gems: one per `perItem` bits (bigger cheers throw bigger gems). */
    bits: z
      .object({
        enabled: z.boolean().default(true),
        min: z.number().int().min(1).max(1_000_000).default(1),
        perItem: z.number().int().min(1).max(100_000).default(100),
        max: z.number().int().min(1).max(TWITCH_BONK_MAX_COUNT).default(30),
      })
      .default({}),
    /** New subs and resubs. */
    subs: bonkTrigger(true, 'single'),
    /** Gift subs: one item per gifted sub. */
    giftSubs: z
      .object({
        enabled: z.boolean().default(true),
        max: z.number().int().min(1).max(TWITCH_BONK_MAX_COUNT).default(50),
      })
      .default({}),
    follows: bonkTrigger(false, 'single'),
    /** Raids throw one of the raider's emotes per viewer (or items, if they have none). */
    raids: z
      .object({
        enabled: z.boolean().default(true),
        minViewers: z.number().int().min(1).max(100_000).default(1),
        max: z.number().int().min(1).max(TWITCH_BONK_MAX_COUNT).default(40),
      })
      .default({}),
  })
  .default({});
export type TwitchBonkConfig = z.infer<typeof bonkSchema>;

// ── Check-in ────────────────────────────────────────────────────────────────

/** Most streams in a row that keep adding the streak bonus. */
export const TWITCH_CHECKIN_MAX_STREAK_CAP = 100;
/** The check-in command until the channel picks another name. */
export const TWITCH_CHECKIN_COMMAND_DEFAULT = 'ribbit';

const checkInSchema = z
  .object({
    /** Viewers check in once per stream; a sound plays and they get points. */
    enabled: z.boolean().default(false),
    /** The chat command that checks a viewer in (!ribbit unless it's changed). */
    command: twitchCommandName.default(TWITCH_CHECKIN_COMMAND_DEFAULT),
    aliases: z.array(twitchCommandName).max(5, 'Five other names at most.').default([]),
    /** Points per check-in (0 = none; needs Points on). */
    reward: pointAmount(50),
    /** Extra points per stream in a row after the first (0 = none). */
    streakBonus: pointAmount(10),
    /** Most streak steps that earn the bonus: bonus = streakBonus × min(streak − 1, streakCap). */
    streakCap: z.number().int().min(1).max(TWITCH_CHECKIN_MAX_STREAK_CAP).default(10),
    /**
     * Played through the Bonk overlay, even while Bonk is off: a built-in
     * sound, "random" (an uploaded one) or "custom:<sound id>" from bonk.sounds.
     * "default" is accepted and means Bonk's default hit sound.
     */
    sound: bonkSoundRef.default('ribbit'),
    /** 0–100, instead of the Bonk volume. */
    volume: z.number().int().min(0).max(100).default(80),
    /** Reply in chat with the streak and the new balance. */
    reply: z.boolean().default(true),
  })
  .default({});
export type TwitchCheckInConfig = z.infer<typeof checkInSchema>;

/** Points a check-in gives on a streak of `streak` streams in a row (1 = no streak yet). */
export function twitchCheckInReward(
  config: Pick<TwitchCheckInConfig, 'reward' | 'streakBonus' | 'streakCap'>,
  streak: number,
): number {
  const steps = Math.min(Math.max(Math.floor(streak) - 1, 0), config.streakCap);
  return Math.min(config.reward + config.streakBonus * steps, TWITCH_POINTS_MAX);
}

/** How long Twitch analytics are kept. */
export const TWITCH_ANALYTICS_RETENTION_DAYS = 365;

// ── Model actions ───────────────────────────────────────────────────────────

/** Most model actions a channel can set up. */
export const TWITCH_MODEL_ACTIONS_MAX = 30;

/**
 * A command name, or '' for "no command yet" (a saved action can keep an
 * empty name while its command is switched off).
 */
const optionalCommandName = z
  .string()
  .trim()
  .toLowerCase()
  .transform((name) => name.replace(/^!+/, ''))
  .pipe(
    z
      .string()
      .regex(/^([a-z0-9_]{1,30})?$/, 'Command names use letters, numbers and _ (up to 30).'),
  );

/**
 * One model action: presses a VTube Studio hotkey through the Bonk overlay
 * when a chat command, a channel point reward, a cheer, a sub, a gift, a
 * follow or a raid comes in. The keybind in VTube Studio doesn't matter: the
 * overlay presses the hotkey itself through the VTube Studio API.
 */
export const twitchModelActionSchema = z.object({
  id,
  enabled: z.boolean().default(true),
  /** Shown on the dashboard and the public commands page. */
  label: z.string().trim().min(1, 'Give the action a name.').max(40),
  /**
   * The hotkey in VTube Studio: its id when picked from the live model, and
   * always its name, so it still works after the model is imported again
   * (which gives every hotkey a new id).
   */
  hotkey: z.object({
    id: z
      .string()
      .trim()
      .regex(/^([0-9a-fA-F]{32})?$/, 'That isn’t a VTube Studio hotkey id.')
      .default(''),
    name: z.string().trim().min(1, 'Pick a hotkey from the model, or type its name.').max(64),
  }),
  kind: z.enum(TWITCH_MODEL_ACTION_KINDS).default('other'),
  /** Seconds an animation (or other hotkey) takes; the next action waits for it. */
  length: z.number().min(0.5).max(60).default(5),
  /** How an expression switches (only used when kind is "expression"). */
  expression: z
    .object({
      mode: z.enum(TWITCH_MODEL_EXPRESSION_MODES).default('timed'),
      /** For "timed": seconds before it switches back off. */
      seconds: z.number().int().min(1).max(600).default(30),
    })
    .default({}),
  /** A chat command that plays it (!name). */
  command: z
    .object({
      enabled: z.boolean().default(false),
      name: optionalCommandName.default(''),
      permission: z.enum(TWITCH_PERMISSIONS).default('everyone'),
      /** Loyalty points it costs (0 = free; needs Points on). */
      cost: pointAmount(0),
      /** Seconds before the same viewer can use it again (mods skip it). */
      userCooldown: z.number().int().min(0).max(3600).default(30),
    })
    .default({}),
  /** A channel point reward that plays it (its title on Twitch, matched ignoring case). */
  reward: z
    .object({
      enabled: z.boolean().default(false),
      title: z.string().trim().max(45).default(''),
    })
    .default({}),
  /** Cheers of at least `min` bits. */
  bits: z
    .object({
      enabled: z.boolean().default(false),
      min: z.number().int().min(1).max(1_000_000).default(100),
    })
    .default({}),
  /** New subs and resubs. */
  subs: z.boolean().default(false),
  /** Gift subs (a gift bomb plays it once). */
  giftSubs: z.boolean().default(false),
  /** New followers (once per viewer per 30 days). */
  follows: z.boolean().default(false),
  raids: z.boolean().default(false),
});
export type TwitchModelAction = z.infer<typeof twitchModelActionSchema>;
export type TwitchModelActionInput = z.input<typeof twitchModelActionSchema>;

const modelActionsSchema = z
  .object({
    /** Off until the streamer sets it up on the Model page. */
    enabled: z.boolean().default(false),
    /** Only while live (the dashboard's Play buttons always work). */
    liveOnly: z.boolean().default(true),
    /** Seconds between any two chat command actions, channel-wide. */
    globalCooldown: z.number().int().min(0).max(600).default(3),
    actions: z.array(twitchModelActionSchema).max(TWITCH_MODEL_ACTIONS_MAX).default([]),
  })
  .default({});
export type TwitchModelActionsConfig = z.infer<typeof modelActionsSchema>;

/** Whether an action's chat command answers right now (the feature, the action and its command are on). */
export function modelActionCommandActive(
  section: Pick<TwitchModelActionsConfig, 'enabled'>,
  action: Pick<TwitchModelAction, 'enabled' | 'command'>,
): boolean {
  return section.enabled && action.enabled && action.command.enabled && action.command.name !== '';
}

/**
 * The action whose chat command is `name` (with or without "!", any case), or
 * null. Only while the feature, the action and its command are on; going live
 * and cooldowns are the bot's job.
 */
export function modelActionByCommand(
  config: { modelActions: TwitchModelActionsConfig },
  name: string,
): TwitchModelAction | null {
  const wanted = name.trim().toLowerCase().replace(/^!+/, '');
  if (!wanted) return null;
  const section = config.modelActions;
  return (
    section.actions.find(
      (action) => modelActionCommandActive(section, action) && action.command.name === wanted,
    ) ?? null
  );
}

/**
 * The actions a channel point reward plays (matched by title ignoring case,
 * like Bonk rewards). Several actions may share one reward. Empty while the
 * feature is off.
 */
export function modelActionsForReward(
  config: { modelActions: TwitchModelActionsConfig },
  title: string,
): TwitchModelAction[] {
  const wanted = title.trim().toLowerCase();
  const section = config.modelActions;
  if (!wanted || !section.enabled) return [];
  return section.actions.filter(
    (action) =>
      action.enabled &&
      action.reward.enabled &&
      action.reward.title.trim().toLowerCase() === wanted,
  );
}

/**
 * Actions offered for the Type-H4 model on the Model page (its hotkey ids and
 * names from the model's .vtube.json). The streamer reviews them before
 * saving; the dashboard gives each one an id.
 */
export const TWITCH_MODEL_ACTION_SUGGESTIONS: readonly Omit<TwitchModelAction, 'id'>[] = (
  [
    {
      label: 'Gift',
      hotkey: { id: 'a13db8ebdabb419b96be82a9a9d3ad81', name: 'Anim Gift' },
      kind: 'animation',
      length: 4.5,
      giftSubs: true,
    },
    {
      label: 'Shake',
      hotkey: { id: 'ffcf66d18fb44cefb50bc8dcd9fd2fa3', name: 'Anim Shake' },
      kind: 'animation',
      length: 8,
      command: { enabled: true, name: 'shake', permission: 'everyone', cost: 0 },
    },
    {
      label: 'Head pat',
      hotkey: { id: '95a039be1f72460c898e426fe7818a12', name: 'Anim Head Pat' },
      kind: 'animation',
      length: 5,
      command: { enabled: true, name: 'headpat', permission: 'everyone', cost: 0 },
    },
    {
      label: 'Bit drop',
      hotkey: { id: '96fa2ef4e9a449f8860da35a48cfd61a', name: 'Anim Bit Drop' },
      kind: 'animation',
      length: 9,
      bits: { enabled: true, min: 100 },
    },
    {
      label: 'Hair off',
      hotkey: { id: '59905eb600ae413b83355a62c5a0aa09', name: 'EXP - Hair OFF' },
      kind: 'expression',
      expression: { mode: 'timed', seconds: 15 },
      command: { enabled: true, name: 'hairoff', permission: 'moderator', cost: 0 },
    },
  ] satisfies Omit<TwitchModelActionInput, 'id'>[]
).map((input) => {
  // Parsed so every suggestion has all its fields filled in, like a saved action.
  const { id: _id, ...action } = twitchModelActionSchema.parse({ id: 'suggested', ...input });
  return action;
});

// ── Frog Deck ───────────────────────────────────────────────────────────────

const deckObsName = (what: string) =>
  z.string().trim().min(1, `Pick ${what}.`).max(DECK_OBS_NAME_MAX, `That ${what.replace(/^an? /, '')} name is too long.`);

/**
 * What one deck button does. OBS actions are carried out by the Bonk overlay
 * through OBS's WebSocket server; VTube Studio ones are the same hotkey
 * events as model actions; "say" goes through the bot. Pressing a saved
 * button only ever sends what is saved here (mods can't send anything else).
 */
export const twitchDeckActionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('scene'), scene: deckObsName('a scene') }),
  z.object({
    type: z.literal('mute'),
    input: deckObsName('an audio source'),
    mode: z.enum(DECK_MUTE_MODES).default('toggle'),
  }),
  z.object({ type: z.literal('stream'), mode: z.enum(DECK_STREAM_MODES) }),
  z.object({
    type: z.literal('source'),
    scene: deckObsName('a scene'),
    source: deckObsName('a source'),
    mode: z.enum(DECK_SOURCE_MODES).default('toggle'),
  }),
  z.object({
    type: z.literal('media'),
    input: deckObsName('a media source'),
    mode: z.enum(DECK_MEDIA_MODES).default('toggle'),
  }),
  /** A VTube Studio hotkey, switched like a model action. */
  z.object({
    type: z.literal('hotkey'),
    hotkey: twitchModelActionSchema.shape.hotkey,
    kind: twitchModelActionSchema.shape.kind,
    length: twitchModelActionSchema.shape.length,
    expression: z
      .object({
        mode: z.enum(TWITCH_MODEL_EXPRESSION_MODES).default('timed'),
        seconds: z.number().int().min(1).max(600).default(15),
      })
      .default({}),
  }),
  /** A saved model action (Model page), by its id. */
  z.object({ type: z.literal('model-action'), actionId: id }),
  /** Every expression off, the model action queue cleared. */
  z.object({ type: z.literal('model-reset') }),
  /** The bot says this in chat (refused when it has a blocked term). */
  z.object({
    type: z.literal('say'),
    message: z
      .string()
      .trim()
      .min(1, 'Write what the bot should say.')
      .max(TWITCH_DECK_SAY_MAX, `Chat messages from the deck are up to ${TWITCH_DECK_SAY_MAX} characters.`),
  }),
]);
export type TwitchDeckAction = z.infer<typeof twitchDeckActionSchema>;
export type TwitchDeckActionInput = z.input<typeof twitchDeckActionSchema>;
export type TwitchDeckActionType = TwitchDeckAction['type'];

/**
 * Whether mods may press a button when nobody chose: every button, End
 * Stream included, except starting the stream.
 */
export function deckModsDefault(action: unknown): boolean {
  const value = action as { type?: unknown; mode?: unknown } | null;
  return !(value && value.type === 'stream' && value.mode === 'start');
}

/** Starting or ending the stream: the button has to be tapped twice. */
export const deckActionNeedsConfirm = (action: Pick<TwitchDeckAction, 'type'>): boolean =>
  action.type === 'stream';

export const twitchDeckButtonSchema = z.preprocess(
  (raw) =>
    raw && typeof raw === 'object' && typeof (raw as { mods?: unknown }).mods !== 'boolean'
      ? { ...raw, mods: deckModsDefault((raw as { action?: unknown }).action) }
      : raw,
  z.object({
    id,
    label: z
      .string()
      .trim()
      .min(1, 'Give the button a label.')
      .max(TWITCH_DECK_LABEL_MAX, `Button labels are up to ${TWITCH_DECK_LABEL_MAX} characters.`),
    /** One of TWITCH_DECK_ICONS, or an emoji. */
    icon: z
      .string()
      .trim()
      .refine((value) => isDeckIcon(value) || isDeckEmoji(value), 'Pick an icon or one emoji.')
      .default('star'),
    /** "pink", "green", "cream" or "#rrggbb". */
    color: z
      .string()
      .trim()
      .toLowerCase()
      .refine(isDeckColor, 'Colours are pink, green, cream or #rrggbb.')
      .default('pink'),
    /** The channel's mods may press it on the mods' deck (when that's on). */
    mods: z.boolean(),
    action: twitchDeckActionSchema,
  }),
);
export type TwitchDeckButton = z.infer<typeof twitchDeckButtonSchema>;

/**
 * A Frog Deck device (the Wi-Fi touchscreen): its link is
 * https://<site>/api/deck-device/<guildId>-<id>-<token>, where the token is an
 * HMAC over the guild, the id and `nonce` (docs/plans/FROG-DECK-DEVICE-API.md).
 * Removing the device or rotating the nonce ("New link") revokes the link.
 * The nonce alone can't make a link (that needs the server's secret), but it
 * still never leaves the server: strip it with `deckDevicesPublic` before a
 * deck goes to a page, and with `withoutDeckDeviceNonces` before a log.
 *
 * The list is server-owned: only the device actions change it. Saving the
 * deck section from the editor keeps the stored list (`deckKeepDevices`), so a
 * stale tab can't bring back a removed device.
 */
export const twitchDeckDeviceSchema = z.object({
  id: z.string().regex(DECK_DEVICE_ID),
  name: z
    .string()
    .trim()
    .min(1, 'Give the device a name.')
    .max(
      TWITCH_DECK_DEVICE_NAME_MAX,
      `Device names are up to ${TWITCH_DECK_DEVICE_NAME_MAX} characters.`,
    )
    .refine((value) => !/\p{Cc}/u.test(value), 'Device names can’t have control characters.'),
  kind: z.enum(DECK_DEVICE_KINDS).default('streamer'),
  nonce: z.string().regex(DECK_DEVICE_NONCE),
  /** ISO time it was added. */
  createdAt: z.string().datetime(),
});
export type TwitchDeckDevice = z.infer<typeof twitchDeckDeviceSchema>;

const deckSchema = z
  .object({
    columns: z.number().int().min(TWITCH_DECK_COLUMNS_MIN).max(TWITCH_DECK_COLUMNS_MAX).default(4),
    /**
     * The mods' deck on the viewer site (/deck, /c/<channel>/deck): the
     * broadcaster and Twitch mods press the buttons marked for mods.
     */
    modsEnabled: z.boolean().default(false),
    buttons: z
      .array(twitchDeckButtonSchema)
      .max(TWITCH_DECK_BUTTONS_MAX, `A deck holds up to ${TWITCH_DECK_BUTTONS_MAX} buttons.`)
      .default([]),
    /** Linked Frog Deck devices (server-owned; see twitchDeckDeviceSchema). */
    devices: z
      .array(twitchDeckDeviceSchema)
      .max(TWITCH_DECK_DEVICES_MAX, `Up to ${TWITCH_DECK_DEVICES_MAX} devices can be linked.`)
      .default([]),
  })
  .superRefine((deck, ctx) => {
    const seen = new Set<string>();
    deck.buttons.forEach((button, index) => {
      if (seen.has(button.id)) {
        ctx.addIssue({ code: 'custom', path: ['buttons', index, 'id'], message: 'Two buttons share an id.' });
      }
      seen.add(button.id);
    });
    const deviceIds = new Set<string>();
    const deviceNames = new Set<string>();
    deck.devices.forEach((device, index) => {
      if (deviceIds.has(device.id)) {
        ctx.addIssue({ code: 'custom', path: ['devices', index, 'id'], message: 'Two devices share an id.' });
      }
      deviceIds.add(device.id);
      // Names go in the logs ("device:Desk deck"), so each one says which device it was.
      const name = device.name.toLowerCase();
      if (deviceNames.has(name)) {
        ctx.addIssue({
          code: 'custom',
          path: ['devices', index, 'name'],
          message: 'Two devices share a name.',
        });
      }
      deviceNames.add(name);
    });
  })
  .default({});
export type TwitchDeckConfig = z.infer<typeof deckSchema>;

/**
 * The mods' deck opens whenever the deck's mod switch is on with a channel
 * and the viewer site switched on (its Twitch sign-in is the site's). Client
 * safe, so the dashboard only hands out the link when it opens.
 */
export function deckModsOpen(config: {
  channel: string | null;
  rewards: { viewerSite: boolean };
  deck: { modsEnabled: boolean };
}): boolean {
  return Boolean(config.channel) && config.rewards.viewerSite && config.deck.modsEnabled;
}

// ── Rewards ─────────────────────────────────────────────────────────────────

/**
 * Rewards: the bot's own redeemables, paid with loyalty points instead of
 * Twitch channel points. A viewer types the reward's command ("!hydrate",
 * "!survivor Meg"); the bot charges them, records the redemption (in the
 * streamer's queue on the Rewards page, or straight to done) and announces it
 * in chat.
 */

/** Most rewards a channel can set up. */
export const TWITCH_REWARDS_MAX = 50;
/** Longest viewer text a redemption keeps (more is cut off). */
export const TWITCH_REWARD_INPUT_MAX = 200;
/** Longest announcement template (the sent message is cut to fit Twitch's limit anyway). */
export const TWITCH_REWARD_MESSAGE_MAX = 300;
/** Longest cooldown: a week. */
export const TWITCH_REWARD_COOLDOWN_MAX = 604_800;
/** Highest per-stream limit (0 = no limit). */
export const TWITCH_REWARD_LIMIT_MAX = 10_000;

/** Whether a reward takes text from the viewer (Twitch's "require viewer to enter text"). */
export const TWITCH_REWARD_INPUTS = ['none', 'optional', 'required'] as const;
export type TwitchRewardInput = (typeof TWITCH_REWARD_INPUTS)[number];
export const TWITCH_REWARD_INPUT_LABELS: Record<TwitchRewardInput, string> = {
  none: 'No text',
  optional: 'Text is optional',
  required: 'Text is required',
};

export const TWITCH_REWARD_DEFAULT_MESSAGE = '$(user) redeemed $(reward)! $(input)';

/** The variables an announcement can use (only these; nothing else is filled in). */
export const TWITCH_REWARD_VARIABLES = [
  { token: '$(user)', desc: 'Who redeemed it' },
  { token: '$(reward)', desc: 'The reward’s name' },
  { token: '$(cost)', desc: 'What it cost' },
  { token: '$(currency)', desc: 'What points are called here' },
  { token: '$(input)', desc: 'What the viewer typed after the command' },
] as const;

const rewardSeconds = z.number().int().min(0).max(TWITCH_REWARD_COOLDOWN_MAX).default(0);
const rewardLimit = z.number().int().min(0).max(TWITCH_REWARD_LIMIT_MAX).default(0);

export const twitchRewardSchema = z.object({
  id,
  enabled: z.boolean().default(true),
  /** Shown in chat and on the dashboard; emoji are fine (Twitch's limit is 45 too). */
  title: z.string().trim().min(1, 'Give the reward a name.').max(45, 'Keep the name to 45 characters.'),
  /** The chat command that redeems it (!name). */
  command: twitchCommandName,
  aliases: z.array(twitchCommandName).max(5, 'Five other names at most.').default([]),
  description: z.string().trim().max(200, 'Keep the description to 200 characters.').default(''),
  /** Loyalty points it costs (0 = free; needs Points on). */
  cost: pointAmount(100),
  /**
   * Whether the role pricing (VIP discount, mods free) applies. Off = everyone
   * pays the cost above.
   */
  discounts: z.boolean().default(true),
  input: z.enum(TWITCH_REWARD_INPUTS).default('none'),
  /** What the viewer should type, for the usage reply ("survivor's name"). */
  inputHint: z.string().trim().max(40, 'Keep the hint to 40 characters.').default(''),
  /** Posted in chat when someone redeems it. */
  message: z
    .string()
    .trim()
    .min(1, 'Write the chat announcement.')
    .max(TWITCH_REWARD_MESSAGE_MAX, `Keep the announcement to ${TWITCH_REWARD_MESSAGE_MAX} characters.`)
    .default(TWITCH_REWARD_DEFAULT_MESSAGE),
  /** Seconds between redemptions by anyone. */
  cooldown: rewardSeconds,
  /** Seconds before the same viewer can redeem it again (mods and the broadcaster skip it). */
  userCooldown: rewardSeconds,
  /** Redemptions per stream, by anyone (0 = no limit). */
  perStream: rewardLimit,
  /** Redemptions per stream by one viewer (0 = no limit). */
  perUserPerStream: rewardLimit,
  whenLive: z.boolean().default(true),
  whenOffline: z.boolean().default(false),
  /** Mark redemptions done straight away instead of waiting in the queue. */
  skipQueue: z.boolean().default(false),
  /**
   * Listed on the viewer rewards site and redeemable there. Opt in per
   * reward; it only matters while the site is on.
   */
  allowWeb: z.boolean().default(false),
  /** The on-screen alert's colour (the block behind the icon), like Twitch's reward colour. */
  color: z
    .string()
    .trim()
    .regex(REWARD_ALERT_COLOR, 'Pick a colour like #9147FF.')
    .default(REWARD_ALERT_DEFAULT_COLOR),
  /**
   * The on-screen alert's icon: an image uploaded on the Rewards page ('' =
   * the default). Only uploads, so the overlay's Content-Security-Policy lets it load.
   */
  icon: z
    .string()
    .trim()
    .max(500)
    .refine((value) => value === '' || rewardIconPath(value) !== null, 'Upload the icon on this page.')
    .default(''),
  /**
   * What the on-screen alert plays: '' = the built-in chime, 'none' = no
   * sound, or a sound uploaded on the Rewards page.
   */
  sound: z
    .string()
    .trim()
    .max(500)
    .refine(
      (value) =>
        value === '' || value === REWARD_ALERT_NO_SOUND || bonkSoundPath(value) !== null,
      'Upload the sound on this page.',
    )
    .default(''),
  /** 0 to 100, on top of the alerts' own volume. */
  soundVolume: z
    .number()
    .int('Use a whole number of percent.')
    .min(0, 'Use 0 to 100 percent.')
    .max(100, 'Use 0 to 100 percent.')
    .default(REWARD_ALERT_SOUND_VOLUME_DEFAULT),
});
export type TwitchReward = z.infer<typeof twitchRewardSchema>;
export type TwitchRewardInputValues = z.input<typeof twitchRewardSchema>;

/** Biggest VIP discount, in percent (a VIP always pays at least 1 for a paid reward). */
export const TWITCH_REWARD_VIP_DISCOUNT_MAX = 90;

/**
 * Role pricing for every reward with `discounts` on. Subs don't get a price
 * here: they earn more points instead (the Points page's sub multiplier).
 */
export const twitchRewardPricingSchema = z
  .object({
    /** Percent off for VIPs (0 = they pay the full cost). */
    vipDiscount: z
      .number()
      .int('Use a whole number of percent.')
      .min(0, `Use 0 to ${TWITCH_REWARD_VIP_DISCOUNT_MAX} percent.`)
      .max(TWITCH_REWARD_VIP_DISCOUNT_MAX, `Use 0 to ${TWITCH_REWARD_VIP_DISCOUNT_MAX} percent.`)
      .default(0),
    /** Moderators and the broadcaster redeem for nothing. */
    modsFree: z.boolean().default(true),
  })
  .default({});
export type TwitchRewardPricing = z.infer<typeof twitchRewardPricingSchema>;

/**
 * The on-screen alerts (the OBS overlay at /overlay/rewards/<key>): a card
 * for every redeem, like Twitch's channel points ones.
 */
export const twitchRewardOverlaySchema = z
  .object({
    enabled: z.boolean().default(true),
    /** How long each alert stays up. */
    seconds: z
      .number()
      .int('Use a whole number of seconds.')
      .min(REWARD_ALERT_SECONDS_MIN, `Use ${REWARD_ALERT_SECONDS_MIN} to ${REWARD_ALERT_SECONDS_MAX} seconds.`)
      .max(REWARD_ALERT_SECONDS_MAX, `Use ${REWARD_ALERT_SECONDS_MIN} to ${REWARD_ALERT_SECONDS_MAX} seconds.`)
      .default(REWARD_ALERT_SECONDS_DEFAULT),
    /** The volume of every reward's sound in percent (0 = silent). */
    volume: z
      .number()
      .int('Use a whole number of percent.')
      .min(0, 'Use 0 to 100 percent.')
      .max(100, 'Use 0 to 100 percent.')
      .default(REWARD_ALERT_VOLUME_DEFAULT),
    /** Show what the viewer typed (after the blocked terms check). */
    showInput: z.boolean().default(true),
  })
  .default({});
export type TwitchRewardOverlay = z.infer<typeof twitchRewardOverlaySchema>;

const rewardsSchema = z
  .object({
    enabled: z.boolean().default(true),
    /**
     * The viewer rewards site (/c/<channel>): anyone can browse the rewards
     * with allowWeb on, and viewers sign in with Twitch to redeem them. Off =
     * every viewer page and route answers 404.
     */
    viewerSite: z.boolean().default(false),
    pricing: twitchRewardPricingSchema,
    overlay: twitchRewardOverlaySchema,
    rewards: z
      .array(twitchRewardSchema)
      .max(TWITCH_REWARDS_MAX, `${TWITCH_REWARDS_MAX} rewards at most.`)
      .default([]),
  })
  .default({});
export type TwitchRewardsConfig = z.infer<typeof rewardsSchema>;

/** Whether a reward's command answers right now (the feature and the reward are on). */
export function rewardActive(
  section: Pick<TwitchRewardsConfig, 'enabled'>,
  reward: Pick<TwitchReward, 'enabled'>,
): boolean {
  return section.enabled && reward.enabled;
}

/** Whether a reward is listed and redeemable on the viewer site (when the site is open). */
export function rewardOnWeb(
  section: Pick<TwitchRewardsConfig, 'enabled' | 'viewerSite'>,
  reward: Pick<TwitchReward, 'enabled' | 'allowWeb'>,
): boolean {
  return rewardActive(section, reward) && section.viewerSite && reward.allowWeb;
}

/** The rewards the viewer site lists, in the dashboard's order. */
export function webRewards(rewards: TwitchRewardsConfig): TwitchReward[] {
  return rewards.rewards.filter((reward) => rewardOnWeb(rewards, reward));
}

/**
 * Whether the viewer site is open: a channel is set, Points are on, the site
 * is switched on and at least one switched-on reward is allowed on it. Closed
 * = every viewer page and route answers 404, and web redeems are refused.
 */
export function viewerSiteOpen(config: {
  channel: string | null;
  points: { enabled: boolean };
  rewards: TwitchRewardsConfig;
}): boolean {
  return Boolean(config.channel) && config.points.enabled && webRewards(config.rewards).length > 0;
}

/** The roles that change what a reward costs, from the chatter's badges. */
export interface TwitchRewardRoles {
  broadcaster: boolean;
  moderator: boolean;
  vip: boolean;
}

/**
 * The roles for a chatter's level (twitchLevelFromBadges: the highest badge
 * wins, so a moderator is never also counted as a VIP).
 */
export function twitchRewardRoles(level: TwitchPermission): TwitchRewardRoles {
  return {
    broadcaster: level === 'broadcaster',
    moderator: level === 'moderator',
    vip: level === 'vip',
  };
}

/**
 * What this viewer pays for a reward: free rewards stay free; a reward with
 * `discounts` off costs everyone the same; mods and the broadcaster pay 0
 * when `modsFree` is on; VIPs pay the cost less `vipDiscount` percent,
 * rounded up and never below 1; everyone else pays the cost.
 */
export function rewardPrice(
  reward: Pick<TwitchReward, 'cost' | 'discounts'>,
  pricing: TwitchRewardPricing,
  roles: TwitchRewardRoles,
): number {
  const cost = Number.isFinite(reward.cost) ? Math.max(0, Math.trunc(reward.cost)) : 0;
  if (cost === 0) return 0;
  if (!reward.discounts) return cost;
  if ((roles.broadcaster || roles.moderator) && pricing.modsFree) return 0;
  const discount = Number.isFinite(pricing.vipDiscount)
    ? Math.min(TWITCH_REWARD_VIP_DISCOUNT_MAX, Math.max(0, Math.trunc(pricing.vipDiscount)))
    : 0;
  if (roles.vip && discount > 0) return Math.max(1, Math.ceil((cost * (100 - discount)) / 100));
  return cost;
}

/**
 * What this viewer pays for !bonk or !barrage: the command's cost, or 0 for
 * mods and the broadcaster while the Rewards page's "Mods free" is on (the
 * same switch as !tts and the rewards). Bonk has no VIP discount.
 */
export function bonkCommandPrice(
  cost: number,
  pricing: Pick<TwitchRewardPricing, 'modsFree'>,
  roles: TwitchRewardRoles,
): number {
  const price = Number.isFinite(cost) ? Math.max(0, Math.trunc(cost)) : 0;
  return pricing.modsFree && (roles.broadcaster || roles.moderator) ? 0 : price;
}

/** "VIPs 20% off, mods free", "Mods free", or "" when there are no perks. */
export function rewardPerks(pricing: TwitchRewardPricing): string {
  const parts: string[] = [];
  if (pricing.vipDiscount > 0) parts.push(`VIPs ${pricing.vipDiscount}% off`);
  if (pricing.modsFree) parts.push(parts.length > 0 ? 'mods free' : 'Mods free');
  return parts.join(', ');
}

/** A reward's command and aliases. */
export const rewardNames = (reward: Pick<TwitchReward, 'command' | 'aliases'>): string[] => [
  reward.command,
  ...reward.aliases,
];

/**
 * The switched-on reward whose command or alias is `name` (with or without
 * "!", any case), or null. Going live, cooldowns and limits are the bot's job.
 */
export function rewardByCommand(
  config: { rewards: TwitchRewardsConfig },
  name: string,
): TwitchReward | null {
  const wanted = name.trim().toLowerCase().replace(/^!+/, '');
  if (!wanted) return null;
  const section = config.rewards;
  return (
    section.rewards.find(
      (reward) => rewardActive(section, reward) && rewardNames(reward).includes(wanted),
    ) ?? null
  );
}

/** Control characters, zero-width and direction marks: shown as nothing, or reorder text. */
const INVISIBLE_CHARS = new RegExp(
  `[${(
    [
      [0x00, 0x1f],
      [0x7f, 0x9f],
      [0x200b, 0x200f],
      [0x2028, 0x202e],
      [0x2060, 0x206f],
      [0xfeff, 0xfeff],
    ] as const
  )
    .map(([from, to]) => `${String.fromCharCode(from)}-${String.fromCharCode(to)}`)
    .join('')}]`,
  'g',
);

/**
 * What a viewer typed for a reward, made safe to post: control characters
 * and runs of spaces become one space, leading "/" "." "\" (Twitch chat
 * commands) are dropped, and it's cut to TWITCH_REWARD_INPUT_MAX characters.
 */
export function cleanRewardInput(raw: string): string {
  const text = raw
    .replace(INVISIBLE_CHARS, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[\s/.\\]+/, '');
  const chars = Array.from(text);
  return chars.length > TWITCH_REWARD_INPUT_MAX
    ? chars.slice(0, TWITCH_REWARD_INPUT_MAX).join('').trimEnd()
    : text;
}

/**
 * Whether text typed for a reward is longer than a redemption keeps, counted
 * the way cleanRewardInput counts it (after tidying, in characters). Chat cuts
 * it; the viewer site refuses it, so nobody pays for text that got cut.
 */
export function rewardInputTooLong(raw: string): boolean {
  // Far past the limit whatever tidying does: no need to look closer.
  if (raw.length > TWITCH_REWARD_INPUT_MAX * 8) return true;
  const text = raw
    .replace(INVISIBLE_CHARS, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[\s/.\\]+/, '');
  return Array.from(text).length > TWITCH_REWARD_INPUT_MAX;
}

// ── Text to speech on the viewer site ───────────────────────────────────────

/**
 * Whether the viewer site's TTS page (/c/<channel>/tts) is open: a channel is
 * set, Points are on, the viewer site is switched on (Rewards page), and TTS
 * and its website option are on. Closed = the page answers 404 and web TTS
 * is refused. It doesn't need a reward on the web, nor the !tts command on in
 * chat (it only borrows its price).
 */
export function viewerTtsOpen(config: {
  channel: string | null;
  points: { enabled: boolean };
  rewards: { viewerSite: boolean };
  tts: { enabled: boolean; web: { enabled: boolean } };
}): boolean {
  return (
    Boolean(config.channel) &&
    config.points.enabled &&
    config.rewards.viewerSite &&
    config.tts.enabled &&
    config.tts.web.enabled
  );
}

/**
 * What a TTS message costs this viewer, in chat (!tts) and on the website
 * alike: the !tts cost with the Rewards page's role pricing (VIP discount,
 * mods and the broadcaster free), the same rules as a reward with discounts
 * on. A refund gives back exactly this.
 */
export function ttsPrice(
  config: { tts: { command: { cost: number } }; rewards: { pricing: TwitchRewardPricing } },
  roles: TwitchRewardRoles,
): number {
  return rewardPrice({ cost: config.tts.command.cost, discounts: true }, config.rewards.pricing, roles);
}

/** Longest text the website reads before deciding it's too long (whatever tidying would leave). */
const TTS_WEB_READ_MAX = TWITCH_TTS_MAX_CHARS * 8;

/**
 * A TTS message typed on the website, tidied the way it's counted: NFC,
 * invisible and control characters as spaces, runs of spaces as one, trimmed.
 * The bot cleans it further when it reads it (as it does a chat message).
 */
export function tidyTtsText(raw: string): string {
  return raw
    .slice(0, TTS_WEB_READ_MAX)
    .normalize('NFC')
    .replace(INVISIBLE_CHARS, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** How many characters a website TTS message counts as (the page's counter shows the same). */
export function ttsTextLength(raw: string): number {
  if (raw.length > TTS_WEB_READ_MAX) return TTS_WEB_READ_MAX;
  return Array.from(tidyTtsText(raw)).length;
}

export interface TwitchRewardMessageValues {
  user: string;
  reward: string;
  cost: number;
  currency: string;
  input: string;
}

/**
 * The chat announcement for a redemption. Only $(user), $(reward), $(cost),
 * $(currency) and $(input) are filled in, in one pass, so text a viewer typed
 * is never read as a variable. Extra spaces (an empty $(input)) are tidied,
 * a leading "/" or "." is dropped so it can't be a chat command, and it's
 * cut to Twitch's message limit. A leading "!" is dropped too, unless the
 * template itself starts with one: a variable (the viewer's text, mostly)
 * mustn't make the announcement another bot's command.
 */
export function renderRewardMessage(template: string, values: TwitchRewardMessageValues): string {
  const ownBang = /^\s*!/.test(template);
  const filled: Record<string, string> = {
    user: values.user,
    reward: values.reward,
    cost: Math.trunc(values.cost).toLocaleString('en-US'),
    currency: values.currency,
    input: values.input,
  };
  const text = template
    .replace(/\$\((user|reward|cost|currency|input)\)/gi, (_, key: string) => filled[key.toLowerCase()] ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(ownBang ? /^[\s/.\\]+/ : /^[\s/.\\!]+/, '');
  const chars = Array.from(text);
  return chars.length > TWITCH_MESSAGE_MAX
    ? `${chars.slice(0, TWITCH_MESSAGE_MAX - 1).join('').trimEnd()}…`
    : text;
}

/**
 * The !rewards reply: each switched-on reward's command and base cost, in one
 * chat message. Rewards that don't fit end as "and 3 more". With `pricing`,
 * ". VIPs 20% off, mods free." is added when a listed paid reward takes the
 * role discounts and it still fits.
 */
export function rewardsListMessage(
  rewards: readonly (Pick<TwitchReward, 'command' | 'cost' | 'title'> &
    Partial<Pick<TwitchReward, 'discounts'>>)[],
  currency: string,
  maxLength = 480,
  pricing?: TwitchRewardPricing,
): string {
  if (rewards.length === 0) return 'There are no rewards to redeem right now.';
  const item = (reward: Pick<TwitchReward, 'command' | 'cost'>) =>
    `!${reward.command} (${reward.cost > 0 ? `${reward.cost.toLocaleString('en-US')}` : 'free'})`;
  const build = (items: string[], more: number) =>
    `Rewards (${currency}): ${items.join(' · ')}${more > 0 ? ` and ${more} more` : ''}`;
  const items: string[] = [];
  for (const [index, reward] of rewards.entries()) {
    const next = [...items, item(reward)];
    if (items.length > 0 && build(next, rewards.length - index - 1).length > maxLength) break;
    items.push(item(reward));
  }
  const message = build(items, rewards.length - items.length);
  const discounted = rewards.some((reward) => reward.cost > 0 && reward.discounts !== false);
  const perks = pricing && discounted ? rewardPerks(pricing) : '';
  const withPerks = perks ? `${message}. ${perks}.` : message;
  return (withPerks.length <= maxLength ? withPerks : message).slice(0, TWITCH_MESSAGE_MAX);
}

// ── Frog box ────────────────────────────────────────────────────────────────

/** The frog box's three commands, each renameable like a reward's. */
export const FROG_COMMANDS = ['open', 'collection', 'show'] as const;
export type FrogCommand = (typeof FROG_COMMANDS)[number];

const frogCommandSchema = (name: string) =>
  z
    .object({
      command: twitchCommandName.default(name),
      aliases: z.array(twitchCommandName).max(5, 'Five other names at most.').default([]),
    })
    .default({});
const frogPercent = z
  .number()
  .min(0, 'Use 0 to 100 percent.')
  .max(100, 'Use 0 to 100 percent.')
  .refine((value) => Math.abs(value * 10 - Math.round(value * 10)) < 1e-6, 'Use one decimal at most.');

/**
 * Frog box: viewers spend points on a mystery box, it plays on stream, and the
 * frog in it joins their collection for good (docs/plans/FROG-BLIND-BOX.md).
 */
export const twitchFrogBoxSchema = z
  .object({
    enabled: z.boolean().default(false),
    open: frogCommandSchema('frogbox'),
    collection: frogCommandSchema('frogs'),
    show: frogCommandSchema('showfrog'),
    /** Points one box costs (0 = free). Everyone pays the same. */
    cost: pointAmount(150),
    /** Seconds before the same viewer can open another. */
    cooldown: z.number().int().min(0).max(86_400, 'A day at most.').default(60),
    permission: z.enum(TWITCH_PERMISSIONS).default('everyone'),
    /** Boxes per viewer per stream (0 = no limit). */
    perStream: z.number().int().min(0).max(100, 'Use 0 to 100.').default(0),
    liveOnly: z.boolean().default(true),
    odds: z
      .object({
        common: frogPercent.default(FROG_DEFAULT_ODDS.common),
        rare: frogPercent.default(FROG_DEFAULT_ODDS.rare),
        epic: frogPercent.default(FROG_DEFAULT_ODDS.epic),
        legendary: frogPercent.default(FROG_DEFAULT_ODDS.legendary),
      } satisfies Record<(typeof FROG_RARITIES)[number], z.ZodTypeAny>)
      .default({})
      .refine((odds) => frogOddsTotal(odds) === 100, 'The odds must add up to exactly 100%.'),
    /** Seconds before the same viewer can put another card on screen. */
    cardCooldown: z.number().int().min(0).max(3_600, 'An hour at most.').default(30),
    /** Seconds chat waits after the reveal, for the stream's delay. */
    chatDelay: z.number().int().min(0).max(30, 'Use 0 to 30 seconds.').default(5),
    volume: z.number().int().min(0).max(100, 'Use 0 to 100 percent.').default(FROG_VOLUME_DEFAULT),
    /** Where boxes and single frogs play. The collection card is always large and centred. */
    position: z.enum(FROG_POSITIONS).default('right'),
    size: z
      .number()
      .int()
      .min(FROG_SIZE_MIN, `Use ${FROG_SIZE_MIN} to ${FROG_SIZE_MAX} percent.`)
      .max(FROG_SIZE_MAX, `Use ${FROG_SIZE_MIN} to ${FROG_SIZE_MAX} percent.`)
      .default(FROG_SIZE_DEFAULT),
  })
  .default({});
export type TwitchFrogBoxConfig = z.infer<typeof twitchFrogBoxSchema>;

/** Which frog command answers to `name` right now, or null (also when the feature is off). */
export function frogCommandByName(
  config: { frogBox: TwitchFrogBoxConfig },
  name: string,
): FrogCommand | null {
  const wanted = name.trim().toLowerCase().replace(/^!+/, '');
  if (!wanted || !config.frogBox.enabled) return null;
  return (
    FROG_COMMANDS.find((key) => {
      const { command, aliases } = config.frogBox[key];
      return command === wanted || aliases.includes(wanted);
    }) ?? null
  );
}

// ── Whole config ────────────────────────────────────────────────────────────

export const twitchChatConfigSchema = z.preprocess(
  (raw) => {
    if (!raw || typeof raw !== 'object') return raw;
    const v1 = raw as Record<string, unknown>;
    const next: Record<string, unknown> = { ...v1 };
    // v1 `builtins` booleans → `defaults`.
    if (v1.builtins && !v1.defaults && typeof v1.builtins === 'object') {
      const builtins = v1.builtins as Record<string, unknown>;
      next.defaults = Object.fromEntries(
        Object.entries(builtins).map(([key, on]) => [
          key === 'shoutout' ? 'so' : key,
          { enabled: on === true },
        ]),
      );
    }
    delete next.builtins;
    // v1 banned words → blocked terms.
    const words = (v1.filters as { words?: { list?: unknown; enabled?: unknown } } | undefined)
      ?.words;
    if (words && Array.isArray(words.list) && words.list.length > 0 && !v1.blockedTerms) {
      next.blockedTerms = {
        terms: words.list.map((phrase, index) => ({
          id: `term-v1-${index}`,
          phrase,
          enabled: words.enabled === true,
        })),
      };
    }
    return next;
  },
  z
    .object({
      /** The Twitch channel (login name) the bot sits in. */
      channel: z
        .string()
        .trim()
        .toLowerCase()
        .transform((value) =>
          value
            .replace(/^(https?:\/\/)?(www\.)?twitch\.tv\//, '')
            .replace(/^@/, '')
            .replace(/[/?#].*$/, ''),
        )
        .pipe(z.string().regex(/^([a-z0-9_]{3,25})?$/, 'That isn’t a Twitch username.'))
        .transform((value) => value || null)
        .nullable()
        .default(null),
      commands: z.array(twitchCommandSchema).max(TWITCH_COMMANDS_MAX).default([]),
      defaults: defaultsSchema,
      timers: z.array(twitchTimerSchema).max(TWITCH_TIMERS_MAX).default([]),
      timerOptions: timerOptionsSchema,
      keywords: z.array(twitchKeywordSchema).max(TWITCH_KEYWORDS_MAX).default([]),
      filters: twitchFiltersSchema,
      blockedTerms: blockedTermsSchema,
      alerts: alertsSchema,
      alertOptions: alertOptionsSchema,
      quotes: quotesSchema,
      songs: songsSchema,
      fun: funSchema,
      integrations: integrationsSchema,
      analytics: analyticsSchema,
      points: pointsSchema,
      tts: ttsSchema,
      bonk: bonkSchema,
      checkIn: checkInSchema,
      modelActions: modelActionsSchema,
      deck: deckSchema,
      rewards: rewardsSchema,
      homepage: twitchHomepageSchema,
      streamAlerts: twitchStreamAlertsSchema,
      frogBox: twitchFrogBoxSchema,
    })
    .superRefine((config, ctx) => {
      const defaultNames = new Map<string, TwitchDefaultKey>();
      for (const doc of TWITCH_DEFAULTS) {
        if (!config.defaults[doc.key].enabled || 'yields' in doc) continue;
        // Points and TTS commands only exist while those are on.
        if (!twitchDefaultAvailable(doc, config)) continue;
        // The check-in's names are the channel's own choice: checked below.
        if (doc.key === 'checkin') continue;
        for (const name of twitchDefaultNames(doc, config)) defaultNames.set(name, doc.key);
      }
      if (config.defaults.checkin.enabled && config.checkIn.enabled) {
        const { command, aliases } = config.checkIn;
        [command, ...aliases].forEach((name, position, names) => {
          const problem =
            names.indexOf(name) !== position
              ? `The check-in command lists !${name} twice.`
              : defaultNames.has(name)
                ? `!${name} is one of the bot’s own commands, so the check-in command needs another name (Points page).`
                : null;
          if (problem) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path:
                position === 0 ? ['checkIn', 'command'] : ['checkIn', 'aliases', position - 1],
              message: problem,
            });
          } else {
            defaultNames.set(name, 'checkin');
          }
        });
      }
      // Model action commands that answer right now, by name (to their label),
      // so a clash is also reported from the custom command's side: whoever
      // adds or switches on a custom !shake (on the dashboard or with !addcmd,
      // which shows the first problem as it is) is told what holds the name.
      const modelActionNames = new Map<string, string>();
      for (const action of config.modelActions.actions) {
        if (!modelActionCommandActive(config.modelActions, action)) continue;
        if (!modelActionNames.has(action.command.name)) {
          modelActionNames.set(action.command.name, action.label);
        }
      }
      // Reward commands and aliases that answer right now, by name (to their
      // title), reported from the custom command's and model action's side too.
      const rewardTitles = new Map<string, string>();
      for (const reward of config.rewards.rewards) {
        if (!rewardActive(config.rewards, reward)) continue;
        for (const name of rewardNames(reward)) {
          if (!rewardTitles.has(name)) rewardTitles.set(name, reward.title);
        }
      }
      // The frog box's names while it's on, reported from every side.
      const frogNames = new Set<string>();
      if (config.frogBox.enabled) {
        for (const key of FROG_COMMANDS) {
          const { command, aliases } = config.frogBox[key];
          for (const name of [command, ...aliases]) frogNames.add(name);
        }
      }
      const customNames = new Map<string, string>();
      config.commands.forEach((command, index) => {
        for (const name of [command.name, ...command.aliases]) {
          const owner = defaultNames.get(name);
          const actionLabel = modelActionNames.get(name);
          const rewardTitle = rewardTitles.get(name);
          if (
            rewardTitle !== undefined &&
            actionLabel === undefined &&
            owner === undefined &&
            command.enabled
          ) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: ['commands', index, 'name'],
              message: `!${name} is the “${rewardTitle}” reward’s command (Rewards page). Pick another name, or switch that reward off first.`,
            });
          }
          if (
            frogNames.has(name) &&
            owner === undefined &&
            actionLabel === undefined &&
            rewardTitle === undefined &&
            command.enabled
          ) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: ['commands', index, 'name'],
              message: `!${name} is a frog box command (Frogs page). Pick another name, or rename it there first.`,
            });
          }
          // A default owning the name is already reported (for both sides).
          if (actionLabel !== undefined && owner === undefined && command.enabled) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: ['commands', index, 'name'],
              message: `!${name} is the “${actionLabel}” model action’s command (Model page). Pick another name, or switch that action’s command off first.`,
            });
          }
          // A switched-off custom command never answers (the bot skips it and
          // the default takes the name), so it can keep the name. That way
          // turning on check-ins doesn't break an old custom !ribbit.
          if (owner !== undefined && command.enabled) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: ['commands', index, 'name'],
              message:
                owner === 'checkin'
                  ? `!${name} is now the check-in command (Points page). Switch this custom command off or rename it first.`
                  : `!${name} is a default command (turn that off first).`,
            });
          }
          const other = customNames.get(name);
          if (other !== undefined && other !== command.id) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: ['commands', index, 'name'],
              message: `!${name} is used by two commands.`,
            });
          }
          customNames.set(name, command.id);
        }
      });
      for (const [list, label] of [
        [config.timers, 'timers'],
        [config.keywords, 'keywords'],
        [config.blockedTerms.terms, 'blockedTerms'],
      ] as const) {
        const ids = new Set<string>();
        list.forEach((item, index) => {
          if (ids.has(item.id)) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: [label, index, 'id'],
              message: 'Duplicate entry.',
            });
          }
          ids.add(item.id);
        });
      }
      // Games must not pay out more than they take in on average, or
      // "!slots all" every cooldown prints points.
      const points = config.points;
      const issue = (path: (string | number)[], message: string) =>
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['points', ...path], message });
      if (points.gamble.winChance > 50) {
        issue(['gamble', 'winChance'], 'Gamble win chance can be at most 50%.');
      }
      if ((points.heist.successChance / 100) * points.heist.payout > 1) {
        issue(
          ['heist', 'payout'],
          'Heist success chance × payout must be at most 1 (e.g. 45% and 2x), or heists print points.',
        );
      }
      if (new Set(points.slots.symbols).size !== points.slots.symbols.length) {
        issue(['slots', 'symbols'], 'Slots symbols must all be different.');
      } else if (twitchSlotsReturn(points.slots) > 1) {
        issue(
          ['slots', 'threeMultiplier'],
          'Slots would pay out more than it takes in: add symbols or lower the multipliers.',
        );
      }
      const tts = config.tts;
      if (tts.enabled && tts.command.enabled && tts.command.cost > 0 && !points.enabled) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['tts', 'command', 'cost'],
          message: 'Turn on Points to charge for !tts, or set the cost to 0.',
        });
      }
      // The pet's command is the pet's: anything here that answered to it would
      // run whenever someone types it. Checked however the clash comes about.
      if (tts.pet.enabled) {
        const name = tts.pet.command;
        const custom = config.commands.some(
          (command) => command.enabled && [command.name, ...command.aliases].includes(name),
        );
        if (
          name === 'tts' ||
          custom ||
          defaultNames.has(name) ||
          modelActionNames.has(name) ||
          rewardTitles.has(name) ||
          frogNames.has(name)
        ) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['tts', 'pet', 'command'],
            message: `!${name} is both the stream pet’s command (Text to speech page) and one of the bot’s own. Give one of them another name.`,
          });
        }
      }
      const bonk = config.bonk;
      if (bonk.enabled && !points.enabled) {
        for (const key of ['command', 'barrageCommand'] as const) {
          if (bonk[key].enabled && bonk[key].cost > 0) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: ['bonk', key, 'cost'],
              message: `Turn on Points to charge for !${key === 'command' ? 'bonk' : 'barrage'}, or set the cost to 0.`,
            });
          }
        }
      }
      {
        const ids = new Set<string>();
        bonk.items.forEach((item, index) => {
          if (ids.has(item.id)) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: ['bonk', 'items', index, 'id'],
              message: 'Two bonk items share an id.',
            });
          }
          ids.add(item.id);
        });
        const soundIds = new Set<string>();
        bonk.sounds.forEach((sound, index) => {
          if (soundIds.has(sound.id)) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: ['bonk', 'sounds', index, 'id'],
              message: 'Two bonk sounds share an id.',
            });
          }
          soundIds.add(sound.id);
        });
        // A custom sound must still be in the list (deleting a sound resets what used it).
        const missing = (ref: string) => {
          const id = bonkCustomSoundId(ref);
          return id !== null && !soundIds.has(id);
        };
        bonk.items.forEach((item, index) => {
          if (missing(item.sound)) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: ['bonk', 'items', index, 'sound'],
              message: `“${item.name}” uses a sound that was deleted.`,
            });
          }
        });
        if (missing(bonk.defaultSound)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['bonk', 'defaultSound'],
            message: 'The default hit sound was deleted: pick another.',
          });
        }
        if (missing(config.checkIn.sound)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['checkIn', 'sound'],
            message: 'The check-in sound was deleted. Pick another one.',
          });
        }
        const rewardIds = new Set<string>();
        const titles = new Set<string>();
        bonk.rewards.forEach((reward, index) => {
          const title = reward.title.toLowerCase();
          if (rewardIds.has(reward.id) || titles.has(title)) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: ['bonk', 'rewards', index, 'title'],
              message: `The “${reward.title}” reward is listed twice.`,
            });
          }
          rewardIds.add(reward.id);
          titles.add(title);
        });
      }
      {
        const section = config.modelActions;
        const at = (index: number, ...path: (string | number)[]) => [
          'modelActions',
          'actions',
          index,
          ...path,
        ];
        // Only switched-on custom commands answer, so only they keep their name.
        const liveCustomNames = new Set<string>();
        for (const command of config.commands) {
          if (!command.enabled) continue;
          for (const name of [command.name, ...command.aliases]) liveCustomNames.add(name);
        }
        const ids = new Set<string>();
        const actionNames = new Map<string, string>();
        section.actions.forEach((action, index) => {
          if (ids.has(action.id)) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: at(index, 'id'),
              message: 'Two model actions share an id.',
            });
          }
          ids.add(action.id);
          if (!action.enabled) return;
          if (action.command.enabled && action.command.name === '') {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: at(index, 'command', 'name'),
              message: 'Give the chat command a name, or switch it off.',
            });
          }
          if (action.reward.enabled && action.reward.title === '') {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: at(index, 'reward', 'title'),
              message: 'Type the channel point reward’s title, or switch it off.',
            });
          }
          // The rest only matters while the command can actually answer.
          if (!modelActionCommandActive(section, action)) return;
          const name = action.command.name;
          const owner = defaultNames.get(name);
          if (owner !== undefined) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: at(index, 'command', 'name'),
              message:
                owner === 'checkin'
                  ? `!${name} is the check-in command (Points page). Pick another name.`
                  : `!${name} is a default command (turn that off first).`,
            });
          } else if (liveCustomNames.has(name)) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: at(index, 'command', 'name'),
              message: `!${name} is a custom command. Switch that command off or pick another name.`,
            });
          } else if (rewardTitles.has(name)) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: at(index, 'command', 'name'),
              message: `!${name} is the “${rewardTitles.get(name)}” reward’s command (Rewards page). Pick another name.`,
            });
          } else if (frogNames.has(name)) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: at(index, 'command', 'name'),
              message: `!${name} is a frog box command (Frogs page). Pick another name.`,
            });
          }
          const other = actionNames.get(name);
          if (other !== undefined && other !== action.id) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: at(index, 'command', 'name'),
              message: `!${name} is used by two model actions.`,
            });
          }
          actionNames.set(name, action.id);
          if (action.command.cost > 0 && !points.enabled) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: at(index, 'command', 'cost'),
              message: `Turn on Points to charge for !${name}, or set the cost to 0.`,
            });
          }
        });
      }
      {
        const section = config.rewards;
        const at = (index: number, ...path: (string | number)[]) => [
          'rewards',
          'rewards',
          index,
          ...path,
        ];
        const liveCustomNames = new Set<string>();
        for (const command of config.commands) {
          if (!command.enabled) continue;
          for (const name of [command.name, ...command.aliases]) liveCustomNames.add(name);
        }
        const ids = new Set<string>();
        const taken = new Map<string, string>();
        section.rewards.forEach((reward, index) => {
          if (ids.has(reward.id)) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: at(index, 'id'),
              message: 'Two rewards share an id.',
            });
          }
          ids.add(reward.id);
          if (!reward.whenLive && !reward.whenOffline) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: at(index, 'whenLive'),
              message: 'Let it work while live, offline or both.',
            });
          }
          // The rest only matters while the reward can actually be redeemed.
          if (!rewardActive(section, reward)) return;
          const names = rewardNames(reward);
          names.forEach((name, position) => {
            const path = position === 0 ? at(index, 'command') : at(index, 'aliases', position - 1);
            const owner = defaultNames.get(name);
            const actionLabel = modelActionNames.get(name);
            const problem =
              owner !== undefined
                ? owner === 'checkin'
                  ? `!${name} is the check-in command (Points page). Pick another name.`
                  : `!${name} is a default command (turn that off first).`
                : actionLabel !== undefined
                  ? `!${name} is the “${actionLabel}” model action’s command (Model page). Pick another name.`
                  : liveCustomNames.has(name)
                    ? `!${name} is a custom command. Switch that command off or pick another name.`
                    : frogNames.has(name)
                      ? `!${name} is a frog box command (Frogs page). Pick another name.`
                    : names.indexOf(name) !== position
                      ? `!${name} is listed twice.`
                      : taken.has(name) && taken.get(name) !== reward.id
                        ? `!${name} is used by two rewards.`
                        : null;
            if (problem) ctx.addIssue({ code: z.ZodIssueCode.custom, path, message: problem });
            if (!taken.has(name)) taken.set(name, reward.id);
          });
          if (reward.cost > 0 && !points.enabled) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: at(index, 'cost'),
              message: `Turn on Points to charge for !${reward.command}, or set the cost to 0.`,
            });
          }
        });
      }
      if (config.frogBox.enabled) {
        const liveCustomNames = new Set<string>();
        for (const command of config.commands) {
          if (!command.enabled) continue;
          for (const name of [command.name, ...command.aliases]) liveCustomNames.add(name);
        }
        const seen = new Set<string>();
        for (const key of FROG_COMMANDS) {
          const { command, aliases } = config.frogBox[key];
          [command, ...aliases].forEach((name, position) => {
            const actionLabel = modelActionNames.get(name);
            const rewardTitle = rewardTitles.get(name);
            const owner = defaultNames.get(name);
            const problem =
              owner !== undefined
                ? owner === 'checkin'
                  ? `!${name} is the check-in command (Points page). Pick another name.`
                  : `!${name} is a default command (turn that off first).`
                : actionLabel !== undefined
                  ? `!${name} is the “${actionLabel}” model action’s command (Model page). Pick another name.`
                  : rewardTitle !== undefined
                    ? `!${name} is the “${rewardTitle}” reward’s command (Rewards page). Pick another name.`
                    : liveCustomNames.has(name)
                      ? `!${name} is a custom command. Switch that command off or pick another name.`
                      : seen.has(name)
                        ? `!${name} is used twice.`
                        : null;
            if (problem) {
              ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path:
                  position === 0
                    ? ['frogBox', key, 'command']
                    : ['frogBox', key, 'aliases', position - 1],
                message: problem,
              });
            }
            seen.add(name);
          });
        }
      }
      config.blockedTerms.terms.forEach((term, index) => {
        if (term.regex && !isValidRegex(term.phrase)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['blockedTerms', 'terms', index, 'phrase'],
            message: `“${term.phrase}” isn’t a valid regex.`,
          });
        }
      });
    }),
);
export type TwitchChatConfig = z.infer<typeof twitchChatConfigSchema>;

/** Settings sections a dashboard page saves on its own. */
export const TWITCH_SECTIONS = [
  'channel',
  'commands',
  'defaults',
  'timers',
  'timerOptions',
  'keywords',
  'filters',
  'blockedTerms',
  'alerts',
  'alertOptions',
  'quotes',
  'songs',
  'fun',
  'integrations',
  'analytics',
  'points',
  'tts',
  'bonk',
  'checkIn',
  'modelActions',
  'deck',
  'rewards',
  'homepage',
  'streamAlerts',
  'frogBox',
] as const satisfies readonly (keyof TwitchChatConfig)[];
export type TwitchSection = (typeof TWITCH_SECTIONS)[number];

/**
 * Whether something of the channel's own answers to this name right now: a
 * custom command, a reward, a model action, a frog command or the check-in.
 * Defaults that `yield` don't.
 */
export function twitchNameTaken(
  config: Pick<
    TwitchChatConfig,
    'commands' | 'rewards' | 'modelActions' | 'frogBox' | 'checkIn' | 'defaults'
  >,
  name: string,
): boolean {
  return (
    twitchCheckInNamed(config, name) ||
    config.commands.some((c) => c.enabled && (c.name === name || c.aliases.includes(name))) ||
    rewardByCommand(config, name) !== null ||
    modelActionByCommand(config, name) !== null ||
    frogCommandByName(config, name) !== null
  );
}

/**
 * The names a default command answers to here, the main one first. They're
 * fixed, except the check-in's, which the channel picks on the Points page.
 */
export function twitchDefaultNames(
  doc: Pick<TwitchDefaultDoc, 'name' | 'aliases'> & { key: string },
  config: { checkIn: Pick<TwitchCheckInConfig, 'command' | 'aliases'> },
): [string, ...string[]] {
  return doc.key === 'checkin'
    ? [config.checkIn.command, ...config.checkIn.aliases]
    : [doc.name, ...(doc.aliases ?? [])];
}

/** Whether the check-in answers to this name right now. */
export function twitchCheckInNamed(
  config: Pick<TwitchChatConfig, 'checkIn' | 'defaults'>,
  name: string,
): boolean {
  const { enabled, command, aliases } = config.checkIn;
  return enabled && config.defaults.checkin.enabled && [command, ...aliases].includes(name);
}

/**
 * Whether a default command exists right now: Points commands need points on,
 * !tts needs TTS and its command on, the check-in needs check-ins on
 * (with or without points). (Whether it's switched on in `defaults` is
 * checked separately.)
 */
export function twitchDefaultAvailable(
  doc: Pick<TwitchDefaultDoc, 'group'> & { key?: string },
  config: {
    points: Pick<TwitchChatConfig['points'], 'enabled'>;
    tts: { enabled: boolean; command: { enabled: boolean } };
    bonk?: {
      enabled: boolean;
      command: { enabled: boolean };
      barrageCommand: { enabled: boolean };
    };
    checkIn?: { enabled: boolean };
    rewards?: { enabled: boolean; rewards: readonly { enabled: boolean }[] };
  },
): boolean {
  // Checked before the group: these are listed under Points but work without them.
  if (doc.key === 'checkin') return config.checkIn?.enabled === true;
  if (doc.key === 'rewards') {
    const rewards = config.rewards;
    return rewards?.enabled === true && rewards.rewards.some((reward) => reward.enabled);
  }
  if (doc.group === 'Points') return config.points.enabled;
  if (doc.group === 'TTS') return config.tts.enabled && config.tts.command.enabled;
  if (doc.group === 'Bonk') {
    const bonk = config.bonk;
    if (!bonk?.enabled) return false;
    return doc.key === 'barrage' ? bonk.barrageCommand.enabled : bonk.command.enabled;
  }
  return true;
}

// How the bot runs user regexes: only on V8's linear-time engine
// (planUserRegex). isValidRegex below stays a plain "does it compile" test so
// every saved config still loads; the bot just skips a pattern that engine
// can't run, and the dashboard warns about it (userRegexWarning).
export { NUKE_REGEX_OPTIONS, planUserRegex, userRegexWarning } from '../regexLinear';
export type { LinearRegex, UserRegexOptions, UserRegexPlan } from '../regexLinear';
export { foldCase } from '../regexCase';
export type { CaseFoldMode } from '../regexCase';

export function isValidRegex(source: string): boolean {
  try {
    new RegExp(source.replace(/^\/(.*)\/([a-z]*)$/, '$1'));
    return true;
  } catch {
    return false;
  }
}

// ── OAuth scopes ────────────────────────────────────────────────────────────

/** Scopes the bot's Twitch account grants when connected on the dashboard. */
export const TWITCH_BOT_SCOPES = [
  'user:read:chat',
  'user:write:chat',
  'user:bot',
  'user:read:moderated_channels',
  'user:manage:whispers',
  'moderator:manage:chat_messages',
  'moderator:manage:banned_users',
  'moderator:read:followers',
  'moderator:read:chatters',
  'moderator:manage:shoutouts',
  'clips:edit',
] as const;

/** Scopes the broadcaster grants for alerts and !settitle / !setgame. */
export const TWITCH_BROADCASTER_SCOPES = [
  'channel:manage:broadcast',
  'channel:read:subscriptions',
  'bits:read',
  'channel:read:hype_train',
  'channel:read:polls',
  'channel:read:predictions',
  'channel:read:charity',
  'channel:read:ads',
  'channel:read:redemptions',
] as const;

/**
 * Broadcaster scopes asked for on connect but not required: without them a
 * feature just says to reconnect (managing the TTS channel point reward).
 */
export const TWITCH_BROADCASTER_OPTIONAL_SCOPES = ['channel:manage:redemptions'] as const;

/**
 * Broadcaster scopes for the viewer rewards site, asked for on connect but not
 * required: who is a moderator or VIP (role pricing for web redeems) and who
 * is banned or timed out (the bot's check of web redemptions). Without them
 * web redeems cost everyone the base price, and the bot refunds web redeems
 * because it can't check bans.
 */
export const TWITCH_BROADCASTER_VIEWER_SITE_SCOPES = ['moderation:read', 'channel:read:vips'] as const;

/**
 * Broadcaster scope for Stream Alerts' Twitch goals (channel.goal.* and GET
 * /goals), asked for on connect but not required: without it the Stream
 * Alerts page says to reconnect. Kept out of TWITCH_BROADCASTER_OPTIONAL_SCOPES,
 * which the TTS page checks for its reward.
 */
export const TWITCH_BROADCASTER_GOAL_SCOPES = ['channel:read:goals'] as const;

/** Readable problems for the dashboard (the schema covers the rest). */
export function twitchChatConfigProblems(config: unknown): string[] {
  const parsed = twitchChatConfigSchema.safeParse(config);
  if (parsed.success) return [];
  const data = (config ?? {}) as Partial<TwitchChatConfig>;
  return parsed.error.issues.slice(0, 5).map((issue) => {
    const [section, index] = issue.path;
    if (section === 'commands' && typeof index === 'number') {
      const name = data.commands?.[index]?.name;
      return `Command ${name ? `!${name}` : `#${index + 1}`}: ${issue.message}`;
    }
    if (section === 'timers' && typeof index === 'number') {
      return `Timer “${data.timers?.[index]?.name ?? index + 1}”: ${issue.message}`;
    }
    if (section === 'keywords' && typeof index === 'number') {
      return `Keyword “${data.keywords?.[index]?.name ?? index + 1}”: ${issue.message}`;
    }
    if (section === 'modelActions' && index === 'actions' && typeof issue.path[2] === 'number') {
      const label = data.modelActions?.actions?.[issue.path[2]]?.label;
      return `Model action “${label || issue.path[2] + 1}”: ${issue.message}`;
    }
    if (section === 'deck' && index === 'buttons' && typeof issue.path[2] === 'number') {
      const label = data.deck?.buttons?.[issue.path[2]]?.label;
      return `Deck button “${label || issue.path[2] + 1}”: ${issue.message}`;
    }
    if (section === 'deck' && index === 'devices' && typeof issue.path[2] === 'number') {
      const name = data.deck?.devices?.[issue.path[2]]?.name;
      return `Device “${name || issue.path[2] + 1}”: ${issue.message}`;
    }
    if (section === 'rewards' && index === 'rewards' && typeof issue.path[2] === 'number') {
      const title = data.rewards?.rewards?.[issue.path[2]]?.title;
      return `Reward “${title || issue.path[2] + 1}”: ${issue.message}`;
    }
    if (section === 'streamAlerts' && index === 'alerts' && typeof issue.path[2] === 'number') {
      const name = data.streamAlerts?.alerts?.[issue.path[2]]?.name;
      return `Stream alert “${name || issue.path[2] + 1}”: ${issue.message}`;
    }
    if (section === 'frogBox') return `Frog box: ${issue.message}`;
    if (section === 'tts' && index === 'pet') return `Stream pet: ${issue.message}`;
    if (section === 'streamAlerts' && index === 'raidParty') {
      return `Raid party: ${issue.message}`;
    }
    return issue.message;
  });
}
