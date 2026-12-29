import { createHash, timingSafeEqual } from 'node:crypto';
import type { PrismaClient } from '@refx/database';
import { z } from 'zod';
import { readLimitedBody } from './limited-body';
import type { McConsoleLine } from './minecraft-console';
import { answerConsole, readLog, type ConsoleStore } from './minecraft-console-store';
import {
  MC_ACCEPT_MS,
  MC_ACTIONS,
  MC_MESSAGE_MAX,
  gameTextProblem,
  mcCapabilitiesSchema,
  mcEventsSchema,
  mcJobSchema,
  mcServerSchema,
  type McAction,
  type McSnapshot,
} from './minecraft-control';
import {
  applyTimeouts,
  hasOpenCommand,
  noteJob,
  saveResults,
  takeCommands,
  withQueueLock,
  type AgentResult,
} from './minecraft-control-queue';
import { inTime, readForSync, saveSync, type McStore } from './minecraft-control-state';
import type { LinkStore } from './minecraft-link-store';
import { answerWatch, readWatch, type AgentClaim, type WatchReply } from './minecraft-watch';

/**
 * The website's side of the game server's agent: POST /api/mc-agent/v1/sync.
 * The agent calls every few seconds with how the server is doing and how its
 * commands went, and gets the next commands back. The website never calls it.
 *
 * Its key is its only permission, and the website only has the key's SHA-256
 * (MC_AGENT_KEY_SHA256). Neither the header nor a body is ever logged.
 */

export const MC_AGENT_BODY_MAX = 65_536;
const RESULTS_MAX = 20;
/** Longest a sync may take before the agent is told to come back later. */
const SYNC_TIMEOUT_MS = 12_000;
const RETRY_AFTER_SECONDS = 10;

// ── The key ─────────────────────────────────────────────────────────────────

const SHA256_HEX = /^[0-9a-f]{64}$/;

/** The hashes in MC_AGENT_KEY_SHA256 (two while the key is being changed). */
export function agentKeyHashes(raw: string | undefined): Buffer[] {
  return (raw ?? '')
    .split(',')
    .map((part) => part.trim().toLowerCase())
    .filter((part) => SHA256_HEX.test(part))
    .map((part) => Buffer.from(part, 'hex'));
}

export function isAgentKey(authorization: string | null, hashes: readonly Buffer[]): boolean {
  const key = /^Bearer ([\x21-\x7e]{1,512})$/i.exec(authorization ?? '')?.[1];
  if (!key) return false;
  const given = createHash('sha256').update(key).digest();
  // Every hash is compared, so how long it takes says nothing about which one fits.
  let ok = false;
  for (const hash of hashes) ok = timingSafeEqual(given, hash) || ok;
  return ok;
}

// ── The request, part by part ───────────────────────────────────────────────

const envelopeSchema = z.object({
  v: z.literal(1),
  agent: z.object({
    version: z.string().max(64),
    bootId: z.string().uuid(),
    seq: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  }),
});

const resultSchema = z.object({
  id: z.string().uuid(),
  status: z.enum(['running', 'done', 'failed', 'refused', 'unknown']),
  message: z.unknown(),
});

/** Plain text up to 200 characters, or null: a bad message must not lose the result it came with. */
function readMessage(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  // "@name" is fine to show on a page; the rest of the rules aren't about the game.
  return text && text.length <= MC_MESSAGE_MAX && !gameTextProblem(text.replaceAll('@', ''))
    ? text
    : null;
}

function readResults(value: unknown): AgentResult[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, RESULTS_MAX).flatMap((entry: unknown) => {
    const parsed = resultSchema.safeParse(entry);
    if (!parsed.success) return [];
    const { id, status, message } = parsed.data;
    return [{ id, status, message: readMessage(message) }];
  });
}

/** Where a part went wrong, without repeating what was in it. */
const faults = (part: string, error: z.ZodError) =>
  error.issues.slice(0, 3).map((issue) => [part, ...issue.path].join('.'));

