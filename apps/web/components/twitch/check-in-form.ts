import {
  TWITCH_CHECKIN_COMMAND_DEFAULT,
  TWITCH_CHECKIN_MAX_STREAK_CAP,
  TWITCH_POINTS_MAX,
  twitchChatConfigProblems,
  twitchCommandName,
  type TwitchChatConfig,
  type TwitchCheckInConfig,
} from '@refx/shared';

/** Pure helpers for the Points page's check-in card. */

const tidyName = (name: string) => name.trim().toLowerCase().replace(/^!+/, '');

/** Tidy before checking and saving: names without "!", in lower case, none twice. */
export function prepareCheckIn(checkIn: TwitchCheckInConfig): TwitchCheckInConfig {
  const command = tidyName(checkIn.command);
  return {
    ...checkIn,
    command,
    aliases: [...new Set(checkIn.aliases.map(tidyName))].filter((name) => name && name !== command),
  };
}

/** Every name the check-in would answer to as edited. */
export function checkInNames(checkIn: TwitchCheckInConfig): string[] {
  const { command, aliases } = prepareCheckIn(checkIn);
  return [command, ...aliases].filter(Boolean);
}

/** The command's name for sentences ("Types !ribbit"), also while the box is empty. */
export function checkInShownName(checkIn: TwitchCheckInConfig): string {
  return tidyName(checkIn.command) || TWITCH_CHECKIN_COMMAND_DEFAULT;
}

/** What's wrong with the names on their own, or null. */
export function checkInNameProblem(checkIn: TwitchCheckInConfig): string | null {
  const { command, aliases } = prepareCheckIn(checkIn);
  if (!command) return 'Give the check-in a chat command.';
  const bad = [command, ...aliases].find((name) => !twitchCommandName.safeParse(name).success);
  if (bad !== undefined) {
    return `Check-in command: “${bad}” can’t be used. Use letters, numbers and _ (up to 30).`;
  }
  return aliases.length > 5 ? 'Check-in command: five other names at most.' : null;
}

/** A readable problem before the schema's generic ones. */
export function checkInProblem(c: TwitchCheckInConfig): string | null {
  const name = checkInNameProblem(c);
  if (name) return name;
  const checks: [label: string, value: number, min: number, max: number][] = [
    ['Check-in reward', c.reward, 0, TWITCH_POINTS_MAX],
    ['Streak bonus', c.streakBonus, 0, TWITCH_POINTS_MAX],
    ['Most streams that add the bonus', c.streakCap, 1, TWITCH_CHECKIN_MAX_STREAK_CAP],
    ['Check-in volume', c.volume, 0, 100],
  ];
  for (const [label, value, min, max] of checks) {
    if (!Number.isFinite(value) || !Number.isInteger(value))
      return `${label}: enter a whole number.`;
    if (value < min || value > max) {
      return `${label}: use ${min.toLocaleString('en-US')} to ${max.toLocaleString('en-US')}.`;
    }
  }
  return null;
}

/**
 * Why the name can't be used with the rest of the settings (a reward, a model
 * action or one of the bot's own commands has it), or null. Custom commands
 * are left out: the card offers to switch those off instead.
 */
export function checkInTakenProblem(config: TwitchChatConfig): string | null {
  const problem = twitchChatConfigProblems(config).find(
    (text) => text.includes('check-in command') && !text.startsWith('Command '),
  );
  if (!problem) return null;
  // Rewards and model actions report it from their side; here it's this name to change.
  const other = /^(Reward|Model action) (“.*”): (!\S+) is the check-in command/.exec(problem);
  return other
    ? `${other[3]} is already used by the ${other[1]?.toLowerCase()} ${other[2]}, so the check-in command needs another name.`
    : problem.replace(' (Points page)', '');
}
