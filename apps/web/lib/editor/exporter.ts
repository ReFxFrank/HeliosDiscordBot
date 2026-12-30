import type { ExportJob } from './export';
import type { ExportNews } from './export.worker';
import { newId } from './model';
import { EXPORTS, fileName } from './quality';

/** Runs an export for the page: starts the worker, follows it, and downloads the result. */

export interface ExportState {
  phase: 'running' | 'done' | 'failed';
  /** What the file is called. */
  file: string;
  /** From 0 to 1. */
  done: number;
  /** Seconds left, once that can be told. */
  left: number | null;
  /** Why it failed. */
  message: string | null;
  /** The finished file's size in bytes. */
  size: number;
  /** The first place (in ticks) that distorts. */
  loud: number | null;
}

const FAILED =
  'Something went wrong while making the video. Try again, and close other programs that use the graphics card if it keeps happening.';
/** This many looks without any progress, 5 seconds apart, and it is stuck. */
const STUCK = 24;

const lockOf = (name: string) => `video-export:${name}`;

/**
 * Clears away finished videos no open tab needs any more. They were downloaded long ago.
 * The browser lets go of the file of an export that was called off a moment later: `tries` is
 * how often to look again for it.
 */
async function sweep(tries = 0): Promise<void> {
  let kept = false;
  try {
    const root = await navigator.storage.getDirectory();
    const folder = await root.getDirectoryHandle(EXPORTS);
    const names: string[] = [];
    for await (const name of (folder as unknown as { keys(): AsyncIterable<string> }).keys()) {
      names.push(name);
    }
    for (const name of names) {
      await navigator.locks.request(lockOf(name), { ifAvailable: true }, async (lock) => {
        if (lock) await folder.removeEntry(name).catch(() => (kept = true));
      });
    }
  } catch {
    // There are none, or this browser has no such storage.
  }
  if (kept && tries > 0) setTimeout(() => void sweep(tries - 1), 500);
}

/** Says this tab needs a file; call what it gives back once it doesn't. */
function hold(name: string): () => void {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  void navigator.locks.request(lockOf(name), () => held);
  return release;
}

export class Exporter {
  state: ExportState | null = null;
  private worker: Worker | null = null;
  private watch: ReturnType<typeof setInterval> | null = null;
  private awake: WakeLockSentinel | null = null;
  private result: Blob | null = null;
  private release: (() => void) | null = null;
  private disposed = false;

  constructor(private readonly onState: (state: ExportState | null) => void) {
    void sweep();
  }

  get running(): boolean {
    return this.state?.phase === 'running';
  }

  private set(state: ExportState | null): void {
    this.state = state;
    if (!this.disposed) this.onState(state);
  }

  async start(name: string, job: Omit<ExportJob, 'store'>): Promise<void> {
    if (this.running || this.disposed) return;
    const state: ExportState = {
      phase: 'running',
      file: fileName(name),
      done: 0,
      left: null,
      message: null,
      size: 0,
      loud: null,
    };
    this.set(state);
    // The one before was downloaded by now.
    this.result = null;
    this.release?.();
    this.release = null;
    await sweep();
    // Cancelled meanwhile, or the page was left.
    if (this.state !== state || this.disposed) return;

    const store = `${newId()}.mp4`;
    this.release = hold(store);
    this.stayAwake();
    document.addEventListener('visibilitychange', this.stayAwake);
    const worker = new Worker(new URL('./export.worker.ts', import.meta.url), { type: 'module' });
    this.worker = worker;
    let began: number | null = null;
    let quiet = 0;
    worker.onmessage = ({ data }: MessageEvent<ExportNews>) => {
      if (this.worker !== worker || !this.state) return;
      quiet = 0;
      if (data.type === 'progress') {
        const now = performance.now();
        // It started over without the graphics card.
        if (began === null || data.done < this.state.done) began = now;
        const took = (now - began) / 1000;
        const left = took > 2 && data.done > 0 ? (took / data.done) * (1 - data.done) : null;
        this.set({ ...this.state, done: data.done, left });
      } else if (data.type === 'done') {
        this.stop();
        this.result = data.file;
        this.set({
          ...this.state,
          phase: 'done',
          done: 1,
          left: 0,
          size: data.file.size,
          loud: data.loud,
        });
        this.download();
      } else {
        console.warn('[editor] export failed:', data.detail);
        this.fail(data.message ?? FAILED);
      }
    };
    worker.onerror = () => {
      if (this.worker === worker) this.fail(FAILED);
    };
    // Counted in looks, not by the clock: a computer that slept isn't stuck.
    this.watch = setInterval(() => {
      if (++quiet >= STUCK)
        this.fail('It stopped making progress, so it was called off. Try again.');
    }, 5000);
    worker.postMessage({ ...job, store } satisfies ExportJob);
  }

  /** Keeps the computer from going to sleep. The browser drops this whenever the tab is hidden. */
  private readonly stayAwake = (): void => {
    if (document.hidden) return;
    void navigator.wakeLock?.request('screen').then(
      (lock) => {
        if (this.running && !this.disposed && (!this.awake || this.awake.released)) {
          this.awake = lock;
        } else void lock.release();
      },
      () => undefined,
    );
  };

  private stop(): void {
    if (!this.worker) return;
    document.removeEventListener('visibilitychange', this.stayAwake);
    if (this.watch) clearInterval(this.watch);
    this.watch = null;
    this.worker?.terminate();
    this.worker = null;
    void this.awake?.release().catch(() => undefined);
    this.awake = null;
  }

  private fail(message: string): void {
    this.stop();
    this.release?.();
    this.release = null;
    if (this.state) this.set({ ...this.state, phase: 'failed', left: null, message });
    void sweep(20);
  }

  cancel(): void {
    if (!this.running) return;
    this.stop();
    this.release?.();
    this.release = null;
    this.set(null);
    void sweep(20);
  }

  /** Puts away the last one: what it said, and its file. */
  clear(): void {
    if (this.running || !this.state) return;
    this.result = null;
    this.release?.();
    this.release = null;
    this.set(null);
    void sweep();
  }

  download(): void {
    if (!this.result || !this.state) return;
    const link = document.createElement('a');
    const url = URL.createObjectURL(this.result);
    link.href = url;
    link.download = this.state.file;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  dispose(): void {
    this.disposed = true;
    this.stop();
    this.release?.();
    this.release = null;
  }
}
