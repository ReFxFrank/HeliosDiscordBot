import { ApiError, type EditorApi } from './api';
import {
  CLIP_MAX,
  CLIP_MIN,
  newId,
  type Asset,
  type ClipImport,
  type Twitch,
  type Vod,
} from './model';

/** The Videos tab's side of Twitch: the connection, the past streams, and parts on their way in. */

export interface StreamsState {
  /** null: not asked for yet. */
  twitch: Twitch | null;
  vods: Vod[];
  /** Where the list goes on; null at its end. */
  next: string | null;
  looking: boolean;
  /** Why the list, or the rest of it, isn't there. */
  problem: string | null;
  imports: ClipImport[];
}

export interface Part {
  vod: Vod;
  /** In whole seconds of the stream. */
  from: number;
  length: number;
  title: string;
}

/** A time as people type it ("1:02:03", "62:03" or "90"), in seconds; null when it isn't one. */
export function secondsIn(text: string): number | null {
  const parts = text.trim().split(':');
  if (parts.length > 3 || !parts.every((part) => /^\d{1,5}$/.test(part))) return null;
  if (parts.slice(1).some((part) => Number(part) > 59)) return null;
  return parts.reduce((sum, part) => sum * 60 + Number(part), 0);
}

/** Usually this much is brought in, until something else is chosen. */
const USUAL = 30;

/** Moves the start; the end comes along when the part would get too long or too short. */
export function startAt(at: number, end: number, seconds: number): { from: number; to: number } {
  const from = Math.max(0, Math.min(Math.floor(at), seconds - CLIP_MIN));
  const fits = end - from >= CLIP_MIN && end - from <= CLIP_MAX;
  return { from, to: fits ? end : Math.min(seconds, from + USUAL) };
}
export function endAt(at: number, start: number, seconds: number): { from: number; to: number } {
  const to = Math.min(seconds, Math.max(Math.ceil(at), CLIP_MIN));
  const fits = to - start >= CLIP_MIN && to - start <= CLIP_MAX;
  return { from: fits ? start : Math.max(0, to - USUAL), to };
}

/** What is wrong with a part; null when it can be brought in. */
export function partProblem(from: number, to: number, seconds: number): string | null {
  if (to > seconds) return 'That is past the end of the stream.';
  if (to <= from) return 'The end has to come after the start.';
  if (to - from < CLIP_MIN) return `Twitch needs at least ${CLIP_MIN} seconds.`;
  if (to - from > CLIP_MAX) return `Twitch allows ${CLIP_MAX} seconds at most.`;
  return null;
}

const LOOK_EVERY = 2000;
const isOpen = (each: ClipImport) => each.state !== 'done' && each.state !== 'failed';

export class Streams {
  state: StreamsState = {
    twitch: null,
    vods: [],
    next: null,
    looking: false,
    problem: null,
    imports: [],
  };
  private timer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;
  /** Goes up when the list starts over, so late answers to an older question are left out. */
  private round = 0;
  /** Asked for, but the answer got lost: asking for the same again must not make a second clip. */
  private asked: { part: string; id: string } | null = null;
  /** Which project a part was asked for from. */
  private readonly wantedBy = new Map<string, string>();

  constructor(
    private readonly api: EditorApi,
    private readonly onState: (state: StreamsState) => void,
    private readonly arrived: (asset: Asset, project: string | null) => void,
    private readonly say: (text: string, bad: boolean) => void,
  ) {}

  private set(patch: Partial<StreamsState>): void {
    if (this.disposed) return;
    this.state = { ...this.state, ...patch };
    this.onState(this.state);
  }

  /** What was on its way when the editor opened. */
  start(imports: ClipImport[]): void {
    this.set({ imports });
    this.watch();
  }

  // ── The connection and the list ───────────────────────────────────────────

  /** Shows the list, and asks for it the first time. */
  async show(): Promise<void> {
    if (this.state.twitch || this.state.looking) return;
    await this.look(() => this.api.twitch());
  }
  async again(): Promise<void> {
    if (this.state.vods.length && this.state.next) await this.more();
    else await this.look(() => this.api.twitch());
  }
  /** Connects or disconnects the editor. Alerts and rewards keep their connection either way. */
  async use(on: boolean): Promise<void> {
    await this.look(() => this.api.setTwitch(on));
  }

