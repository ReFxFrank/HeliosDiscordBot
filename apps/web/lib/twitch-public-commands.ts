import {
  TWITCH_DEFAULTS,
  TWITCH_PERMISSION_LABELS,
  modelActionCommandActive,
  rewardActive,
  twitchDefaultAvailable,
  twitchDefaultNames,
  twitchNameTaken,
  twitchPermissionRank,
  type FrogCommand,
  type TwitchChatConfig,
  type TwitchPermission,
} from '@refx/shared';
import { previewResponse, type PreviewPart } from './twitch-command-preview';

/**
 * What the public commands page (/commands/<guild>) lists: the channel's own
 * commands, then the built-ins that are switched on, grouped. Hidden and
 * disabled commands are left out; responses are previews (see previewResponse).
 */

export interface PublicCommand {
  key: string;
  name: string;
  aliases: string[];
  /** Arguments, e.g. "<title>" ('' when none). */
  usage: string;
  /** "Moderators", "Subscribers"…; null when everyone can use it. */
  permission: string | null;
  /** Moderators or the broadcaster only. */
  staff: boolean;
  /** What it does: a built-in's description, or a custom response preview. */
  parts: PreviewPart[];
  /** "Live only", "30s cooldown"… */
  notes: string[];
}

export interface PublicSection {
  id: string;
  title: string;
  commands: PublicCommand[];
}

/** Built-in groups in the order they're listed; staff tools go last. */
const GROUPS: { group: (typeof TWITCH_DEFAULTS)[number]['group']; title: string }[] = [
  { group: 'Information', title: 'Stream info' },
  { group: 'Users', title: 'Viewers' },
  { group: 'Fun', title: 'Fun' },
  { group: 'Points', title: 'Points' },
  { group: 'Songs', title: 'Song requests' },
  { group: 'TTS', title: 'Text to speech' },
  { group: 'Bonk', title: 'Bonk' },
  { group: 'Management', title: 'Moderation' },
];

/** Shown on a command when it's worth knowing (the 5 s default isn't). */
const COOLDOWN_NOTE_SECONDS = 10;

function cooldownNote(seconds: number): string | null {
  if (seconds < COOLDOWN_NOTE_SECONDS) return null;
  if (seconds < 120) return `${seconds}s cooldown`;
  const minutes = Math.round(seconds / 60);
  return minutes < 120 ? `${minutes}m cooldown` : `${Math.round(minutes / 60)}h cooldown`;
}

function permission(level: TwitchPermission): Pick<PublicCommand, 'permission' | 'staff'> {
  return {
    permission: level === 'everyone' ? null : TWITCH_PERMISSION_LABELS[level],
    staff: level === 'moderator' || level === 'broadcaster',
  };
}

/** The stricter of two levels (a command gated twice needs both). */
function stricter(a: TwitchPermission, b: TwitchPermission): TwitchPermission {
  return twitchPermissionRank(a) >= twitchPermissionRank(b) ? a : b;
}

/** `minecraft`: whether !minecraft answers here (only in the homepage channel). */
export function buildSections(
  config: TwitchChatConfig,
  now = Date.now(),
  { minecraft = false }: { minecraft?: boolean } = {},
): PublicSection[] {
  const custom: PublicCommand[] = config.commands
    // An expired command stays "enabled" until someone runs it (the bot then
    // disables or deletes it), but it no longer works: leave it off.
    .filter((c) => c.enabled && !c.hidden && !(c.expiresAt && Date.parse(c.expiresAt) <= now))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((c) => ({
      key: `custom:${c.id}`,
      name: c.name,
      aliases: c.aliases,
      usage: '',
      ...permission(c.permission),
      parts: previewResponse(c.response),
      notes: [
        !c.whenLive ? 'Offline only' : !c.whenOffline ? 'Live only' : null,
        // The shared cooldown; the per-viewer one (15 s by default) is noise here.
        cooldownNote(c.cooldown),
      ].filter((n): n is string => Boolean(n)),
    }));

  const sections: PublicSection[] = [];
  if (custom.length > 0) {
    sections.push({ id: 'channel', title: 'Channel commands', commands: custom });
  }
  for (const { group, title } of GROUPS) {
    const commands: PublicCommand[] = TWITCH_DEFAULTS.filter(
      (doc) =>
        doc.group === group &&
        config.defaults[doc.key].enabled &&
        twitchDefaultAvailable(doc, config) &&
        (doc.key !== 'minecraft' || minecraft) &&
        !('yields' in doc && twitchNameTaken(config, doc.name)) &&
        // Song commands do nothing while song requests are off.
        (doc.group !== 'Songs' || config.songs.enabled),
    ).map((doc) => {
      const setting = config.defaults[doc.key];
      const [name, ...aliases] = twitchDefaultNames(doc, config);
      // !sr also checks who may request songs (the Song Requests page).
      const level =
        doc.key === 'sr'
          ? stricter(setting.permission, config.songs.permission)
          : setting.permission;
      return {
        key: `default:${doc.key}`,
        name,
        aliases: aliases.filter((alias) => !('yields' in doc && twitchNameTaken(config, alias))),
        usage: 'usage' in doc ? doc.usage : '',
        ...permission(level),
        parts: [{ kind: 'text', text: doc.desc }],
        notes: [cooldownNote(setting.cooldown)].filter((n): n is string => Boolean(n)),
      };
    });
    if (commands.length > 0) sections.push({ id: group.toLowerCase(), title, commands });
    // Rewards (paid with points) right after the points commands.
    if (group === 'Points') {
      const rewards = rewardCommands(config);
      if (rewards.length > 0) sections.push({ id: 'rewards', title: 'Rewards', commands: rewards });
      const frogs = frogCommands(config);
      if (frogs.length > 0) sections.push({ id: 'frogs', title: 'Frog box', commands: frogs });
    }
    // Model actions' commands go right after Bonk's (both play on the streamer's model).
    if (group === 'Bonk') {
      const model = modelCommands(config);
      if (model.length > 0) sections.push({ id: 'model', title: 'Model', commands: model });
    }
  }
  return sections;
}

