import type { PublicCommand, PublicSection } from '../../../lib/twitch-public-commands';

/** What the froggo commands page works out from the listed commands. Pure. */

/** The check-in's key: its name is the channel's own choice, so it's found by this. */
export const CHECK_IN_KEY = 'default:checkin';

/** The ones most viewers want first, by name; shown when the channel has enough of them. */
const START_NAMES = [CHECK_IN_KEY, 'points', '8ball', 'bonk', 'tts', 'sr', 'followage'];
const START_MINIMUM = 4;

export const START_ID = 'start';
export const ALL_ID = 'all';

export function startSection(sections: PublicSection[]): PublicSection | null {
  const all = sections.flatMap((s) => s.commands);
  const picked = START_NAMES.flatMap(
    (name) => all.find((c) => c.name === name || c.key === name) ?? [],
  );
  const reward = sections.find((s) => s.id === 'rewards')?.commands[0];
  if (reward) picked.splice(Math.min(3, picked.length), 0, reward);
  return picked.length >= START_MINIMUM
    ? { id: START_ID, title: 'Start here', commands: picked }
    : null;
}

/** Name and alias, lower-cased, to the command chat would run (the first listed wins). */
export function byWord(sections: PublicSection[]): Map<string, PublicCommand> {
  const map = new Map<string, PublicCommand>();
  for (const command of sections.flatMap((s) => s.commands)) {
    for (const word of [command.name, ...command.aliases]) {
      if (!map.has(word.toLowerCase())) map.set(word.toLowerCase(), command);
    }
  }
  return map;
}

export function matches(command: PublicCommand, needle: string): boolean {
  if (!needle) return true;
  return [
    command.name,
    ...command.aliases,
    ...command.parts.map((p) => (p.kind === 'text' ? p.text : p.label)),
  ]
    .join(' ')
    .toLowerCase()
    .includes(needle);
}

/**
 * The price a reward, model action or frog box carries among its notes ("250 Ribbits"),
 * taken out of them so it can be shown with the coin. No other command has one.
 */
export function priceAndNotes(
  command: PublicCommand,
  currency: string,
): { cost: string | null; notes: string[] } {
  if (!/^(reward|model|frog):/.test(command.key)) return { cost: null, notes: command.notes };
  const suffix = ` ${currency}`;
  const price = command.notes.find(
    (n) => n.endsWith(suffix) && /^[\d,]+$/.test(n.slice(0, -suffix.length)),
  );
  return price
    ? { cost: price.slice(0, -suffix.length), notes: command.notes.filter((n) => n !== price) }
    : { cost: null, notes: command.notes };
}

/** "Anyone can use it." and the like. */
export function whoLine(permission: string | null): string {
  if (!permission) return 'Anyone can use it.';
  if (permission === 'Broadcaster only') return 'Only the broadcaster can use it.';
  return `For ${permission.toLowerCase() === 'vips' ? 'VIPs' : permission.toLowerCase()}.`;
}
