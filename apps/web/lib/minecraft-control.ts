import { MC_FRESH_MS } from '@refx/shared';
import { z } from 'zod';
import { hasUnsafeText } from './minecraft-feed';
import { normalizeMinecraftUuid } from './minecraft-heads';

/**
 * Minecraft server control: what the dashboard page, its server actions and
 * the agent's endpoint (/api/mc-agent/v1/sync) all agree on. Pure, so the page
 * can import it too.
 *
 * The website never talks to the game server. A small agent there calls out to
 * the website, fetches the NAME of an action with checked values, and runs it
 * from its own fixed list. There is no free-text console, and none may be
 * added.
 */

export const MC_ACTIONS = [
  'announce',
  'kick',
  'mute',
  'unmute',
  'backup',
  'ban',
  'unban',
  'restart',
  'stop',
  'cancel',
  'start',
] as const;
export type McAction = (typeof MC_ACTIONS)[number];

/** Only one of these at a time. */
export const MC_LONG_ACTIONS = ['backup', 'restart', 'stop', 'start'] as const;
export const isLongAction = (action: string): boolean =>
  (MC_LONG_ACTIONS as readonly string[]).includes(action);

/** Owners and MC_ADMIN_IDS only; the rest are for everyone with Manage Server. */
const ADMIN_ACTIONS = new Set<McAction>(['ban', 'unban', 'restart', 'stop', 'cancel', 'start']);
export const isAdminAction = (action: McAction): boolean => ADMIN_ACTIONS.has(action);

export const MC_STATUSES = [
  'queued',
  'sent',
  'running',
  'done',
  'failed',
  'refused',
  'expired',
  'unknown',
] as const;
export type McStatus = (typeof MC_STATUSES)[number];
/** Not finished yet. */
export const MC_OPEN_STATUSES = ['queued', 'sent', 'running'] as const satisfies McStatus[];
/** Our own guess after a silence: any later word from the agent replaces it. */
export const MC_PROVISIONAL_STATUSES = ['expired', 'unknown'] as const satisfies McStatus[];

// ── Times (all by the website's clock) ──────────────────────────────────────

/** How long the agent has to accept a command. It never starts one late. */
export const MC_ACCEPT_MS = 60_000;
/** A running command nobody has heard of for this long. */
export const MC_SILENT_MS = 15 * 60_000;
/** A snapshot older than MC_FRESH_MS says nothing about now: every button is off. */
export { MC_FRESH_MS };
/** Commands are kept this long. */
export const MC_KEEP_MS = 90 * 24 * 60 * 60_000;
export const MC_HISTORY = 20;

// ── Text ────────────────────────────────────────────────────────────────────

export const MC_ANNOUNCE_MAX = 200;
export const MC_REASON_MAX = 120;
export const MC_MESSAGE_MAX = 200;
export const MC_BY_NAME_MAX = 32;
export const MC_MUTE_MINUTES = [5, 15, 60, 1440] as const;
export const MC_DELAY_MINUTES = [0, 1, 5, 10] as const;

/** Half of an emoji: Postgres refuses it, so it must never get that far. */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const LINE_SEPARATOR = /[\u2028\u2029]/;
/** "@a" and friends: Minecraft would put player or creature names there. */
const SELECTOR = /@[a-z]/i;

/** Why a message can't be said in the game, in words, or null when it can. */
export function gameTextProblem(text: string): string | null {
  if (SELECTOR.test(text)) {
    return 'Leave out @ before a letter: Minecraft swaps it for player names.';
  }
  if (hasUnsafeText(text) || LINE_SEPARATOR.test(text) || LONE_SURROGATE.test(text)) {
    return 'Keep it on one line, without § or hidden characters.';
  }
  return null;
}

/** The Discord user's name as the game server gets it: whatever the rules above refuse is taken out. */
export function cleanByName(name: string | null | undefined): string {
  const kept = Array.from(name ?? '')
    .filter(
      (char) => !hasUnsafeText(char) && !LINE_SEPARATOR.test(char) && !LONE_SURROGATE.test(char),
    )
    .join('')
    .replace(/@+(?=[a-z])/gi, '')
    .trim();
  let short = '';
  for (const char of kept) {
    if (short.length + char.length > MC_BY_NAME_MAX) break;
    short += char;
  }
  return short.trim() || 'an admin';
}

const NAME = /^[A-Za-z0-9_]{1,16}$/;
const gameText = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min, 'Write something first.')
    .max(max, `Keep it to ${max} characters.`)
    .superRefine((text, ctx) => {
      const problem = gameTextProblem(text);
      if (problem) ctx.addIssue({ code: z.ZodIssueCode.custom, message: problem });
    });
const playerUuid = z.string().transform((value, ctx) => {
  const uuid = normalizeMinecraftUuid(value);
  if (!uuid) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Pick a player from the list.' });
  return uuid ?? '';
});
const commandId = z
  .string()
  .uuid()
  .transform((id) => id.toLowerCase());
const epochMs = z.number().int().min(0).max(8_640_000_000_000_000);
const oneOf = <T extends number>(list: readonly T[]) =>
  z.number().refine((value): value is T => (list as readonly number[]).includes(value));

const power = {
  id: commandId,
  delayMinutes: oneOf(MC_DELAY_MINUTES),
  /** Required on purpose: nobody restarts under players by leaving it out. */
  playersOk: z.boolean(),
  /** From the snapshot the dialog was opened with. */
  stateSince: epochMs,
};

