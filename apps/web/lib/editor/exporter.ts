import type { ExportJob } from './export';
import type { ExportNews } from './export.worker';
import { docEnd, newId } from './model';
import { EXPORTS, fileName, kindOf } from './quality';
import { saveAll, saveFile } from './save';

/** Runs an export for the page: starts the worker, follows it, and downloads the result. */

/** A video or picture that is finished. */
export interface Made {
  /** What the file is called. */
  file: string;
  /** In bytes. */
  size: number;
  /** The first place in the project (in ticks) that distorts. */
  loud: number | null;
  /** It was to be see-through, but nothing of it is. */
  solid: boolean;
}

export interface ExportState {
  /** `stopped`: called off, with some that were done already. */
  phase: 'running' | 'done' | 'failed' | 'stopped';
  /** What the one that is being made is called. */
  file: string;
  /** Pictures are made, not videos. */
  pictures: boolean;
  /** How many there will be. */
  count: number;
  made: readonly Made[];
  /** From 0 to 1, of all of them together. */
  done: number;
  /** Seconds left, once that can be told. */
  left: number | null;
  /** Why it failed. */
  message: string | null;
}

/** What is being copied to where somebody chose: one, or all of them and how far that is. */
export interface Saving {
  all: boolean;
  at: number;
}

/** One video or picture to make. */
export interface ExportPart {
  name: string;
  /** Where it begins in the project, in ticks. */
  from: number;
  job: Omit<ExportJob, 'store'>;
}

const kindFor = (job: ExportPart['job']) => (job.picture === undefined ? kindOf(job.doc) : 'png');
const nameOf = ({ name, job }: ExportPart) => fileName(name, kindFor(job));

const FAILED =
  'Something went wrong while making it. Try again, and close other programs that use the graphics card if it keeps happening.';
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

/** A small picture of a page that isn't open; null when that can't be made. */
export function smallPicture(job: Omit<ExportJob, 'store'>): Promise<Blob | null> {
  return new Promise((resolve) => {
    const worker = new Worker(new URL('./export.worker.ts', import.meta.url), { type: 'module' });
    const done = (made: Blob | null) => {
      clearTimeout(late);
      worker.terminate();
      resolve(made);
    };
    const late = setTimeout(() => done(null), 20_000);
    worker.onmessage = ({ data }: MessageEvent<ExportNews>) => {
      if (data.type !== 'progress') done(data.type === 'done' ? data.file : null);
    };
    worker.onerror = () => done(null);
    worker.postMessage({ ...job, store: '' } satisfies ExportJob);
  });
}

export class Exporter {
  state: ExportState | null = null;
  private worker: Worker | null = null;
  private watch: ReturnType<typeof setInterval> | null = null;
  private awake: WakeLockSentinel | null = null;
  private results: { file: string; store: string; blob: Blob; release: () => void }[] = [];
  /** Of the file that is being written. */
  private release: (() => void) | null = null;
  private disposed = false;
  /** Goes on when the message about the export is closed, or another one starts. */
  private saving: Saving | null = null;

  constructor(
    private readonly onState: (state: ExportState | null) => void,
    private readonly onSaving: (saving: Saving | null) => void,
  ) {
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
      pictures: parts[0]!.job.picture !== undefined,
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
    const store = `${newId()}.${kindFor(job)}`;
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
        this.results.push({ file, store, blob: data.file, release: this.release! });
        this.release = null;
        const loud = data.loud === null ? null : from + data.loud;
        const made = [...this.state.made, { file, size: data.file.size, loud, solid: data.solid }];
        const more = parts[index + 1];
        if (more) {
          this.set({ ...this.state, made, file: nameOf(more) });
          this.next(parts, progress, index + 1);
        } else {
          this.stop();
          this.set({ ...this.state, phase: 'done', made, done: 1, left: 0 });
        }
        this.download(this.results[index]!);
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

  /** The ones that were done already can still be saved. */
  cancel(): void {
    if (!this.running) return;
    this.stop();
    const some = this.state && this.results.length > 0;
    this.set(some ? { ...this.state!, phase: 'stopped', left: null } : null);
    void sweep(20);
  }

  /** Puts away the last one: what it said, and its files. */
  clear(): void {
    if (this.running || !this.state) return;
    this.forget();
    this.set(null);
    void sweep();
  }

  /** Without asking anything. The browser may refuse, and doesn't say so. */
  private download({ file, blob }: { file: string; blob: Blob }): void {
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    link.href = url;
    link.download = file;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  /**
   * Saves one, or all in a folder, where somebody chooses; call it from a click. Gives back
   * the name of the file or folder, or null when there is nothing to say.
   */
  async save(which: number | 'all'): Promise<string | null> {
    const files = which === 'all' ? this.results : this.results.slice(which, which + 1);
    if (!files.length || this.saving) return null;
    const saving = (to: Saving | null) => {
      this.saving = to;
      if (!this.disposed) this.onSaving(to);
    };
    // They stay until they are copied, also when the message is closed.
    const release = files.map(({ store }) => hold(store));
    const all = files.map(({ file, blob }) => ({ name: file, blob }));
    // From here on, so a second click doesn't ask twice.
    saving(which === 'all' ? { all: true, at: 0 } : { all: false, at: which });
    try {
      if (which === 'all') return await saveAll(all, (at) => saving({ all: true, at }));
      const name = await saveFile(all[0]!);
      if (name === undefined) this.download(files[0]!);
      return name ?? null;
    } finally {
      release.forEach((done) => done());
      saving(null);
    }
  }

  dispose(): void {
    this.disposed = true;
    this.stop();
    this.forget();
  }
}