export interface AgentSync {
  bootId: string;
  seq: number;
  results: AgentResult[];
  /** The dashboard's command the agent is busy with, also when the rest of the report is no use. */
  jobId: string | null;
  /** Null when `server`, `job` or `capabilities` can't be used: the old snapshot stays. */
  report: Omit<McSnapshot, 'at'> | null;
  /** Who is online, or null when `server` can't be used. A bad `job` doesn't matter here. */
  players: McSnapshot['server']['players'] | null;
  /** Link codes typed in the game, or null when the game has no watch rewards. */
  watch: AgentClaim[] | null;
  /** New lines for the console, or null when there is no `log` part that can be used. */
  log: McConsoleLine[] | null;
  /** Which fields were wrong. */
  faults: string[];
}

/** Reads a request leniently: only an unreadable envelope is refused (null). */
export function parseAgentSync(body: unknown): AgentSync | null {
  const envelope = envelopeSchema.safeParse(body);
  if (!envelope.success) return null;
  const parts = body as Record<string, unknown>;
  const server = mcServerSchema.safeParse(parts.server);
  const job = mcJobSchema.safeParse(parts.job);
  const capabilities = mcCapabilitiesSchema.safeParse(parts.capabilities);
  // Left out when the game has none. A bad one is as good as none: the rest still counts.
  const events = mcEventsSchema.nullish().safeParse(parts.events);
  const log = readLog(parts.log);
  return {
    bootId: envelope.data.agent.bootId.toLowerCase(),
    seq: envelope.data.agent.seq,
    results: readResults(parts.results),
    jobId: (job.success && job.data?.commandId) || null,
    report:
      server.success && job.success && capabilities.success
        ? {
            server: server.data,
            job: job.data,
            events: (events.success && events.data) || null,
            capabilities: MC_ACTIONS.filter((action) => capabilities.data.includes(action)),
          }
        : null,
    players: server.success ? server.data.players : null,
    watch: readWatch(parts.watch),
    log,
    faults: [
      ...(server.success ? [] : faults('server', server.error)),
      ...(job.success ? [] : faults('job', job.error)),
      ...(capabilities.success ? [] : faults('capabilities', capabilities.error)),
      ...(events.success ? [] : faults('events', events.error)),
      ...(log || parts.log === undefined ? [] : ['log']),
    ],
  };
}

// ── The answer ──────────────────────────────────────────────────────────────

interface AgentCommand {
  id: string;
  action: McAction;
  args: unknown;
  ttlMs: number;
  by: { discordId: string; name: string };
}

export interface AgentReply {
  v: 1;
  ackResults: { id: string; status: AgentResult['status'] }[];
  commands: AgentCommand[];
  nextMs: number;
  /** Only when the request had one (minecraft-watch.ts). */
  watch?: WatchReply;
  /** Only while an admin has the console open: the last line stored (0: none yet). */
  console?: { after: number };
}

/** One sync: results first, then the timeouts, then the next commands, all under the queue's lock. */
export async function runAgentSync(
  sync: AgentSync,
  deps: { db: PrismaClient; store: McStore; guildId: string; now: () => number },
): Promise<AgentReply> {
  const { db, store, guildId } = deps;
  const { rows, busy } = await withQueueLock(db, guildId, async (tx) => {
    const { lastSeq, watching } = await readForSync(store, sync.bootId);
    const now = deps.now();
    // A copy of an earlier request: what it says of its commands still counts, the rest is old news.
    const fresh = lastSeq === null || sync.seq > lastSeq;

    await saveResults(tx, guildId, sync.results, now);
    if (fresh && sync.jobId) await noteJob(tx, guildId, sync.jobId, now);
    await applyTimeouts(tx, guildId, now);

    const taken = fresh ? await takeCommands(tx, guildId, now) : [];
    const open = watching || (await hasOpenCommand(tx, guildId));
    await saveSync(store, {
      at: now,
      bootId: sync.bootId,
      seq: fresh ? sync.seq : null,
      snapshot: fresh && sync.report ? { at: now, ...sync.report } : null,
    });
    return { rows: taken, busy: open };
  });

  const now = deps.now();
  return {
    v: 1,
    ackResults: sync.results.map(({ id, status }) => ({ id, status })),
    commands: rows.flatMap((row) => {
      const ttlMs = row.createdAt.getTime() + MC_ACCEPT_MS - now;
      if (ttlMs <= 0) return [];
      return [
        {
          id: row.id,
          action: row.action as McAction,
          args: row.args,
          ttlMs,
          by: { discordId: row.userId, name: row.userName },
        },
      ];
    }),
    nextMs: busy ? 2_000 : 10_000,
  };
}