/** What the page sends. `id` is made when the dialog opens and is the same on every retry. */
export const mcRequestSchema = z.discriminatedUnion('action', [
  z
    .object({ action: z.literal('announce'), id: commandId, text: gameText(1, MC_ANNOUNCE_MAX) })
    .strict(),
  z
    .object({
      action: z.literal('kick'),
      id: commandId,
      uuid: playerUuid,
      reason: gameText(0, MC_REASON_MAX),
    })
    .strict(),
  z
    .object({
      action: z.literal('mute'),
      id: commandId,
      uuid: playerUuid,
      minutes: oneOf(MC_MUTE_MINUTES),
    })
    .strict(),
  z.object({ action: z.literal('unmute'), id: commandId, uuid: playerUuid }).strict(),
  z.object({ action: z.literal('backup'), id: commandId }).strict(),
  z
    .object({
      action: z.literal('ban'),
      id: commandId,
      uuid: playerUuid,
      reason: gameText(1, MC_REASON_MAX),
    })
    .strict(),
  z
    .object({
      action: z.literal('unban'),
      id: commandId,
      name: z.string().regex(NAME, 'A Minecraft name is up to 16 letters, numbers or _.'),
    })
    .strict(),
  z.object({ action: z.literal('restart'), ...power }).strict(),
  z.object({ action: z.literal('stop'), ...power }).strict(),
  z.object({ action: z.literal('cancel'), id: commandId, commandId }).strict(),
  z.object({ action: z.literal('start'), id: commandId }).strict(),
]);
export type McRequest = z.output<typeof mcRequestSchema>;
/** The same, as the page writes it. */
export type McRequestInput = z.input<typeof mcRequestSchema>;

/** A command's values, as they are stored and sent. */
export type McArgs = Record<string, string | number | boolean>;

// ── What the agent says ─────────────────────────────────────────────────────

export const MC_SERVER_STATES = ['running', 'starting', 'stopping', 'stopped', 'unknown'] as const;
export type McServerState = (typeof MC_SERVER_STATES)[number];

const orNull = <T extends z.ZodTypeAny>(schema: T) =>
  schema.nullish().transform((value: z.output<T> | null | undefined) => value ?? null);
const amount = (max: number) => orNull(z.number().finite().min(0).max(max));

/** The agent's `server` part. Unknown extra fields are ignored. */
export const mcServerSchema = z.object({
  state: z.enum(MC_SERVER_STATES),
  stateSince: epochMs,
  tps: amount(1_000),
  mspt: amount(10_000_000),
  maxPlayers: z.number().int().min(0).max(100_000),
  players: z
    .array(
      z.object({
        uuid: z.string().transform((value, ctx) => {
          const uuid = normalizeMinecraftUuid(value);
          if (!uuid) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'not a player uuid' });
          return uuid ?? '';
        }),
        name: z.string().regex(NAME),
      }),
    )
    .max(1_000),
  memoryGb: amount(100_000),
  diskFreeGb: amount(100_000_000),
  lastBackup: orNull(z.object({ at: epochMs, ok: z.boolean(), sizeMb: amount(1_000_000_000) })),
});
export type McServer = z.output<typeof mcServerSchema>;

export const MC_JOB_STEPS = ['countdown', 'saving', 'stopping', 'starting', 'backing_up'] as const;
/** The agent's `job` part: the one long action in progress, or null. */
export const mcJobSchema = z
  .object({
    commandId: orNull(commandId),
    action: z.enum(MC_LONG_ACTIONS),
    step: z.enum(MC_JOB_STEPS),
    endsInMs: orNull(
      z
        .number()
        .finite()
        .min(0)
        .max(24 * 60 * 60_000),
    ),
  })
  .nullable();
export type McJob = NonNullable<z.output<typeof mcJobSchema>>;

export const mcCapabilitiesSchema = z.array(z.string().max(40)).max(100);

/** The last good report, with when it ARRIVED. */
export interface McSnapshot {
  at: number;
  capabilities: McAction[];
  server: McServer;
  job: McJob | null;
}

export const isFresh = (snapshot: McSnapshot | null, now: number): snapshot is McSnapshot =>
  snapshot !== null && now - snapshot.at <= MC_FRESH_MS;

/** The dashboard's restart or stop that can still be called off, or null. */
export function cancellable(snapshot: McSnapshot): string | null {
  const { job } = snapshot;
  return job?.commandId && job.step === 'countdown' && job.action !== 'backup'
    ? job.commandId
    : null;
}

// ── What the page shows ─────────────────────────────────────────────────────

export interface McHistoryItem {
  id: string;
  action: McAction;
  args: McArgs;
  by: string;
  status: McStatus;
  message: string | null;
  at: number;
}

/**
 * - live: a fresh snapshot.
 * - garbled: the agent is calling, but its last report couldn't be used.
 * - offline: no contact for over 30 seconds.
 * - never: no agent has ever called.
 * - unreadable: Redis isn't answering.
 */
export type McLink = 'live' | 'garbled' | 'offline' | 'never' | 'unreadable';

export interface McView {
  /** The website's clock, to count down by. */
  now: number;
  link: McLink;
  lastSeenAt: number | null;
  /** Only while offline: what the public status page last knew. */
  publicStatus: 'online' | 'offline' | null;
  /** The last report, also when it's old (`link` says so). */
  snapshot: McSnapshot | null;
  /** Null when it can't be read. */
  history: McHistoryItem[] | null;
}

export type McRefusal =
  | 'signin'
  | 'forbidden'
  | 'rate_limited'
  | 'invalid'
  | 'offline'
  | 'unsupported'
  | 'player_gone'
  | 'changed'
  | 'busy'
  | 'limit'
  | 'id_used'
  | 'not_now'
  | 'error';

export type McActionResult =
  { ok: true; id: string; status: McStatus } | { ok: false; reason: McRefusal; message: string };

export const MC_UNKNOWN_TEXT = 'We don’t know if this happened. Check the server.';
