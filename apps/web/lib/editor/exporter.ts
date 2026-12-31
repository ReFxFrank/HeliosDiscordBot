import type { ExportJob } from './export';
import type { ExportNews } from './export.worker';
import { docEnd, newId } from './model';
import { EXPORTS, fileName, kindOf } from './quality';

/** Runs an export for the page: starts the worker, follows it, and downloads the result. */

/** A video that is finished. */
export interface Made {
  /** What the file is called. */
  file: string;
  /** In bytes. */
  size: number;
  /** The first place in the project (in ticks) that distorts. */
  loud: number | null;
}

export interface ExportState {
  phase: 'running' | 'done' | 'failed';
  /** What the one that is being made is called. */
  file: string;
  /** How many videos there will be. */
  count: number;
  made: readonly Made[];
  /** From 0 to 1, of all of them together. */
  done: number;
  /** Seconds left, once that can be told. */
  left: number | null;
  /** Why it failed. */
  message: string | null;
}

/** One video to make. */
export interface ExportPart {
  name: string;
  /** Where it begins in the project, in ticks. */
  from: number;
  job: Omit<ExportJob, 'store'>;
}

const nameOf = ({ name, job }: ExportPart) => fileName(name, kindOf(job.doc));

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
  private results: { file: string; blob: Blob; release: () => void }[] = [];
  /** Of the file that is being written. */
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

  /** Makes these one after the other. Each is downloaded as soon as it is done. */
  async start(parts: readonly ExportPart[]): Promise<void> {
    if (this.running || this.disposed || !parts.length) return;
    const state: ExportState = {
      phase: 'running',
      file: nameOf(parts[0]!),
      count: parts.length,
      made: [],
      done: 0,
      left: null,
      message: null,
    };
    this.set(state);
    // The ones before were downloaded by now.
    this.forget();
    await sweep();
    // Cancelled meanwhile, or the page was left.
    if (this.state !== state || this.disposed) return;

    this.stayAwake();
    document.addEventListener('visibilitychange', this.stayAwake);
    const sizes = parts.map(({ job }) => docEnd(job.doc));
    const all = sizes.reduce((sum, size) => sum + size, 0);
    let began: { at: number; done: number } | null = null;
    this.next(parts, (index, part) => {
      const before = sizes.slice(0, index).reduce((sum, size) => sum + size, 0);
      const done = (before + sizes[index]! * part) / all;
      const now = performance.now();
      // It started over without the graphics card.
      if (began === null || done < this.state!.done) began = { at: now, done };
      const took = (now - began.at) / 1000;
      const did = done - began.done;
      const left = took > 2 && did > 0 ? (took / did) * (1 - done) : null;
      this.set({ ...this.state!, done, left });
    });
  }

  private next(
    parts: readonly ExportPart[],
    progress: (index: number, done: number) => void,
    index = 0,
  ): void {
    const { from, job } = parts[index]!;
    const file = nameOf(parts[index]!);
    const store = `${newId()}.${kindOf(job.doc)}`;
    this.release = hold(store);
    const worker = new Worker(new URL('./export.worker.ts', import.meta.url), { type: 'module' });
    this.worker = worker;
    let quiet = 0;
    worker.onmessage = ({ data }: MessageEvent<ExportNews>) => {
      if (this.worker !== worker || !this.state) return;
      quiet = 0;
      if (data.type === 'progress') progress(index, data.done);
      else if (data.type === 'done') {
        this.stopWorker();
        this.results.push({ file, blob: data.file, release: this.release! });
        this.release = null;
        const loud = data.loud === null ? null : from + data.loud;
        const made = [...this.state.made, { file, size: data.file.size, loud }];
        const more = parts[index + 1];
        if (more) {
          this.set({ ...this.state, made, file: nameOf(more) });
          this.next(parts, progress, index + 1);
        } else {
          this.stop();
          this.set({ ...this.state, phase: 'done', made, done: 1, left: 0 });
        }
        this.download(index);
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

  private stopWorker(): void {
    if (this.watch) clearInterval(this.watch);
    this.watch = null;
    this.worker?.terminate();
    this.worker = null;
  }
  private stop(): void {
    if (!this.running) return;
    this.stopWorker();
    document.removeEventListener('visibilitychange', this.stayAwake);
    void this.awake?.release().catch(() => undefined);
    this.awake = null;
    // Of one that didn't get done.
    this.release?.();
    this.release = null;
  }

  /** The finished videos may go. */
  private forget(): void {
    for (const { release } of this.results) release();
    this.results = [];
  }

  private fail(message: string): void {
    this.stop();
    if (this.state) this.set({ ...this.state, phase: 'failed', left: null, message });
    void sweep(20);
  }

  /** The ones that were done already stay in the downloads. */
  cancel(): void {
    if (!this.running) return;
    this.stop();
    this.set(null);
    // The browser may still be copying the last one there.
    const { results } = this;
    this.results = [];
    setTimeout(() => results.forEach(({ release }) => release()), 60_000);
    void sweep(20);
  }

  /** Puts away the last one: what it said, and its files. */
  clear(): void {
    if (this.running || !this.state) return;
    this.forget();
    this.set(null);
    void sweep();
  }

  download(which: number): void {
    const result = this.results[which];
    if (!result) return;
    const link = document.createElement('a');
    const url = URL.createObjectURL(result.blob);
    link.href = url;
    link.download = result.file;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  dispose(): void {
    this.disposed = true;
    this.stop();
    this.forget();
  }
}
