/**
 * Keeps the ShardingManager (index.ts) from sitting with a dead shard.
 *
 * With `respawn: true`, discord.js restarts a shard whose process exits, and
 * when that restart fails (the new child dies, disconnects, or isn't ready
 * within the timeout) it emits `error` on the Shard. With no listener that
 * emit throws inside a promise callback and becomes an unhandled rejection,
 * which the supervisor only logs, so the bot could stay offline with nothing
 * trying again. This watches each shard instead:
 *
 *   - every failed restart is logged loudly (and sent to Sentry);
 *   - if the shard still isn't ready a little later, it's respawned once more;
 *   - after `maxFailures` failures in a row without the shard becoming ready,
 *     the supervisor gives up and exits, so Docker restarts the whole
 *     container (the pre-round-1 behaviour, just after a few local retries).
 *
 * Any `ready` resets the count.
 *
 * The watchdog's own respawn first kills the shard's current child. discord.js
 * reports that kill as a `death` and, when a spawn was still waiting for that
 * child to become ready, as a ShardingReadyDied `error`. Neither is a real
 * failure, so they're logged as the planned restart they are and not counted.
 */

export interface WatchableShard {
  readonly id: number;
  readonly ready: boolean;
  on(event: 'ready' | 'death', listener: () => void): unknown;
  on(event: 'error', listener: (err: unknown) => void): unknown;
  respawn(options?: { delay?: number; timeout?: number }): Promise<unknown>;
}

interface WatchLogger {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
  error(obj: object, msg: string): void;
  fatal(obj: object, msg: string): void;
}

export interface ShardWatchOptions {
  logger: WatchLogger;
  /** Report a handled error (Sentry). */
  capture: (err: unknown, context: Record<string, unknown>) => void;
  /** Give up: log, flush and exit so the container is restarted. */
  giveUp: (err: unknown) => void;
  /** How long a failed shard gets to come up on its own before it's respawned. */
  graceMs?: number;
  /** Failed restarts in a row (no `ready` in between) before giving up. */
  maxFailures?: number;
  /** Ready timeout for the watchdog's own respawn. */
  respawnTimeoutMs?: number;
}

/**
 * Watch `shard`. Returns a stop function: after it, nothing is counted,
 * retried or given up on (used while the supervisor shuts the shards down).
 */
export function watchShard(shard: WatchableShard, opts: ShardWatchOptions): () => void {
  const graceMs = opts.graceMs ?? 60_000;
  const maxFailures = opts.maxFailures ?? 5;
  const respawnTimeoutMs = opts.respawnTimeoutMs ?? 60_000;
  let failures = 0;
  let timer: NodeJS.Timeout | null = null;
  let respawning = false;
  let gaveUp = false;
  /**
   * True from the watchdog's own kill until every reaction to it has run: the
   * `death` is emitted synchronously inside kill(), and a pending spawn's
   * ShardingReadyDied rejection reaches `error` a few microtasks later.
   */
  let selfKill = false;

  const clearTimer = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };

  const scheduleCheck = () => {
    if (timer || gaveUp) return;
    timer = setTimeout(() => {
      timer = null;
      if (shard.ready || respawning || gaveUp) return;
      respawning = true;
      opts.logger.warn(
        { shard: shard.id, failures },
        'Shard still not ready after a failed restart; respawning it',
      );
      selfKill = true;
      // respawn() kills the old child synchronously, before its first await.
      const respawned = shard.respawn({ delay: 5_000, timeout: respawnTimeoutMs });
      setImmediate(() => {
        selfKill = false;
      });
      respawned
        .catch((err: unknown) => onFailure(err))
        .finally(() => {
          respawning = false;
        });
    }, graceMs);
    timer.unref?.();
  };

  const onFailure = (err: unknown) => {
    if (gaveUp) return;
    if (selfKill && shardingErrorCode(err) === 'ShardingReadyDied') {
      // The spawn that was waiting on the child we just killed; not a failure.
      return;
    }
    failures += 1;
    opts.logger.error(
      { err, shard: shard.id, failures, maxFailures },
      'Shard failed to come back after a restart',
    );
    opts.capture(err, { phase: 'shard-respawn', shard: shard.id, failures });
    if (failures >= maxFailures) {
      gaveUp = true;
      clearTimer();
      opts.logger.fatal(
        { shard: shard.id, failures },
        'Shard keeps failing to restart; exiting so the container is restarted',
      );
      opts.giveUp(err);
      return;
    }
    scheduleCheck();
  };

  shard.on('ready', () => {
    if (failures > 0) {
      opts.logger.info({ shard: shard.id, failures }, 'Shard recovered after failed restarts');
    }
    failures = 0;
    clearTimer();
  });
  shard.on('death', () => {
    if (gaveUp) return;
    if (selfKill) {
      opts.logger.info({ shard: shard.id }, 'Shard process stopped for a watchdog respawn');
      return;
    }
    opts.logger.error({ shard: shard.id }, 'Shard process died');
  });
  shard.on('error', onFailure);

  return () => {
    gaveUp = true;
    clearTimer();
  };
}

function shardingErrorCode(err: unknown): string | null {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' && code.startsWith('Sharding') ? code : null;
}

/** discord.js sharding errors carry codes like ShardingReadyTimeout / ShardingReadyDied. */
export function isShardingError(err: unknown): boolean {
  return shardingErrorCode(err) !== null;
}

/** The bit of a shard's child process {@link stopShards} needs (a ChildProcess has it). */
export interface StoppableChild {
  readonly exitCode: number | null;
  readonly signalCode: NodeJS.Signals | string | null;
  kill(signal?: NodeJS.Signals): boolean;
  once(event: 'exit', listener: () => void): unknown;
}

export interface StoppableShard {
  readonly id: number;
  readonly process: StoppableChild | null;
}

/**
 * Ask every shard to shut down (SIGTERM runs client.ts's graceful shutdown:
 * job workers, the FiveM API, Twitch chat, Redis and Prisma are closed) and
 * wait for them to exit. A shard still running after `timeoutMs` is killed
 * outright, so the whole thing ends inside Docker's stop grace period.
 * The caller turns auto-respawn off first, or the shards come straight back.
 */
export async function stopShards(
  shards: Iterable<StoppableShard>,
  opts: { timeoutMs: number; logger: Pick<WatchLogger, 'warn'> },
): Promise<void> {
  const waits = [...shards].map((shard) => {
    const child = shard.process;
    if (!child || child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        opts.logger.warn(
          { shard: shard.id, timeoutMs: opts.timeoutMs },
          'Shard did not shut down in time; killing it',
        );
        child.kill('SIGKILL');
        resolve();
      }, opts.timeoutMs);
      timer.unref?.();
      child.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
      if (!child.kill('SIGTERM')) {
        // Already gone (or the signal couldn't be sent): nothing to wait for.
        clearTimeout(timer);
        resolve();
      }
    });
  });
  await Promise.all(waits);
}