  private async look(ask: () => Promise<Twitch>): Promise<void> {
    const round = ++this.round;
    this.set({ looking: true, problem: null });
    try {
      const twitch = await ask();
      if (round !== this.round) return;
      this.set({ twitch, vods: [], next: null });
      if (twitch.state !== 'on') return;
      const { vods, next } = await this.api.vods(null);
      if (round === this.round) this.set({ vods, next });
    } catch (err) {
      if (round === this.round) this.set({ problem: words(err) });
    } finally {
      if (round === this.round) this.set({ looking: false });
    }
  }

  async more(): Promise<void> {
    const { next, looking } = this.state;
    if (!next || looking) return;
    const { round } = this;
    this.set({ looking: true, problem: null });
    try {
      const page = await this.api.vods(next);
      if (round !== this.round) return;
      // A stream that ended meanwhile moves the others along.
      const had = new Set(this.state.vods.map((vod) => vod.id));
      this.set({
        vods: [...this.state.vods, ...page.vods.filter((vod) => !had.has(vod.id))],
        next: page.next === next ? null : page.next,
      });
    } catch (err) {
      if (round === this.round) this.set({ problem: words(err) });
    } finally {
      if (round === this.round) this.set({ looking: false });
    }
  }

  // ── Parts on their way in ─────────────────────────────────────────────────

  /** Has Twitch make a clip and brings it in. Gives back what went wrong, if anything did. */
  async bring({ vod, ...part }: Part, project: string): Promise<string | null> {
    const what = JSON.stringify([vod.id, part]);
    if (this.asked?.part !== what) this.asked = { part: what, id: newId() };
    const { id } = this.asked;
    let made: ClipImport;
    try {
      made = await this.api.startImport({ id, vod: vod.id, ...part });
    } catch (err) {
      // It may have arrived after all.
      const there =
        err instanceof ApiError && err.passing
          ? await this.api.getImport(id).catch(() => null)
          : null;
      if (!there) return words(err);
      made = there;
    }
    this.asked = null;
    if (made.state === 'failed' && !made.clip) {
      void this.api.dropImport(id).catch(() => undefined);
      return made.message;
    }
    this.wantedBy.set(id, project);
    this.took(made);
    this.watch();
    return null;
  }

  async retry(id: string): Promise<void> {
    try {
      this.took(await this.api.retryImport(id));
      this.watch();
    } catch (err) {
      this.say(words(err), true);
    }
  }

  async drop(id: string): Promise<void> {
    try {
      await this.api.dropImport(id);
      this.set({ imports: this.state.imports.filter((each) => each.id !== id) });
    } catch (err) {
      this.say(words(err), true);
    }
  }

  /** News about one: it goes off the list when it is in. */
  private took(one: ClipImport): void {
    if (one.state !== 'done') {
      this.put(one);
      return;
    }
    this.set({ imports: this.state.imports.filter((each) => each.id !== one.id) });
    if (one.asset) this.arrived(one.asset, this.wantedBy.get(one.id) ?? null);
    this.wantedBy.delete(one.id);
  }

  private put(one: ClipImport): void {
    const { imports } = this.state;
    this.set({
      imports: imports.some((each) => each.id === one.id)
        ? imports.map((each) => (each.id === one.id ? one : each))
        : [one, ...imports],
    });
  }

  private watch(): void {
    if (this.timer || this.disposed || !this.state.imports.some(isOpen)) return;
    this.timer = setTimeout(() => {
      void this.lookAtAll().finally(() => {
        this.timer = null;
        this.watch();
      });
    }, LOOK_EVERY);
  }

  private async lookAtAll(): Promise<void> {
    for (const { id } of this.state.imports.filter(isOpen)) {
      let now: ClipImport;
      try {
        now = await this.api.getImport(id);
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) {
          this.set({ imports: this.state.imports.filter((each) => each.id !== id) });
        }
        // Else the server can't be reached for a moment; it goes on there.
        continue;
      }
      if (this.disposed) return;
      // Taken off the list while this was on its way.
      if (!this.state.imports.some((each) => each.id === id)) continue;
      this.took(now);
      if (now.state === 'failed') {
        this.say(`“${now.title}” didn’t come in. Open Videos to see why.`, true);
      }
    }
  }

  dispose(): void {
    this.disposed = true;
    if (this.timer) clearTimeout(this.timer);
  }
}

const words = (err: unknown): string =>
  err instanceof Error ? err.message : 'Something went wrong. Try again in a moment.';
