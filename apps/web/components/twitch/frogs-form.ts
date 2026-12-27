import {
  FROGS,
  FROG_COMMANDS,
  FROG_RARITIES,
  FROG_RARITY_LABELS,
  TWITCH_POINTS_MAX,
  frogOddsTotal,
  twitchChatConfigProblems,
  twitchChatConfigSchema,
  type FrogCommand,
  type FrogOdds,
  type FrogRarity,
  type TwitchChatConfig,
  type TwitchFrogBoxConfig,
} from '@refx/shared';

/**
 * Pure helpers for the Frogs page's settings: tidying before a save, what's
 * wrong with them (and on which tab), and the odds' running total.
 */

export type FrogBox = TwitchFrogBoxConfig;
export type FrogsTab = 'recent' | 'settings' | 'stream';

/** Tidy before checking and saving: names without "!", no repeated aliases. */
export function prepareFrogBox(section: FrogBox): FrogBox {
  const clean = (name: string) => name.trim().toLowerCase().replace(/^!+/, '');
  const next = { ...section };
  for (const key of FROG_COMMANDS) {
    const command = clean(section[key].command);
    const aliases = section[key].aliases.map(clean).filter((name) => name && name !== command);
    next[key] = { command, aliases: [...new Set(aliases)] };
  }
  return next;
}

export interface FrogOddsState {
  ok: boolean;
  text: string;
}

/** The running total, and plainly what's missing or too much. In whole tenths, like the check on saving. */
export function frogOddsState(odds: FrogOdds): FrogOddsState {
  const total = frogOddsTotal(odds);
  if (!Number.isFinite(total)) return { ok: false, text: 'Fill in all four. Use 0 for none.' };
  const off = Math.round((total - 100) * 10) / 10;
  if (off === 0) return { ok: true, text: 'Total: 100%.' };
  return {
    ok: false,
    text: `Total: ${total}%. That’s ${Math.abs(off)}% ${off < 0 ? 'missing' : 'too much'}: it has to be exactly 100%.`,
  };
}

/** "10 frogs, 6% each": how likely one particular frog of a rarity is. */
export function frogOddsEach(rarity: FrogRarity, percent: number): string {
  const count = FROGS.filter((frog) => frog.rarity === rarity && !frog.retired).length;
  const frogs = `${count} ${count === 1 ? 'frog' : 'frogs'}`;
  if (!Number.isFinite(percent) || count === 0) return frogs;
  return `${frogs}, ${Math.round((percent / count) * 100) / 100}% each`;
}

export interface FrogProblem {
  tab: FrogsTab;
  text: string;
}

const isWhole = (value: number, min: number, max: number) =>
  Number.isInteger(value) && value >= min && value <= max;

/** The number boxes: what each is called, its range, and the tab it's on. */
const NUMBERS = [
  ['cost', 'Price', 0, TWITCH_POINTS_MAX, 'settings'],
  ['cooldown', 'Wait between boxes', 0, 86_400, 'settings'],
  ['perStream', 'Boxes per stream', 0, 100, 'settings'],
  ['cardCooldown', 'Wait between cards', 0, 3_600, 'settings'],
  ['volume', 'Volume', 0, 100, 'stream'],
  ['size', 'Size', 50, 100, 'stream'],
  ['chatDelay', 'Chat’s wait', 0, 30, 'stream'],
] as const satisfies readonly (readonly [keyof FrogBox, string, number, number, FrogsTab])[];

/** A readable problem before the schema's own checks (empty boxes and such). */
export function frogBoxProblem(section: FrogBox): FrogProblem | null {
  for (const key of FROG_COMMANDS) {
    if (!section[key].command) return { tab: 'settings', text: 'Give all three commands a name.' };
  }
  for (const [key, label, min, max, tab] of NUMBERS) {
    if (!isWhole(section[key], min, max)) {
      return {
        tab,
        text: `${label}: use a whole number from ${min} to ${max.toLocaleString('en-US')}.`,
      };
    }
  }
  for (const rarity of FROG_RARITIES) {
    const percent = section.odds[rarity];
    if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
      return { tab: 'settings', text: `${FROG_RARITY_LABELS[rarity]} odds: use 0 to 100 percent.` };
    }
  }
  const odds = frogOddsState(section.odds);
  return odds.ok ? null : { tab: 'settings', text: odds.text };
}

/** What the settings' own check says about this section, by the part it's about. */
export type FrogIssues = Partial<Record<FrogCommand | 'odds' | 'other', string[]>>;

/**
 * Checked against the rest of the saved settings, so a name that another
 * command, reward or model action has is found as soon as it's typed (while
 * the frog box is on: switched off it claims no names).
 */
export function frogBoxIssues(config: TwitchChatConfig, section: FrogBox): FrogIssues {
  const parsed = twitchChatConfigSchema.safeParse({ ...config, frogBox: section });
  if (parsed.success) return {};
  const out: FrogIssues = {};
  for (const issue of parsed.error.issues) {
    const [top, part] = issue.path;
    if (top !== 'frogBox') continue;
    const key =
      part === 'odds' || FROG_COMMANDS.includes(part as FrogCommand)
        ? (part as FrogCommand | 'odds')
        : 'other';
    const messages = (out[key] ??= []);
    if (!messages.includes(issue.message)) messages.push(issue.message);
  }
  return out;
}

/** The names that are taken, in the settings' own words. */
export const frogNameIssues = (issues: FrogIssues): string[] => [
  ...new Set(FROG_COMMANDS.flatMap((key) => issues[key] ?? [])),
];

/** The first thing that keeps the page from saving, and where to look; null when it can save. */
export function frogSaveProblem(config: TwitchChatConfig, section: FrogBox): FrogProblem | null {
  const own = frogBoxProblem(section);
  if (own) return own;
  const issues = frogBoxIssues(config, section);
  const text = [...frogNameIssues(issues), ...(issues.odds ?? []), ...(issues.other ?? [])][0];
  if (text) return { tab: 'settings', text };
  // Something on another page: the whole config is checked on every save.
  const other = twitchChatConfigProblems({ ...config, frogBox: section })[0];
  return other ? { tab: 'settings', text: other } : null;
}
