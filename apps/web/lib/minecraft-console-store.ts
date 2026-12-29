import type { PrismaClient } from '@refx/database';
import {
  MC_LINE_KINDS,
  MC_LINE_MAX,
  type McConsoleAnswer,
  type McConsoleCommand,
  type McConsoleLine,
} from './minecraft-console';
import type { McStatus } from './minecraft-control';
import { applyTimeouts } from './minecraft-control-queue';
import { MC_REDIS_TIMEOUT_MS, McStateError, inTime } from './minecraft-control-state';
import { hasUnsafeText } from './minecraft-feed';

/**
 * The live console's lines, on their way from the game server to an admin's
 * browser. In Redis only: the last 500, until 10 minutes after the last look.
 *
 * Nothing of the log leaves the game server while nobody looks. A look is one
 * read by an admin (loadConsole), which sets mc:console:watching for 15
 * seconds; only then does the agent's sync ask for lines, and only then are
 * any stored.
 */

const LINES_KEY = 'mc:console:lines';
export const CONSOLE_WATCHING_KEY = 'mc:console:watching';

const LOOK_SECONDS = 15;
const KEEP_SECONDS = 10 * 60;
export const CONSOLE_KEEP_LINES = 500;
const PART_LINES = 100;
const COMMANDS_SHOWN = 10;
const COMMANDS_TIMEOUT_MS = 5_000;

export interface ConsoleStore {
  eval(script: string, numKeys: number, ...args: (string | number)[]): Promise<unknown>;
}

// ── From the agent ──────────────────────────────────────────────────────────

const HALF_EMOJI = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
const isTime = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0 && (value as number) <= 8.64e15;

function readLine(value: unknown): McConsoleLine | null {
  const line = value as Partial<Record<keyof McConsoleLine, unknown>> | null | undefined;
  if (!line || !isTime(line.n) || line.n === 0 || !isTime(line.t)) return null;
  if (typeof line.s !== 'string') return null;
  // Cut first, so half an emoji at the end goes too.
  const s = line.s.slice(0, MC_LINE_MAX).replace(HALF_EMOJI, '');
  if (!s.trim() || hasUnsafeText(s) || /[\u2028\u2029]/.test(s)) return null;
  return { n: line.n, t: line.t, k: MC_LINE_KINDS.find((kind) => kind === line.k) ?? 'info', s };
}

/**
 * The request's `log` part as the lines to store, oldest first, or null when
 * it can't be used. Bad lines are left out one by one.
 */
export function readLog(value: unknown): McConsoleLine[] | null {
  const part = value as { lines?: unknown; gap?: unknown } | null | undefined;
  if (!Array.isArray(part?.lines)) return null;
  const lines = part.lines
    .flatMap((entry: unknown) => readLine(entry) ?? [])
    .sort((a, b) => a.n - b.n)
    .slice(0, PART_LINES);
  if (part.gap === true && lines[0]) lines[0].gap = true;
  return lines;
}

/**
 * Stores the lines newer than the last one there and says which is the last
 * now, in one step, so two syncs can't mix. False while nobody looks. The
 * lines go 10 minutes after the last look, not after the last line.
 */
const APPEND_LUA = `
local left = redis.call('TTL', KEYS[2])
if left < 0 then return false end
local last = redis.call('ZRANGE', KEYS[1], -1, -1, 'WITHSCORES')[2] or '0'
local added = false
for i = 4, #ARGV, 2 do
  if tonumber(ARGV[i]) > tonumber(last) then
    redis.call('ZADD', KEYS[1], ARGV[i], ARGV[i + 1])
    last = ARGV[i]
    added = true
  end
end
if added then
  redis.call('ZREMRANGEBYRANK', KEYS[1], 0, -(tonumber(ARGV[1]) + 1))
  redis.call('EXPIRE', KEYS[1], tonumber(ARGV[2]) - tonumber(ARGV[3]) + left)
end
return last
`;