/** The model actions' chat commands that answer right now, by name. */
function modelCommands(config: TwitchChatConfig): PublicCommand[] {
  const section = config.modelActions;
  const currency = config.points.name.trim() || 'points';
  return section.actions
    .filter((action) => modelActionCommandActive(section, action))
    .sort((a, b) => a.command.name.localeCompare(b.command.name))
    .map((action) => {
      const cooldown = cooldownNote(action.command.userCooldown);
      return {
        key: `model:${action.id}`,
        name: action.command.name,
        aliases: [],
        usage: '',
        ...permission(action.command.permission),
        parts: [{ kind: 'text', text: `Plays “${action.label}” on the streamer’s model.` }],
        notes: [
          action.command.cost > 0 && config.points.enabled
            ? `${action.command.cost.toLocaleString('en-US')} ${currency}`
            : null,
          section.liveOnly ? 'Live only' : null,
          // Mods skip it, like Bonk's.
          cooldown ? `${cooldown} per viewer` : null,
        ].filter((n): n is string => Boolean(n)),
      };
    });
}

/** The frog box's three commands under the names they have now; nothing while it's off. */
function frogCommands(config: TwitchChatConfig): PublicCommand[] {
  const { frogBox, points } = config;
  if (!frogBox.enabled) return [];
  const currency = points.name.trim() || 'points';
  const box = frogBox.open.command;
  const row = (
    key: FrogCommand,
    usage: string,
    level: TwitchPermission,
    text: string,
    notes: (string | null)[],
  ): PublicCommand => ({
    key: `frog:${key}`,
    name: frogBox[key].command,
    aliases: [...frogBox[key].aliases],
    usage,
    ...permission(level),
    parts: [{ kind: 'text', text }],
    notes: notes.filter((n): n is string => Boolean(n)),
  });
  const perViewer = (seconds: number) => {
    const note = cooldownNote(seconds);
    return note ? `${note} per viewer` : null;
  };
  return [
    row(
      'open',
      '[odds]',
      frogBox.permission,
      `Open a mystery box and keep the frog inside, or ask for the odds. Mods: !${box} clear | give | remove.`,
      [
        // As the bot decides it: a box that costs points is closed while Points are off.
        frogBox.cost === 0
          ? 'Free'
          : points.enabled
            ? `${frogBox.cost.toLocaleString('en-US')} ${currency}`
            : 'Closed right now',
        frogBox.liveOnly ? 'Live only' : null,
        perViewer(frogBox.cooldown),
        frogBox.perStream > 0
          ? `${frogBox.perStream.toLocaleString('en-US')} per viewer per stream`
          : null,
      ],
    ),
    row('collection', '', 'everyone', 'Show your frog collection on stream.', [
      perViewer(frogBox.cardCooldown),
    ]),
    row(
      'show',
      '<number>',
      'everyone',
      `Show one of your frogs on stream, like !${frogBox.show.command} 7.`,
      [perViewer(frogBox.cardCooldown)],
    ),
  ];
}

/** The rewards viewers can redeem right now, in the order they're listed. */
function rewardCommands(config: TwitchChatConfig): PublicCommand[] {
  const section = config.rewards;
  const currency = config.points.name.trim() || 'points';
  return section.rewards
    .filter((reward) => rewardActive(section, reward))
    .map((reward) => {
      const cooldown = cooldownNote(reward.cooldown);
      const perViewer = cooldownNote(reward.userCooldown);
      return {
        key: `reward:${reward.id}`,
        name: reward.command,
        aliases: [...reward.aliases],
        usage:
          reward.input === 'none'
            ? ''
            : `${reward.input === 'optional' ? '[' : '<'}${reward.inputHint || 'text'}${reward.input === 'optional' ? ']' : '>'}`,
        ...permission('everyone'),
        parts: [{ kind: 'text', text: reward.description || `Redeem “${reward.title}”.` }],
        notes: [
          reward.cost > 0 ? `${reward.cost.toLocaleString('en-US')} ${currency}` : 'Free',
          !reward.whenLive ? 'Offline only' : !reward.whenOffline ? 'Live only' : null,
          cooldown,
          perViewer ? `${perViewer} per viewer` : null,
          reward.perStream > 0 ? `${reward.perStream.toLocaleString('en-US')} per stream` : null,
          reward.perUserPerStream > 0
            ? `${reward.perUserPerStream.toLocaleString('en-US')} per viewer per stream`
            : null,
        ].filter((n): n is string => Boolean(n)),
      };
    });
}
