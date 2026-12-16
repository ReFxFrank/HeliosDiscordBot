import './load-env';
import { fileURLToPath } from 'node:url';
import { ShardingManager } from 'discord.js';
import { env } from './env';
import { logger } from './logger';
import { captureError, flushSentry, initSentry } from './services/sentry';
import { isShardingError, stopShards, watchShard } from './shardWatchdog';

/**
 * ShardingManager entry (§4.5). Spawns the per-shard client in `client.ts`.
 *
 * The shard children are forked with `--import tsx` so they can run the
 * TypeScript entry directly (matching how the parent is launched), without a
 * separate build step.
 */
async function main(): Promise<void> {
  // The shard children re-init Sentry in their own processes; this covers the
  // supervisor itself (spawn failures, respawn loops, the fatal path below).
  initSentry();

  const shardFile = fileURLToPath(new URL('./client.ts', import.meta.url));

  const manager = new ShardingManager(shardFile, {
    token: env.DISCORD_TOKEN,
    totalShards: 'auto',
    execArgv: ['--import', 'tsx'],
    respawn: true,
  });

  const unwatch: Array<() => void> = [];
  manager.on('shardCreate', (shard) => {
    logger.info({ shard: shard.id }, 'Launching shard');
    // Logs deaths, catches failed respawns (discord.js emits them as a shard
    // 'error'), retries, and exits for Docker after repeated failures.
    unwatch.push(watchShard(shard, { logger, capture: captureError, giveUp: exitForRestart }));
  });

  /*
   * In the image this process is PID 1, and a PID-1 Node with no handler
   * ignores SIGTERM, so `docker compose stop` / a redeploy would wait out the
   * whole grace period and then SIGKILL everything. Instead: stop respawning,
   * tell each shard to shut down (client.ts closes its workers, the FiveM API,
   * Twitch chat, Redis and Prisma), kill any shard that's still running after
   * SHARD_STOP_TIMEOUT_MS, and exit, all inside Docker's 10 s default.
   */
  const shutdown = (signal: NodeJS.Signals): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'Sharding manager shutting down');
    // Whatever happens below, be gone before Docker's SIGKILL.
    setTimeout(() => process.exit(0), SHUTDOWN_DEADLINE_MS).unref();
    manager.respawn = false;
    for (const stop of unwatch) stop();
    void stopShards(manager.shards.values(), { timeoutMs: SHARD_STOP_TIMEOUT_MS, logger })
      .catch((err: unknown) => logger.error({ err }, 'Error while stopping shards'))
      .then(() => flushSentry())
      .finally(() => process.exit(0));
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  await manager.spawn();
  logger.info({ shards: manager.totalShards }, 'All shards spawned');
}

/** How long each shard gets to shut down gracefully before it's killed. */
const SHARD_STOP_TIMEOUT_MS = 7_000;
/** Hard stop for the supervisor: under Docker's default 10 s stop timeout. */
const SHUTDOWN_DEADLINE_MS = 9_500;
let shuttingDown = false;

let exiting = false;
/** Flush Sentry and exit non-zero so Docker (restart: unless-stopped) brings the bot back. */
function exitForRestart(): void {
  if (exiting || shuttingDown) return;
  exiting = true;
  void flushSentry().finally(() => process.exit(1));
}

/*
 * Supervisor safety net. A stray rejection (a shard IPC send, a fetch) is
 * logged but doesn't take the supervisor down, since its only state is the
 * shard list and it can carry on. The exception is a discord.js sharding
 * error (a shard that failed to start or come back): watchShard normally
 * handles those, and if one still escapes here the bot may have no live
 * shard, so the supervisor exits for Docker to restart it rather than sit
 * there silently. A synchronous throw that escapes everything leaves the
 * state unknown, so it's logged and the process exits too. Sentry's own
 * handlers already capture both when it's on; exitForRestart flushes them.
 * The shard processes (client.ts) need their own handlers; these only cover
 * this process.
 */
process.on('unhandledRejection', (reason: unknown) => {
  if (isShardingError(reason)) {
    logger.fatal(
      { err: reason },
      'Unhandled sharding error in sharding manager; exiting so the container is restarted',
    );
    exitForRestart();
    return;
  }
  logger.error({ err: reason }, 'Unhandled promise rejection in sharding manager');
});
process.on('uncaughtException', (err: Error) => {
  logger.fatal({ err }, 'Uncaught exception in sharding manager');
  exitForRestart();
});

main().catch(async (err: unknown) => {
  // A spawn cut short by our own shutdown (the shard was told to stop before
  // it was ready) isn't a failure; the shutdown handler exits.
  if (shuttingDown) return;
  logger.error({ err }, 'Fatal error in sharding manager');
  captureError(err, { phase: 'sharding-manager' });
  await flushSentry();
  process.exit(1);
});