/** The last complaint logged, so Redis trouble is one line and not one every second. */
let lastTrouble = '';
function logTrouble(error: unknown): void {
  // Only the name: Redis puts the command, and so the lines, in its message.
  const text = error instanceof Error ? error.name : 'unknown error';
  if (text === lastTrouble) return;
  lastTrouble = text;
  console.error(`[minecraft console] lines not stored: ${text}`);
}

/**
 * The answer's `console` part: which line is the last one stored, or null when
 * nobody looks. Runs after the sync itself and never throws. When Redis can't
 * say, it's null too: the agent then sends the lines later, while a made-up 0
 * would send everything again.
 */
export async function answerConsole(
  lines: readonly McConsoleLine[] | null,
  store: ConsoleStore,
): Promise<{ after: number } | null> {
  try {
    const last = await inTime(
      store.eval(
        APPEND_LUA,
        2,
        LINES_KEY,
        CONSOLE_WATCHING_KEY,
        CONSOLE_KEEP_LINES,
        KEEP_SECONDS,
        LOOK_SECONDS,
        ...(lines ?? []).flatMap((line) => [line.n, JSON.stringify(line)]),
      ),
      MC_REDIS_TIMEOUT_MS,
      () => new McStateError(),
    );
    lastTrouble = '';
    const after = typeof last === 'string' ? Number(last) : Number.NaN;
    return Number.isSafeInteger(after) ? { after } : null;
  } catch (error) {
    logTrouble(error);
    return null;
  }
}

// ── To an admin ─────────────────────────────────────────────────────────────

/** Says that somebody looks, and reads what is newer than `after`, in one step. */
const READ_LUA = `
redis.call('SET', KEYS[2], '1', 'EX', ARGV[2])
redis.call('EXPIRE', KEYS[1], ARGV[3])
return {
  redis.call('ZRANGEBYSCORE', KEYS[1], '(' .. ARGV[1], '+inf'),
  redis.call('ZCOUNT', KEYS[1], '-inf', ARGV[1])
}
`;

/** This person's own last console commands, newest first: the history leaves them out. */
async function readOwnCommands(
  db: PrismaClient,
  guildId: string,
  userId: string,
  now: number,
): Promise<McConsoleCommand[]> {
  await applyTimeouts(db, guildId, now);
  const rows = await db.minecraftCommand.findMany({
    where: { guildId, userId, action: 'console' },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: COMMANDS_SHOWN,
    select: { id: true, status: true, message: true },
  });
  return rows.map(({ id, status, message }) => ({ id, status: status as McStatus, message }));
}

/**
 * One look at the console. Only for somebody already known to be an admin of
 * the game server: nothing here checks that. Throws McStateError when Redis
 * doesn't answer.
 */
export async function loadConsole(deps: {
  db: PrismaClient;
  store: ConsoleStore;
  guildId: string;
  userId: string;
  after: number;
  now?: () => number;
}): Promise<McConsoleAnswer> {
  const { db, store, guildId, userId, after } = deps;
  const now = (deps.now ?? Date.now)();
  const [found, commands] = await Promise.all([
    inTime(
      store.eval(
        READ_LUA,
        2,
        LINES_KEY,
        CONSOLE_WATCHING_KEY,
        after,
        LOOK_SECONDS,
        KEEP_SECONDS,
      ) as Promise<[string[], number]>,
      MC_REDIS_TIMEOUT_MS,
      () => new McStateError(),
    ).catch((error: unknown) => {
      throw error instanceof McStateError ? error : new McStateError(error);
    }),
    inTime(
      readOwnCommands(db, guildId, userId, now),
      COMMANDS_TIMEOUT_MS,
      () => new Error('commands took too long'),
    ).catch((error: unknown): null => {
      console.error(
        '[minecraft console] commands not read',
        error instanceof Error ? error.name : 'unknown error',
      );
      return null;
    }),
  ]);
  const [newer, older] = found;
  // Only this file writes them, after checking every field.
  const lines = newer.map((raw) => JSON.parse(raw) as McConsoleLine);
  return {
    lines,
    last: lines.at(-1)?.n ?? after,
    gap: after > 0 && lines.length > 0 && older === 0,
    commands,
  };
}
