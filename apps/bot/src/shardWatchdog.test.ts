import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isShardingError, stopShards, watchShard } from './shardWatchdog';

class FakeShard extends EventEmitter {
  id = 0;
  ready = false;
  respawn = vi.fn(async () => undefined as unknown);
}

function setup(opts: { maxFailures?: number } = {}) {
  const shard = new FakeShard();
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), fatal: vi.fn() };
  const capture = vi.fn();
  const giveUp = vi.fn();
  const stop = watchShard(shard as never, {
    logger,
    capture,
    giveUp,
    graceMs: 1000,
    maxFailures: opts.maxFailures ?? 3,
  });
  return { shard, logger, capture, giveUp, stop };
}

const timeout = Object.assign(new Error('Shard 0 not ready'), { code: 'ShardingReadyTimeout' });

describe('watchShard', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('handles a failed respawn instead of letting the emit throw', () => {
    const { shard, logger, capture } = setup();
    // With no 'error' listener EventEmitter would throw here.
    expect(() => shard.emit('error', timeout)).not.toThrow();
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ shard: 0, failures: 1 }),
      'Shard failed to come back after a restart',
    );
    expect(capture).toHaveBeenCalledWith(
      timeout,
      expect.objectContaining({ phase: 'shard-respawn' }),
    );
  });

  it('respawns a shard that is still not ready after the grace period', async () => {
    const { shard } = setup();
    shard.emit('error', timeout);
    await vi.advanceTimersByTimeAsync(999);
    expect(shard.respawn).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(shard.respawn).toHaveBeenCalledTimes(1);
  });

  it('leaves a shard alone if it came up on its own', async () => {
    const { shard } = setup();
    shard.emit('error', timeout);
    shard.ready = true;
    shard.emit('ready');
    await vi.advanceTimersByTimeAsync(5000);
    expect(shard.respawn).not.toHaveBeenCalled();
  });

  it('gives up (exit for Docker) after repeated failures in a row', async () => {
    const { shard, giveUp, logger } = setup({ maxFailures: 3 });
    shard.respawn.mockRejectedValue(timeout);
    shard.emit('error', timeout); // 1
    await vi.advanceTimersByTimeAsync(1000); // watchdog respawn fails: 2
    await vi.advanceTimersByTimeAsync(1000); // and again: 3
    expect(giveUp).toHaveBeenCalledTimes(1);
    expect(logger.fatal).toHaveBeenCalled();
    // Nothing further is attempted once it has given up.
    await vi.advanceTimersByTimeAsync(5000);
    expect(shard.respawn).toHaveBeenCalledTimes(2);
    shard.emit('error', timeout);
    expect(giveUp).toHaveBeenCalledTimes(1);
  });

  it('a ready in between resets the count', () => {
    const { shard, giveUp } = setup({ maxFailures: 2 });
    shard.emit('error', timeout);
    shard.emit('ready');
    shard.emit('error', timeout);
    expect(giveUp).not.toHaveBeenCalled();
    shard.emit('error', timeout);
    expect(giveUp).toHaveBeenCalledTimes(1);
  });

  it('still logs deaths', () => {
    const { shard, logger } = setup();
    shard.emit('death');
    expect(logger.error).toHaveBeenCalledWith({ shard: 0 }, 'Shard process died');
  });

  it('doesn’t count its own kill of a still-starting child as a death or a failure', async () => {
    const { shard, logger, capture, giveUp } = setup({ maxFailures: 2 });
    const died = Object.assign(new Error('Shard 0 died'), { code: 'ShardingReadyDied' });
    // Like discord.js: kill() emits 'death' synchronously, and the spawn that was
    // waiting on that child rejects, which reaches 'error' a few microtasks later.
    shard.respawn.mockImplementation(() => {
      shard.emit('death');
      void Promise.resolve()
        .then(() => undefined)
        .then(() => shard.emit('error', died));
      return new Promise(() => undefined); // the new child is still starting
    });
    shard.emit('error', timeout); // 1 real failure
    await vi.advanceTimersByTimeAsync(1000); // watchdog respawn
    expect(shard.respawn).toHaveBeenCalledTimes(1);
    expect(capture).toHaveBeenCalledTimes(1);
    expect(giveUp).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalledWith({ shard: 0 }, 'Shard process died');
    expect(logger.info).toHaveBeenCalledWith(
      { shard: 0 },
      'Shard process stopped for a watchdog respawn',
    );
    // A real death of the new child afterwards counts again.
    await vi.advanceTimersByTimeAsync(10);
    shard.emit('error', died);
    expect(giveUp).toHaveBeenCalledTimes(1);
  });

  it('does nothing more once stopped (supervisor shutdown)', async () => {
    const { shard, stop, capture, giveUp, logger } = setup({ maxFailures: 2 });
    shard.emit('error', timeout);
    stop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(shard.respawn).not.toHaveBeenCalled();
    shard.emit('error', timeout);
    shard.emit('death');
    expect(giveUp).not.toHaveBeenCalled();
    expect(capture).toHaveBeenCalledTimes(1);
    expect(logger.error).not.toHaveBeenCalledWith({ shard: 0 }, 'Shard process died');
  });
});

class FakeChild extends EventEmitter {
  exitCode: number | null = null;
  signalCode: string | null = null;
  signals: string[] = [];
  constructor(private readonly exitsOnTerm: boolean) {
    super();
  }
  kill(signal: NodeJS.Signals = 'SIGTERM'): boolean {
    this.signals.push(signal);
    if (signal === 'SIGKILL' || this.exitsOnTerm) {
      setTimeout(() => {
        this.signalCode = signal;
        this.emit('exit');
      }, 100);
    }
    return true;
  }
}

describe('stopShards', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('asks every shard to shut down and waits for them', async () => {
    const a = new FakeChild(true);
    const b = new FakeChild(true);
    let done = false;
    const stopping = stopShards(
      [
        { id: 0, process: a },
        { id: 1, process: b },
        { id: 2, process: null },
      ],
      { timeoutMs: 5000, logger: { warn: vi.fn() } },
    ).then(() => (done = true));
    await vi.advanceTimersByTimeAsync(50);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(100);
    await stopping;
    expect(a.signals).toEqual(['SIGTERM']);
    expect(b.signals).toEqual(['SIGTERM']);
  });

  it('kills a shard that ignores SIGTERM once the timeout passes', async () => {
    const stuck = new FakeChild(false);
    const logger = { warn: vi.fn() };
    let done = false;
    const stopping = stopShards([{ id: 0, process: stuck }], { timeoutMs: 5000, logger }).then(
      () => (done = true),
    );
    await vi.advanceTimersByTimeAsync(4999);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await stopping;
    expect(stuck.signals).toEqual(['SIGTERM', 'SIGKILL']);
    expect(logger.warn).toHaveBeenCalledOnce();
  });

  it('skips a child that has already exited', async () => {
    const gone = new FakeChild(true);
    gone.exitCode = 1;
    await stopShards([{ id: 0, process: gone }], { timeoutMs: 5000, logger: { warn: vi.fn() } });
    expect(gone.signals).toEqual([]);
  });
});

describe('isShardingError', () => {
  it('matches discord.js sharding codes only', () => {
    expect(isShardingError(timeout)).toBe(true);
    expect(isShardingError({ code: 'ShardingReadyDied' })).toBe(true);
    expect(isShardingError(new Error('x'))).toBe(false);
    expect(isShardingError({ code: 10007 })).toBe(false);
    expect(isShardingError(null)).toBe(false);
  });
});