// ── The endpoint ────────────────────────────────────────────────────────────

const NO_STORE = { 'Cache-Control': 'no-store' } as const;

/** An empty 404: the same for a wrong key, no key and a website without an agent. */
export const agentNotFound = () => new Response(null, { status: 404, headers: NO_STORE });

const problem = (status: number, error: string, headers: Record<string, string> = {}) =>
  Response.json({ error }, { status, headers: { ...NO_STORE, ...headers } });

const comeBackLater = () =>
  problem(503, 'Try again in a moment.', { 'Retry-After': String(RETRY_AFTER_SECONDS) });

/** The last complaint logged, so a report that stays wrong is one line and not one every 2 seconds. */
let lastFaults = '';

function logFaults(list: readonly string[]): void {
  const text = list.join(', ');
  if (text === lastFaults) return;
  lastFaults = text;
  if (text) console.warn(`[minecraft agent] wrong fields, not used: ${text}`);
  else console.info('[minecraft agent] report is fine again');
}

export interface AgentEndpointDeps {
  db: PrismaClient;
  store: () => McStore & LinkStore & ConsoleStore;
  /** MC_AGENT_KEY_SHA256. */
  keyHashes: string | undefined;
  guildId: string | null;
  now: () => number;
  /** Counts a wrong key against whoever sent it. */
  countWrongKey: () => Promise<unknown>;
}

export async function handleAgentRequest(
  request: Request,
  deps: AgentEndpointDeps,
): Promise<Response> {
  const hashes = agentKeyHashes(deps.keyHashes);
  if (!isAgentKey(request.headers.get('authorization'), hashes)) {
    if (hashes.length > 0) await deps.countWrongKey();
    return agentNotFound();
  }

  let text: string;
  try {
    const body = await readLimitedBody(request, MC_AGENT_BODY_MAX);
    if (!body.ok) return problem(413, 'That request is too big.');
    // Next once lost the start of a body still arriving: never act on half of one.
    const declared = request.headers.get('content-length');
    if (declared !== null && Number(declared) !== body.bytes.byteLength) {
      return problem(400, 'That request did not arrive whole.');
    }
    text = new TextDecoder('utf-8', { fatal: true }).decode(body.bytes);
  } catch {
    return problem(400, 'That request could not be read.');
  }

  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return problem(400, 'That request is not JSON.');
  }
  const sync = parseAgentSync(json);
  if (!sync) return problem(400, 'That request is not a v1 sync.');
  logFaults(sync.faults);

  if (!deps.guildId) {
    console.error(
      '[minecraft agent] HOMEPAGE_GUILD_ID is not set, so there is no server to act for',
    );
    return comeBackLater();
  }
  try {
    const reply = await inTime(
      runAgentSync(sync, {
        db: deps.db,
        store: deps.store(),
        guildId: deps.guildId,
        now: deps.now,
      }),
      SYNC_TIMEOUT_MS,
      () => new Error('sync took too long'),
    );
    // After the sync and outside its transaction, so commands go out whatever happens here.
    // Side by side, because the agent gives up on an answer after 15 seconds.
    const [watch, lines] = await Promise.all([
      sync.watch &&
        answerWatch(sync.watch, sync.players, {
          db: deps.db,
          store: deps.store(),
          guildId: deps.guildId,
        }),
      answerConsole(sync.log, deps.store()),
    ]);
    if (watch) reply.watch = watch;
    if (lines) {
      reply.console = lines;
      reply.nextMs = 1_000;
    }
    return Response.json(reply, { headers: NO_STORE });
  } catch (error) {
    console.error('[minecraft agent] sync failed', error instanceof Error ? error.message : error);
    return comeBackLater();
  }
}
