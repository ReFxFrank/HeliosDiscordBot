import { ApiError, type EditorApi } from './api';
import type { ExportJob } from './export';
import { Exporter, smallPicture, type ExportState, type Saving } from './exporter';
import { forgetHandle, recall, remember, type Picked } from './handles';
import { change, redo, rewrite, settle, startHistory, undo, type History } from './history';
import type { Hex } from './colour';
import { usualBy } from './key';
import { Listen } from './listen';
import { cellsFor, cutPiece, MediaError, probe } from './media';
import {
  ASSET_NAME_MAX,
  blankDoc,
  cutsSchema,
  docEnd,
  gainOf,
  isComplete,
  MAX_CLIPS,
  MAX_TICKS,
  endOf,
  lastEnd,
  lengthOf,
  isMain,
  lineClips,
  mainClips,
  MIN_LEN,
  markOf,
  newId,
  PART_SECONDS,
  PROJECT_NAME_MAX,
  sameDoc,
  MAX_PAGES,
  everyClip,
  canvasOf,
  frameOf,
  unitOf,
  TAKES,
  TICKS,
  type Asset,
  type Canvas,
  type Clip,
  type Collection,
  type Cuts,
  type Doc,
  type Frame,
  type Page,
  type Effect,
  type EffectKind,
  type FigureLook,
  type Fx,
  type Key,
  type Kind,
  type Layout,
  type Line,
  type Look as Looks,
  type PartImport,
  type Part,
  type Pin,
  type Place,
  type Project,
  type ProjectRow,
  type Rect,
  type SavedLayout,
  type Stored,
  type Vod,
} from './model';
import { stretches } from './loop';
import { TOO_LOUD } from './mix';
import { canPlace, placeOf, seenAt, sizeOf, spotOf, type Spot } from './draw';
import { FIGURE_COLOUR, FIGURES, figureOf, type FigureKind } from './figures';
import { arrival, edgesOf, NEW_EFFECT, offBy, pathTime, pinOf } from './effects';
import {
  backOf,
  cutsIn,
  layoutOf,
  moveAreas,
  sameAreas,
  setAreas,
  setBack,
  setFrame,
  setKey,
  setCut,
  setLayout,
  USUAL_CUTS,
  fillBack,
  isBlack,
  withBack,
  type Back,
} from './layouts';
import * as ops from './ops';
import { addPage, alone, onPages, openPage, pageOf, pagesOf, removePage } from './pages';
import { Player, type PlayerState } from './player';
import { whyNot } from './save';
import { Sources } from './sources';
import { moves } from './still';
import { Streams, type StreamsState } from './streams';

/**
 * Everything that is going on in the open editor. The screen shows `state` and
 * calls these methods; nothing in here knows about the screen.
 */

export interface Job {
  state: 'waiting' | 'sending' | 'stopped';
  done: number;
  size: number;
  /** Why it stopped. */
  message?: string;
}

export interface State extends PlayerState {
  phase: 'loading' | 'ready' | 'failed';
  problem: string | null;
  projects: ProjectRow[];
  assets: ReadonlyMap<string, Asset>;
  /** Oldest first. */
  collections: readonly Collection[];
  /** Oldest first. */
  layouts: readonly SavedLayout[];
  /** The layout that is being made or changed. Nothing is saved, or changed in the project, before Done. */
  making: Making | null;
  /** Whether the Layout tab is open: then the preview shows that, with boxes to move. */
  makingShown: boolean;
  /** The zoom that is being pointed at a spot: the preview shows the videos without effects then. */
  aiming: string | null;
  /** The sticker whose path is being drawn on the preview, and the point of it that is held. */
  tracing: { id: string; pin: Pin } | null;
  /** A click on a layout is only for the selected piece of video. */
  onePiece: boolean;
  /** The sound from the library that is being listened to. */
  hearing: string | null;
  used: number;
  limit: number;
  id: string;
  name: string;
  history: History;
  /** The last one that was clicked: what the handles and sliders are of. */
  selected: string | null;
  /** Everything that is selected, that one too. */
  picked: readonly string[];
  copied: readonly Clip[];
  /** `held`: the server can't be reached; the changes are kept on this computer meanwhile. */
  saving: 'saved' | 'saving' | 'held';
  /** The newer version somebody else, or another tab, saved. */
  conflict: Project | null;
  jobs: ReadonlyMap<string, Job>;
  /** Files that can be read from this computer. */
  local: ReadonlySet<string>;
  importing: number;
  /** What is being worked out right now, in words: the preview shows a loading circle with it. */
  working: string | null;
  notice: { text: string; bad: boolean; id: number } | null;
  /** Every piece of video becomes a video of its own in an export. */
  apart: Apart;
  /** The export makes pictures, not videos; null until somebody chooses. */
  pictures: boolean | null;
  /** The Layout tab shows the sizes for pictures; null until somebody chooses. */
  sizes: boolean | null;
  /** The export that is running, or how the last one went. */
  exporting: ExportState | null;
  /** The finished video that is being copied to a place somebody chose. */
  copying: Saving | null;
  /** Past streams the open project, or another, has pieces of. */
  edited: ReadonlySet<string>;
  streams: StreamsState;
}

/** How a layout looks while it is being made: one step to undo each. */
interface Look {
  shape: Doc['shape'];
  layout: Layout;
}
export interface Making extends Look {
  id: string;
  name: string;
  isNew: boolean;
  /** What gets it after Done: all videos, some pieces, or nothing in this project. */
  use: 'all' | 'none' | { pieces: readonly string[] };
  /** Which of its areas is selected. */
  at: number | null;
  /** Where the parts of the recording were at the start. */
  cuts: Cuts;
  past: readonly Look[];
  next: readonly Look[];
  key: string | null;
}
const sameLook = (a: Look | undefined, b: Look) =>
  JSON.stringify([a?.shape, a?.layout]) === JSON.stringify([b.shape, b.layout]);

const NAME = 'Untitled video';
const SAVE_AFTER = 800;
/** The longest side of the small picture of a page. */
const SHOT = 240;
/** Paused, this much of each clip that was turned up is checked for distortion. */
const LISTEN = 900;
const CHUNK = 8 * 1024 ** 2;
const IMAGE_TICKS = 5 * TICKS;
/** What a ready-made shape carries while it is dragged out of its list, before its kind. */
export const FIGURE_DRAG = 'figure:';
/** A loading circle stays at least this long (in ms): shorter is only a flicker. */
const SEEN = 450;
const BEHIND = 'It’s behind the video now. It shows where the video is see-through or leaves room.';
const CLEARED =
  'The background is transparent now, also in your export. You can choose another one under Layout.';
/** How much of a picture's background goes at first. */
const EDGES_BY = 0.35;
/** Showing how something begins takes at most this long. */
const TRY = 6 * TICKS;
/** Of a recording too big to save whole, at most this much of it. */
export const MOST_PIECES = 20;
export const MOST_PIECES_MINUTES = (MOST_PIECES * PART_SECONDS) / 60;
/** Sounds shorter than this go on the Sounds line, longer ones on Audios. */
const SHORT_SOUND = 10;

/** Where to put something on the timeline, and on the picture for what sits on it. */
export interface Where {
  line: Line | null;
  at: number | null;
  /** Of the video lines: 0 is the main one, and one over the highest is a new one. */
  row?: number;
  /** The middle, as a share of the picture. */
  spot?: Pick<Place, 'x' | 'y'>;
}

const DEFAULT_LINE = (kind: Kind, seconds: number): Line =>
  kind === 'video'
    ? 'video'
    : kind === 'image'
      ? 'element'
      : seconds < SHORT_SOUND
        ? 'sound'
        : 'audio';

/** The recording is bigger than what is saved whole and this project still uses a lot of it. */
export function wantedCells(doc: Doc, asset: Asset): { cells: number[]; tooMuch: boolean } {
  const cells = new Set<number>();
  for (const clip of everyClip(doc).flatMap(stretches)) {
    if (clip.asset !== asset.id) continue;
    const from = clip.in / TICKS;
    for (const cell of cellsFor(from, from + clip.len / TICKS, asset.meta.duration))
      cells.add(cell);
  }
  return { cells: [...cells].sort((a, b) => a - b), tooMuch: cells.size > MOST_PIECES };
}

const rowOf = (id: string, name: string, updatedAt: string): ProjectRow => ({
  id,
  name,
  updatedAt,
  exportedAt: null,
  picture: null,
});

const copyName = (name: string): string => `${name.slice(0, 73)} (copy)`;

/** What the server wouldn't save, in words; null when it's fine. */
function tooMuch(doc: Doc): string | null {
  if (everyClip(doc).length > MAX_CLIPS) return `A project can hold ${MAX_CLIPS} pieces at most.`;
  if (lastEnd(doc) > MAX_TICKS || doc.clips.some((clip) => clip.in > MAX_TICKS)) {
    return 'A project can be 12 hours long at most.';
  }
  return null;
}

/** As an address the page may show: its security rules don't allow blob: for pictures. */
const dataUrl = (file: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('Could not read the picture.'));
    reader.readAsDataURL(file);
  });

/** What gets a file of its own; null for one file of the open page. */
export type Apart = 'cuts' | 'pages' | null;

interface Draft {
  /** When it was kept, and by which open editor. */
  at: string;
  by: string;
  /** Marks of what was sent to the server without an answer yet. */
  sent: string[];
  id: string;
  rev: number;
  name: string;
  doc: Doc;
}

export class Session {
  /** The last save of an editor that was just left. The next one waits for it. */
  private static leaving: Promise<unknown> = Promise.resolve();

  state: State;
  readonly sources: Sources;
  private readonly listeners = new Set<() => void>();
  private readonly tickers = new Set<(tick: number) => void>();
  private player: Player | null = null;
  private at = 0;
  private volume = 1;
  /** 0: this project was never saved. */
  private rev = 0;
  private dirty = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private pieces: ReturnType<typeof setTimeout> | null = null;
  private saveRun: Promise<void> | null = null;
  private wait = 2000;
  private queue: { asset: string; file: Stored; data: () => Promise<Blob> }[] = [];
  private sending = false;
  private cutting = false;
  private listening: AbortController | null = null;
  private readonly me = newId();
  /** Marks of what was sent without an answer: the server may have it, so it isn't someone else's. */
  private sent: string[] = [];
  private readonly ended = new AbortController();
  private readonly exporter: Exporter;
  readonly streams: Streams;
  private readonly listener: Listen;
  private photo: ReturnType<typeof setTimeout> | null = null;
  /** Files that wait until a drag ends; null when nothing is dragged. */
  private held: (() => void)[] | null = null;
  /** The project that is being exported; another one may be open by the time it is done. */
  private exportOf = '';
  /** Changing the name of a project that isn't open. Opening one waits for it. */
  private renaming: Promise<unknown> = Promise.resolve();
  /** When the open project's picture in the list was last made. */
  private pictured = 0;

  constructor(
    private readonly api: EditorApi,
    /** Where this browser keeps its notes for this server. */
    private readonly place: string,
  ) {
    this.sources = new Sources(api.url, (asset) => {
      this.setLocal(asset, false);
      this.say('A file on this computer was moved or changed. Find it again under its tab.', true);
    });
    this.exporter = new Exporter(
      (exporting) => {
        const made = exporting?.phase === 'done' && this.state.exporting?.phase === 'running';
        this.set({ exporting });
        if (made) void this.noteExported();
      },
      (copying) => this.set({ copying }),
    );
    this.streams = new Streams(
      api,
      (streams) => this.set({ streams }),
      (one, project) => this.arrived(one, project),
      (text, bad) => this.say(text, bad),
    );
    this.listener = new Listen((bad) => {
      this.set({ hearing: null });
      if (bad)
        this.say('This sound can’t be played here. Add it to the timeline to hear it.', true);
    });
    this.state = {
      phase: 'loading',
      problem: null,
      projects: [],
      assets: new Map(),
      collections: [],
      layouts: [],
      making: null,
      makingShown: false,
      aiming: null,
      tracing: null,
      onePiece: false,
      apart: null,
      pictures: null,
      sizes: null,
      hearing: null,
      used: 0,
      limit: 0,
      id: newId(),
      name: NAME,
      history: startHistory(blankDoc()),
      selected: null,
      picked: [],
      copied: [],
      saving: 'saved',
      conflict: null,
      jobs: new Map(),
      local: new Set(),
      importing: 0,
      working: null,
      notice: null,
      exporting: null,
      copying: null,
      edited: new Set(),
      streams: this.streams.state,
      playing: false,
      waiting: false,
      busy: false,
      loud: null,
      missing: false,
    };
  }

  // ── For the screen ────────────────────────────────────────────────────────

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  readonly snapshot = (): State => this.state;
  /** Follows the playhead without redrawing the whole screen. Called at once with where it is. */
  readonly onTick = (ticker: (tick: number) => void): (() => void) => {
    this.tickers.add(ticker);
    ticker(this.at);
    return () => this.tickers.delete(ticker);
  };

  private set(patch: Partial<State>): void {
    if (this.ended.signal.aborted) return;
    this.state = { ...this.state, ...patch };
    const { aiming, tracing, playing, selected, picked, makingShown } = this.state;
    if (tracing && (playing || selected !== tracing.id || picked.length > 1)) {
      this.state = { ...this.state, tracing: null };
    }
    // Something else is going on now.
    if (aiming !== null && (playing || selected !== aiming || picked.length > 1)) {
      this.state = { ...this.state, aiming: null };
    }
    this.player?.setPlain(makingShown || this.state.aiming !== null);
    for (const listener of this.listeners) listener();
  }

  get doc(): Doc {
    return this.state.history.now;
  }
  /** What the preview shows: the project, or with the layout that is being made. */
  get shown(): Doc {
    const { making, makingShown } = this.state;
    const { doc } = this;
    if (!making || !makingShown) return doc;
    if (this.tried?.doc !== doc || this.tried.making !== making) {
      const { shape, layout, use } = making;
      const pieces = typeof use === 'object' ? use.pieces.filter((id) => this.has(id)) : [];
      this.tried = { doc, making, shown: this.laid(shape, layout, pieces.length ? pieces : null) };
    }
    return this.tried.shown;
  }
  private has(id: string): boolean {
    return this.doc.clips.some((clip) => clip.id === id);
  }
  private tried: { doc: Doc; making: Making; shown: Doc } | null = null;
  get tick(): number {
    return this.at;
  }

  say(text: string, bad = false): void {
    this.set({ notice: { text, bad, id: (this.state.notice?.id ?? 0) + 1 } });
  }
  hush(): void {
    if (this.state.notice) this.set({ notice: null });
  }

  attach(canvas: HTMLCanvasElement): () => void {
    const player = new Player(
      canvas,
      this.sources,
      this.shown,
      (tick) => {
        this.at = tick;
        for (const ticker of this.tickers) ticker(tick);
        this.afterTrying();
      },
      (state) => {
        if (state.playing) this.hear(null);
        this.set(state);
      },
    );
    this.player = player;
    player.setVolume(this.volume);
    player.setPlain(this.state.makingShown || this.state.aiming !== null);
    if (this.mirrored) player.mirror(this.mirrored);
    player.seek(this.at);
    return () => {
      if (this.player === player) this.player = null;
      player.dispose();
    };
  }

  /** Where Twitch asks to approve the connection. */
  get connectUrl(): string {
    return this.api.connectUrl;
  }

  // ── Opening ───────────────────────────────────────────────────────────────

  async start(): Promise<void> {
    this.set({ phase: 'loading', problem: null });
    try {
      await Promise.race([Session.leaving, new Promise((resolve) => setTimeout(resolve, 3000))]);
      const { projects, assets, collections, layouts, used, limit, edited, imports } =
        await this.api.library();
      if (this.ended.signal.aborted) return;
      globalThis.addEventListener?.('pagehide', this.keepSpot, { signal: this.ended.signal });
      this.setAssets(assets);
      // What only this computer has is in the list too, so it can always be opened.
      const kept = this.drafts().filter((draft) => !projects.some((row) => row.id === draft.id));
      const all = [...kept.map(({ id, name, at }) => rowOf(id, name, at)), ...projects];
      this.set({ projects: all, collections, layouts, used, limit, edited: new Set(edited) });
      const last = this.last();
      const wanted = all.find((row) => row.id === last) ?? all[0];
      if (wanted) await this.load(wanted.id);
      else if (layouts.some((each) => each.main))
        this.take({ id: this.state.id, name: NAME, rev: 0 }, this.newDoc(), false);
      this.set({ phase: 'ready' });
      this.streams.start(imports);
      void this.findFiles();
    } catch (err) {
      this.set({ phase: 'failed', problem: err instanceof Error ? err.message : null });
    }
  }

  private async load(id: string): Promise<void> {
    const project = await this.api.openProject(id).catch((err: unknown) => {
      if (err instanceof ApiError && err.status === 404 && this.draft(id)) return null;
      throw err;
    });
    // Whatever was changed in the open project while this one was on its way.
    if ((this.dirty || this.saveRun) && !(await this.saved())) return;
    if (this.ended.signal.aborted) return;
    const draft = this.draft(id);
    if (!project) {
      if (!draft) return;
      // Never saved, or deleted somewhere else: what is on this computer lives on as a new one.
      const fresh = draft.rev ? newId() : id;
      this.drop(id);
      this.set({ projects: this.state.projects.filter((row) => row.id !== id) });
      this.take({ ...draft, id: fresh, rev: 0 }, draft.doc, true);
    } else if (draft && !(sameDoc(draft.doc, project.doc) && draft.name === project.name)) {
      // Changes that never reached the server, from before a refresh or a crash.
      const ours =
        draft.rev === project.rev || draft.sent.includes(markOf(project.name, project.doc));
      this.drop(id);
      this.take({ ...draft, rev: ours ? project.rev : draft.rev }, draft.doc, true);
      if (!ours) this.set({ conflict: project });
    } else {
      this.drop(id);
      this.take(project, project.doc, false);
    }
  }

  private take(project: { id: string; name: string; rev: number }, doc: Doc, dirty: boolean): void {
    if (this.ended.signal.aborted) return;
    if (this.photo) {
      // The one that was coming up is of the project that is left now.
      clearTimeout(this.photo);
      this.photo = null;
      void this.takePicture().catch(() => undefined);
    }
    this.trying = null;
    this.player?.pause();
    this.listening?.abort();
    this.keepSpot();
    this.rev = project.rev;
    this.sent = [];
    // What it says is about the project that was open.
    if (project.id !== this.state.id) {
      this.exporter.clear();
      // A layout that is being made can still be saved, but it wasn't made for this one.
      const { making } = this.state;
      this.set({
        onePiece: false,
        apart: null,
        pictures: null,
        sizes: null,
        making: making && { ...making, use: 'none' },
      });
    }
    this.set({
      id: project.id,
      name: project.name,
      history: startHistory(doc),
      selected: null,
      picked: [],
      conflict: null,
      saving: dirty ? 'saving' : 'saved',
      loud: null,
    });
    this.dirty = dirty;
    this.last(project.id);
    if (dirty) this.keep();
    this.player?.setDoc(this.shown);
    this.seek(this.spot(project.id));
    if (dirty) this.saveSoon();
    this.piecesSoon();
    this.pictured = 0;
    if (!this.state.projects.find((row) => row.id === project.id)?.picture) this.pictureSoon();
  }

  /** Opens another project, after saving this one. */
  async open(id: string): Promise<void> {
    if (id === this.state.id || !(await this.saved())) return;
    try {
      await this.renaming;
      await this.load(id);
    } catch (err) {
      this.sorry(err);
    }
  }

  async fresh(): Promise<void> {
    if (!(await this.saved())) return;
    this.take({ id: newId(), name: NAME, rev: 0 }, this.newDoc(), false);
  }
  /** An empty project, in the default layout when there is one. */
  private newDoc(): Doc {
    const main = this.state.layouts.find((each) => each.main);
    if (!main) return blankDoc();
    const { areas, cuts } = main.layout;
    return setLayout(blankDoc(), main.shape, { areas, cuts: this.kept() ?? cuts });
  }

  async deleteProject(id: string): Promise<void> {
    let unsaved = false;
    if (id === this.state.id) {
      unsaved = this.dirty;
      // Nothing may save it again after this.
      this.dirty = false;
      if (this.timer) clearTimeout(this.timer);
      await this.saveRun;
      unsaved ||= this.dirty;
      this.dirty = false;
      if (this.photo) clearTimeout(this.photo);
      this.photo = null;
    }
    try {
      await this.api.deleteProject(id);
    } catch (err) {
      // Not there any more is fine: it was deleted elsewhere, or never saved.
      if (!(err instanceof ApiError && err.status === 404)) {
        this.sorry(err);
        if (unsaved && id === this.state.id) {
          this.dirty = true;
          this.saveSoon();
        }
        return;
      }
    }
    this.drop(id);
    const projects = this.state.projects.filter((row) => row.id !== id);
    this.set({ projects });
    void this.refreshRoom();
    if (id === this.state.id) {
      this.take({ id: newId(), name: NAME, rev: 0 }, this.newDoc(), false);
      if (projects[0]) await this.open(projects[0].id);
    }
    this.spot(id, 0);
  }

  /** Renames any project in the list. */
  async renameProject(id: string, name: string): Promise<void> {
    if (id === this.state.id) {
      this.rename(name);
      return;
    }
    const clean = name.trim().slice(0, PROJECT_NAME_MAX);
    const row = this.state.projects.find((each) => each.id === id);
    if (!clean || !row || clean === row.name) return;
    if (this.draft(id)) {
      this.say('This project has changes that aren’t saved yet. Open it first.', true);
      return;
    }
    this.renaming = (async () => {
      try {
        const { rev } = await this.api.openProject(id);
        const { updatedAt } = await this.api.saveProject(id, { rev, name: clean });
        this.putRow({ ...row, name: clean, updatedAt }, true);
      } catch (err) {
        this.sorry(err);
      }
    })();
    await this.renaming;
  }

  /** Puts a copy of a project in the list; the open one stays open. */
  async duplicate(id: string): Promise<void> {
    if (id === this.state.id && !(await this.saved())) return;
    const row = this.state.projects.find((each) => each.id === id);
    if (!row) return;
    if (id !== this.state.id && this.draft(id)) {
      this.say('This project has changes that aren’t saved yet. Open it first.', true);
      return;
    }
    try {
      const { doc, name } = await this.api.openProject(id);
      const copy = await this.api.createProject({
        id: newId(),
        name: copyName(name),
        doc,
        from: id,
      });
      // It is there now; only its picture is still asked for.
      const all = await this.api.library().catch(() => null);
      this.putRow(
        all?.projects.find((each) => each.id === copy.id) ??
          rowOf(copy.id, copy.name, copy.updatedAt),
        true,
      );
      this.say(`“${copy.name}” is in the list.`);
    } catch (err) {
      this.sorry(err);
    }
  }

  private putRow(row: ProjectRow, first: boolean): void {
    const { projects } = this.state;
    this.set({
      projects: first
        ? [row, ...projects.filter((each) => each.id !== row.id)]
        : projects.map((each) => (each.id === row.id ? row : each)),
    });
  }

  /** Where the playhead was in a project, on this computer. With a tick: it is there now. */
  private spot(id: string, tick?: number): number {
    const key = `video-editor:${this.place}:spot:${id}`;
    try {
      if (tick === undefined) return Number(localStorage.getItem(key)) || 0;
      if (tick > 0) localStorage.setItem(key, String(tick));
      else localStorage.removeItem(key);
    } catch {
      // Storage is off: it opens at its start.
    }
    return tick ?? 0;
  }
  private readonly keepSpot = (): void => {
    this.spot(this.state.id, this.at);
  };

  private async noteExported(): Promise<void> {
    const id = this.exportOf;
    try {
      if (id === this.state.id) await this.save();
      const { exportedAt } = await this.api.exported(id);
      const row = this.state.projects.find((each) => each.id === id);
      if (row) this.putRow({ ...row, exportedAt }, false);
    } catch {
      // Only the mark in the list.
    }
  }

  /** A moment after a save: a new picture of the project for the list, now and then. */
  private pictureSoon(tries = 5): void {
    if (this.photo) clearTimeout(this.photo);
    if (this.ended.signal.aborted) return;
    const wait = Math.max(1500, this.pictured + 20_000 - Date.now());
    this.photo = setTimeout(() => {
      this.photo = null;
      const { id } = this.state;
      this.takePicture()
        .then((done) => {
          if (!done && tries > 1 && id === this.state.id) this.pictureSoon(tries - 1);
        })
        .catch(() => undefined);
    }, wait);
  }
  /** False when there is nothing to show yet. */
  private async takePicture(): Promise<boolean> {
    const { id } = this.state;
    // Not of a layout that is only being tried.
    const own = this.rev > 0 && this.shown === this.doc;
    const picture = own ? await this.player?.picture() : null;
    if (!picture) return false;
    if (id === this.state.id) this.pictured = Date.now();
    const row = await this.api.setPicture(id, picture);
    const had = this.state.projects.find((each) => each.id === id);
    if (had) this.putRow({ ...had, picture: row.picture }, false);
    return true;
  }

  // ── Saving ────────────────────────────────────────────────────────────────

  /** Which project was open: in this tab, else in this browser. With an id: it is this one now. */
  private last(id?: string): string | null {
    const key = `video-editor:${this.place}:last`;
    let found: string | null = null;
    for (const store of ['localStorage', 'sessionStorage'] as const) {
      try {
        if (id) globalThis[store].setItem(key, id);
        else found = globalThis[store].getItem(key) ?? found;
      } catch {
        // Storage is off or full: the newest project opens.
      }
    }
    return found;
  }

  /** Every project has its own, so tabs and projects never take each other's away. */
  private draftKey(id: string): string {
    return `video-editor:${this.place}:draft:${id}`;
  }
  /** Keeps the open project on this computer. */
  private keep(): void {
    const { id, name } = this.state;
    const at = new Date().toISOString();
    const { me: by, rev, sent, doc } = this;
    const draft: Draft = { at, by, sent, id, rev, name, doc };
    const other = this.draft(id);
    if (other && other.by !== by) {
      // Another tab's unsaved changes to this same project: they go on as a copy.
      const copy = { ...other, id: newId(), rev: 0, sent: [], name: copyName(other.name) };
      try {
        localStorage.setItem(this.draftKey(copy.id), JSON.stringify(copy));
        this.set({
          projects: [...this.state.projects, rowOf(copy.id, copy.name, copy.at)],
        });
      } catch {
        // No room: the newest changes matter most.
      }
    }
    try {
      localStorage.setItem(this.draftKey(id), JSON.stringify(draft));
    } catch {
      // Storage is off or full: the server still has it a moment later.
    }
  }
  private drop(id: string): void {
    try {
      localStorage.removeItem(this.draftKey(id));
    } catch {
      // Then there was none.
    }
  }
  private draft(id: string): Draft | null {
    try {
      return JSON.parse(localStorage.getItem(this.draftKey(id)) ?? 'null') as Draft | null;
    } catch {
      return null;
    }
  }
  private drafts(): Draft[] {
    const start = this.draftKey('');
    const ids: string[] = [];
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key?.startsWith(start)) ids.push(key.slice(start.length));
      }
    } catch {
      // Storage is off.
    }
    return ids
      .map((id) => this.draft(id))
      .filter((draft) => draft !== null)
      .sort((a, b) => b.at.localeCompare(a.at));
  }

  /** Called with every change: kept on this computer at once, on the server a moment later. */
  private changed(): void {
    this.dirty = true;
    this.keep();
    if (this.state.saving === 'saved') this.set({ saving: 'saving' });
    this.saveSoon();
  }

  private saveSoon(after = SAVE_AFTER): void {
    if (this.timer) clearTimeout(this.timer);
    // An editor that was left has had its last save; the next one goes on.
    if (this.ended.signal.aborted) return;
    this.timer = setTimeout(() => void this.save(), after);
  }

  private save(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.saveRun ??= this.saveNow().finally(() => {
      this.saveRun = null;
    });
    return this.saveRun;
  }

  private async saveNow(): Promise<void> {
    while (this.dirty && !this.state.conflict) {
      this.dirty = false;
      const { id, name } = this.state;
      const { doc } = this;
      this.sent = [...this.sent, markOf(name, doc)].slice(-20);
      this.keep();
      try {
        const project =
          this.rev === 0
            ? await this.api.createProject({ id, name, doc })
            : await this.api.saveProject(id, { rev: this.rev, name, doc });
        // An earlier first save did arrive, only its answer didn't: what changed since goes next.
        if (!sameDoc(project.doc, doc) || project.name !== name) this.dirty = true;
        this.noteSaved(project, id);
      } catch (err) {
        const theirs = err instanceof ApiError ? err.more.project : undefined;
        if (theirs) {
          // The answer to our own save got lost: it is what we sent.
          if (sameDoc(theirs.doc, doc) && theirs.name === name) {
            this.noteSaved(theirs, id);
            continue;
          }
          // Or an earlier one did: go on from there.
          if (this.sent.includes(markOf(theirs.name, theirs.doc))) {
            this.rev = theirs.rev;
            this.dirty = true;
            continue;
          }
          this.dirty = true;
          this.set({ conflict: theirs });
          return;
        }
        this.dirty = true;
        this.set({ saving: 'held' });
        if (err instanceof ApiError && err.passing) {
          this.saveSoon(this.wait);
          this.wait = Math.min(30_000, this.wait * 2);
        } else this.sorry(err);
        return;
      }
    }
  }

  private noteSaved(project: Project, id: string): void {
    this.wait = 2000;
    if (this.state.id !== id) return;
    this.rev = project.rev;
    this.sent = [];
    const { projects, edited } = this.state;
    const row = {
      ...(projects.find((each) => each.id === id) ?? rowOf(id, '', '')),
      name: project.name,
      updatedAt: project.updatedAt,
    };
    const streams = everyClip(this.doc).flatMap(
      (clip) => this.state.assets.get(clip.asset)?.vod?.id ?? [],
    );
    this.set({
      projects: [row, ...projects.filter((each) => each.id !== id)],
      saving: this.dirty ? 'saving' : 'saved',
      ...(streams.every((each) => edited.has(each))
        ? {}
        : { edited: new Set([...edited, ...streams]) }),
    });
    if (this.dirty) {
      this.changed();
      return;
    }
    this.pictureSoon();
    // Only what was just saved: another tab may have newer changes to this project.
    const draft = this.draft(id);
    if (draft && draft.name === project.name && sameDoc(draft.doc, project.doc)) this.drop(id);
  }

  /** Saves what is left; false when that didn't work. */
  private async saved(): Promise<boolean> {
    while (this.dirty || this.saveRun) {
      await this.save();
      if (this.state.saving === 'held' || this.state.conflict) {
        this.say('This project isn’t saved yet, so it stays open. Try again in a moment.', true);
        return false;
      }
    }
    return true;
  }

  /** After a conflict: go on with the other version, or keep this one as a project of its own. */
  settleConflict(keep: 'theirs' | 'mine'): void {
    const theirs = this.state.conflict;
    if (!theirs) return;
    // From here on this one is a project of its own, or gone.
    this.drop(this.state.id);
    if (keep === 'theirs') {
      this.take(theirs, theirs.doc, false);
      return;
    }
    const { history } = this.state;
    this.rev = 0;
    this.sent = [];
    this.set({
      id: newId(),
      name: copyName(this.state.name),
      projects: this.state.projects.map((row) =>
        row.id === theirs.id ? { ...row, name: theirs.name, updatedAt: theirs.updatedAt } : row,
      ),
      conflict: null,
      history,
    });
    this.last(this.state.id);
    this.changed();
  }

  private sorry(err: unknown): void {
    this.say(err instanceof Error ? err.message : 'Something went wrong.', true);
  }

  // ── Editing ───────────────────────────────────────────────────────────────

  /** Puts a changed project in place. Changes with the same key are one step to undo. */
  apply(doc: Doc, key: string | null = null): void {
    if (doc === this.doc || this.state.phase !== 'ready') return;
    const full = tooMuch(doc);
    if (full) {
      this.say(full, true);
      return;
    }
    this.toHistory(change(this.state.history, doc, key));
  }
  /** While something is dragged: what comes in meanwhile waits, or the drag would undo it. */
  hold(): void {
    this.held ??= [];
  }
  letGo(): void {
    const { held } = this;
    this.held = null;
    held?.forEach((add) => add());
  }
  settle(): void {
    const history = settle(this.state.history);
    if (history !== this.state.history) this.set({ history });
  }
  /** What Undo and Redo are for right now: the layout that is being made, or the project. */
  get steps(): { past: readonly unknown[]; next: readonly unknown[] } {
    const { making, makingShown, history } = this.state;
    return making && makingShown ? making : history;
  }
  undo(): void {
    if (!this.stepMaking(-1)) this.step(undo(this.state.history));
  }
  redo(): void {
    if (!this.stepMaking(1)) this.step(redo(this.state.history));
  }
  private step(history: History): void {
    const before = cutsIn(this.doc, null);
    this.toHistory(history);
    // What is remembered for the next project goes along.
    const cuts = cutsIn(this.doc, null);
    if (cuts && before && JSON.stringify(cuts) !== JSON.stringify(before)) this.keepCuts(cuts);
  }

  private toHistory(history: History): void {
    if (history === this.state.history || this.state.phase !== 'ready') return;
    const there = new Set(history.now.clips.map((clip) => clip.id));
    const picked = this.state.picked.filter((id) => there.has(id));
    const { selected } = this.state;
    this.set({
      history,
      picked,
      selected: selected && there.has(selected) ? selected : (picked.at(-1) ?? null),
    });
    this.player?.setDoc(this.shown);
    if (this.at > docEnd(history.now)) this.seek(docEnd(history.now));
    this.changed();
    this.piecesSoon();
    this.listen();
  }

  /**
   * While paused: whether something that was turned up is so loud now that it
   * distorts. While playing, the player notices by itself.
   */
  private listen(): void {
    this.listening?.abort();
    const stop = new AbortController();
    this.listening = stop;
    this.set({ loud: null });
    const { doc } = this;
    const up = doc.clips.filter((clip) => gainOf(doc, clip) > 1).flatMap(stretches);
    if (!up.length) return;
    setTimeout(() => {
      void (async () => {
        for (const clip of up.sort((a, b) => a.start - b.start)) {
          if (stop.signal.aborted || this.ended.signal.aborted || this.state.playing) return;
          await this.player?.sound.loudest(
            clip,
            stop.signal,
            (peak, second) => {
              if (peak * gainOf(doc, clip) <= TOO_LOUD || stop.signal.aborted) return;
              stop.abort();
              if (this.state.playing) return;
              this.set({ loud: Math.max(clip.start, clip.start + second * TICKS - clip.in) });
            },
            LISTEN,
          );
        }
      })();
    }, 700);
  }

  rename(name: string): void {
    const clean = name.trim().slice(0, 80) || NAME;
    if (clean === this.state.name || this.state.phase !== 'ready') return;
    this.set({ name: clean });
    this.changed();
  }

  select(id: string | null): void {
    this.anchor = id;
    if (id !== this.state.selected || this.state.picked.length > 1) {
      this.set({ selected: id, picked: id === null ? [] : [id] });
    }
  }
  /** Of several that are selected, the one whose settings show. */
  lead(id: string): void {
    const { picked, selected } = this.state;
    if (!picked.includes(id)) this.select(id);
    else if (selected !== id) this.selectAll([...picked.filter((each) => each !== id), id]);
  }
  /** Where a stretch that is selected begins: what was clicked last without Shift. */
  private anchor: string | null = null;
  /** Also selects this one, or leaves it out again. */
  selectMore(id: string): void {
    this.anchor = id;
    const { picked } = this.state;
    const next = picked.includes(id) ? picked.filter((each) => each !== id) : [...picked, id];
    this.set({ picked: next, selected: next.at(-1) ?? null });
  }
  /** Selects everything from what was clicked before up to this one. */
  selectTo(id: string, lines: readonly Line[]): void {
    const from = this.anchor !== null && this.has(this.anchor) ? this.anchor : this.state.selected;
    if (from === null) {
      this.select(id);
      return;
    }
    this.anchor = from;
    const all = ops.between(this.doc, from, id, lines);
    this.set({ picked: [...all.filter((each) => each !== id), id], selected: id });
  }
  private selectAll(picked: readonly string[]): void {
    this.anchor = picked.at(-1) ?? null;
    this.set({ picked, selected: picked.at(-1) ?? null });
  }
  /** Everything that is selected: in the project's order, not that of the clicks, so copies keep what is in front. */
  get picked(): Clip[] {
    return this.doc.clips.filter((clip) => this.state.picked.includes(clip.id));
  }
  get selected(): Clip | null {
    return this.doc.clips.find((clip) => clip.id === this.state.selected) ?? null;
  }

  copy(): void {
    if (!this.selected) return;
    this.copiedFrom = { id: this.state.id, keys: this.doc.keys ?? {} };
    this.set({ copied: this.picked });
  }
  private copiedFrom: { id: string; keys: NonNullable<Doc['keys']> } | null = null;
  paste(): void {
    const from = this.copiedFrom;
    // In another project the recordings look as they did where they come from.
    const keys = from && from.id !== this.state.id ? from.keys : {};
    this.putCopies(this.state.copied, this.at, keys);
  }
  /** Puts copies on the timeline, and selects them. */
  private putCopies(clips: readonly Clip[], at: number, keys: NonNullable<Doc['keys']> = {}): void {
    const there = clips.filter((c) => !c.asset || this.state.assets.has(c.asset));
    if (there.length < clips.length) {
      this.say(
        there.length
          ? 'Some of those files were deleted, so they were left out.'
          : 'That file was deleted, so it can’t be copied.',
        true,
      );
    }
    if (!there.length) return;
    const { doc: put, ids } = ops.insertAll(this.doc, there, at, newId);
    const fresh = new Set(there.map((clip) => clip.asset));
    for (const clip of this.doc.clips) fresh.delete(clip.asset);
    const doc = [...fresh].reduce(
      (next, asset) => (keys[asset] ? setKey(next, asset, keys[asset]) : next),
      put,
    );
    this.apply(doc);
    if (this.doc === doc) this.selectAll(ids);
  }
  /** A copy of what is selected, right after it. Later videos make room for a video's copy. */
  again(): void {
    const { picked } = this;
    if (!picked.length) return;
    const videos = picked.filter(isMain);
    this.putCopies(picked, Math.max(...(videos.length ? videos : picked).map(endOf)));
  }
  cut(): void {
    const clips = ops.cutTargets(this.doc, this.state.picked, this.at);
    this.apply(clips.reduce((doc, clip) => ops.split(doc, clip.id, this.at, newId()), this.doc));
  }
  remove(): void {
    // The last one first: then what comes after them only moves for what is before it.
    const last = this.picked.sort((a, b) => b.start - a.start);
    this.apply(last.reduce((doc, clip) => ops.remove(doc, clip.id), this.doc));
  }

  private putIn(doc: Doc, clip: Clip): void {
    this.apply(doc);
    if (this.doc === doc) this.select(clip.id);
  }

  private clipOf(asset: Asset, line: Line): Clip {
    const { pick } = asset.meta;
    const whole = asset.kind === 'image' ? IMAGE_TICKS : Math.min(MAX_TICKS, lengthOf(asset));
    const from = pick ? Math.min(whole - 1, Math.round(pick.from * TICKS)) : 0;
    const len = pick ? Math.max(1, Math.round(pick.length * TICKS)) : whole;
    return {
      id: newId(),
      line,
      asset: asset.id,
      start: 0,
      len: Math.min(len, whole - from),
      in: from,
      volume: 1,
      muted: false,
    };
  }

  /** A copy of what sits on the videos, at the same moment, in the same place and size. */
  twin(ids: readonly string[]): void {
    const clips = this.doc.clips.filter((clip) => ids.includes(clip.id) && canPlace(clip));
    if (!clips.length) return;
    const from = Math.min(...clips.map((clip) => clip.start));
    const copies = ops.insertAll(this.doc, clips, from, newId);
    const doc = ops.setLocked(copies.doc, copies.ids, false);
    this.apply(doc);
    if (this.doc !== doc) return;
    this.selectAll(copies.ids);
    this.say(
      copies.ids.length > 1
        ? 'The copies are right on top of the originals. Drag them to move them.'
        : 'The copy is right on top of the original. Drag it to move it.',
    );
  }

  /** Puts a ready-made shape in the video at the playhead. */
  addFigure(kind: FigureKind, where?: Where): void {
    if (this.held || this.state.phase !== 'ready') return;
    const { w, h, hollow } = figureOf(kind);
    const by = unitOf(frameOf(this.doc));
    const line = { colour: FIGURE_COLOUR, w: Math.max(1, (hollow ?? 0) * by) };
    const end = docEnd(this.doc);
    const clip: Clip = {
      id: newId(),
      line: 'element',
      asset: '',
      start: 0,
      len: IMAGE_TICKS,
      in: 0,
      volume: 1,
      muted: false,
      figure: { kind, ...(hollow ? { line } : { fill: FIGURE_COLOUR }) },
      place: {
        x: 0.5,
        y: 0.5,
        ...where?.spot,
        w: Math.max(1, w * by),
        h: Math.max(1, h * by),
        turn: 0,
      },
    };
    const at = where?.at ?? (this.at < end ? this.at : Math.max(0, end - clip.len));
    this.putIn(ops.insert(this.doc, clip, at, newId()), clip);
  }
  /** The same `key` is one step to undo. */
  changeFigure(
    ids: readonly string[],
    patch: Partial<FigureLook>,
    key: string | null = null,
  ): void {
    this.apply(ops.setFigure(this.doc, ids, patch), key && `figure:${ids.join()}:${key}`);
  }
  /** With an outline or without. Each keeps its own colour; what was only an outline is filled with that. */
  outline(ids: readonly string[], line: FigureLook['line']): void {
    const to = (look: FigureLook) =>
      line ? { line } : { line, fill: look.fill ?? look.line?.colour };
    this.apply(ops.setFigure(this.doc, ids, to));
  }
  /** How thick the lines among these are: of those only the length is dragged. */
  thicken(ids: readonly string[], h: number): void {
    const doc = ids.reduce((next, id) => {
      const clip = next.clips.find((each) => each.id === id);
      if (!clip?.place || !clip.figure || !figureOf(clip.figure.kind).long) return next;
      return ops.setPlace(next, id, { ...clip.place, h });
    }, this.doc);
    this.apply(doc, `thick:${ids.join()}`);
  }

  /** What `arrange` would make of it: the same project when they can't go there. */
  arranged(ids: readonly string[], way: ops.Way): Doc {
    return ops.arrange(
      this.doc,
      ids,
      way,
      (clip) => sizeOf(clip, this.state.assets.get(clip.asset)?.meta) !== null,
    );
  }
  /** To the front or the back, one step or all the way. */
  arrange(ids: readonly string[], way: ops.Way): void {
    const isBehind = (doc: Doc) =>
      doc.clips.some((clip) => ids.includes(clip.id) && (clip.z ?? clip.over ?? 0) < 0);
    const was = isBehind(this.doc);
    this.apply(this.arranged(ids, way));
    const is = isBehind(this.doc);
    if (!is && this.state.notice?.text === BEHIND) this.hush();
    if (!was && is && lineClips(this.doc, 'video').length) this.say(BEHIND);
  }
  lock(ids: readonly string[], on: boolean): void {
    this.apply(ops.setLocked(this.doc, ids, on));
  }

  /** Puts a file on the timeline. Without a place, videos go at the end and the rest at the playhead. */
  add(id: string, where?: Where): void {
    if (this.held) {
      this.held.push(() => this.add(id, where));
      return;
    }
    if (id.startsWith(FIGURE_DRAG)) {
      const kind = id.slice(FIGURE_DRAG.length);
      if (Object.hasOwn(FIGURES, kind)) this.addFigure(kind as FigureKind, where);
      return;
    }
    const asset = this.state.assets.get(id);
    if (!asset) return;
    const fits = where?.line && TAKES[where.line].includes(asset.kind);
    const line = fits ? where.line! : DEFAULT_LINE(asset.kind, asset.meta.duration);
    const clip = this.clipOf(asset, line);
    const at = where?.at ?? null;
    if (line === 'video' && at === null) {
      this.putIn(ops.append(this.doc, clip), clip);
      return;
    }
    const end = docEnd(this.doc);
    // With the playhead at the very end it goes on the last bit, not after the video.
    const place = at ?? (this.at < end ? this.at : Math.max(0, end - clip.len));
    let doc =
      line === 'video' && where?.row && mainClips(this.doc).length
        ? ops.toRow(
            { ...this.doc, clips: [...this.doc.clips, clip] },
            clip.id,
            where.row,
            place,
            '',
          )
        : ops.insert(this.doc, clip, place, newId());
    if (where?.spot && canPlace(clip) && asset.meta.width) {
      const frame = frameOf(doc);
      const spot = placeOf(spotOf(clip, asset.meta, frame), frame);
      doc = ops.setPlace(doc, clip.id, { ...spot, ...where.spot });
    }
    this.putIn(doc, clip);
    this.isUnder(clip.id);
  }
  /** Says why there may be nothing to see of a video that was just put under the others. */
  isUnder(id: string): void {
    const clip = this.doc.clips.find((each) => each.id === id);
    if (clip?.over !== undefined && clip.over < 0 && mainClips(this.doc).length) this.say(BEHIND);
  }

  /** Moves, resizes or turns a sticker on the picture. The same `key` is one step to undo. */
  putAt(id: string, to: Place, key: string): void {
    this.apply(ops.setPlace(this.doc, id, to), `place:${id}:${key}`);
  }

  // ── Effects ───────────────────────────────────────────────────────────────

  /** Puts an effect on the videos at the playhead, and shows it. */
  addEffect(kind: EffectKind): void {
    const end = docEnd(this.doc);
    if (this.held || !end) return;
    const { len, effect } = NEW_EFFECT[kind];
    // With the playhead at the very end it goes on the last bit.
    const start = end - this.at < MIN_LEN ? Math.max(0, end - len) : this.at;
    const clip: Clip = {
      id: newId(),
      line: 'effect',
      asset: '',
      start,
      len: Math.max(MIN_LEN, Math.min(len, end - start)),
      in: 0,
      volume: 1,
      muted: false,
      effect,
    };
    this.putIn({ ...this.doc, clips: [...this.doc.clips, clip] }, clip);
    if (!this.has(clip.id)) return;
    if (kind === 'to') this.aim(clip.id);
    else this.tryOut(clip.id);
  }
  /** The same `key` is one step to undo. */
  changeEffect(ids: readonly string[], patch: Partial<Effect>, key: string | null = null): void {
    this.apply(ops.setEffect(this.doc, ids, patch), key && `effect:${ids.join()}:${key}`);
  }
  /** Without a `key` it was chosen with a click, so it has to show on a cut piece too. */
  changeFx(ids: readonly string[], patch: Partial<Fx>, key: string | null = null): void {
    const doc = ops.setFx(this.doc, ids, patch, key === null);
    this.apply(doc, key && `fx:${ids.join()}:${key}`);
  }
  /** Points a zoom at a spot on the preview; null when that is done. */
  aim(id: string | null): void {
    const clip = this.doc.clips.find((each) => each.id === id);
    if (!clip) {
      this.set({ aiming: null });
      return;
    }
    this.pause();
    if (this.at < clip.start || this.at >= endOf(clip)) this.seek(clip.start);
    this.set({ aiming: clip.id, selected: clip.id, picked: [clip.id] });
  }
  /** Starts drawing a path for a sticker on the preview; null when that is done. */
  trace(id: string | null, pin: Pin = 'c'): void {
    const clip = this.doc.clips.find((each) => each.id === id);
    if (!clip) {
      this.set({ tracing: null });
      return;
    }
    this.pause();
    if (this.at < clip.start || this.at >= endOf(clip)) this.seek(clip.start);
    this.set({ aiming: null, tracing: { id: clip.id, pin }, selected: clip.id, picked: [clip.id] });
  }
  /** Where that point of a sticker sits without its effects, in the sizes of SIZE. */
  homeOf(clip: Clip, pin: Pin): { x: number; y: number } | null {
    const size = sizeOf(clip, this.state.assets.get(clip.asset)?.meta);
    return size && pinOf(spotOf(clip, size, frameOf(this.doc)), pin);
  }
  /** Another point goes along the path: the path itself stays where it is on the picture. */
  changePin(id: string, pin: Pin): void {
    const clip = this.doc.clips.find((each) => each.id === id);
    const path = clip?.fx?.path;
    if (!clip || !path || path.pin === pin) return;
    const was = this.homeOf(clip, path.pin);
    const now = this.homeOf(clip, pin);
    if (!was || !now) return;
    const { w, h } = canvasOf(this.doc);
    // A smaller path is smaller around where the point sits: it has to end up in the same place.
    const by = Math.max(path.by, 0.01);
    const [x, y] = [(was.x - now.x) / w / by, (was.y - now.y) / h / by];
    const points = path.points.map(
      ([t, px, py]) => [t, offBy(px + x), offBy(py + y)] as [number, number, number],
    );
    this.changeFx([id], { path: { ...path, pin, points } }, 'pin');
    this.settle();
  }
  /**
   * Plays what has the effect, and goes back to where the playhead was. Of
   * something long only the beginning or the end, when that is what changed.
   */
  tryOut(id: string, what: 'all' | 'start' | 'end' = 'all'): void {
    const clip = this.doc.clips.find((each) => each.id === id);
    if (!clip || clip.start >= docEnd(this.doc)) return;
    // Pressed again before it was done: back to where it was at first.
    const was = this.trying?.back ?? this.at;
    this.pause();
    // Where it can be seen, not halfway appearing.
    const { leave } = edgesOf(clip.fx, clip.len);
    const first = Math.ceil(clip.start + arrival(clip.fx, clip.len));
    const last = Math.max(first, Math.floor(endOf(clip) - leave) - 1);
    const back = clip.effect ? was : Math.min(last, Math.max(first, was));
    const from = what === 'end' ? Math.max(clip.start, last - TICKS) : clip.start;
    this.seek(from);
    // A path is shown to its end.
    const path = clip.fx?.path ? pathTime(clip.fx.path) + TICKS / 2 : 0;
    this.trying = { id, back, until: what === 'start' ? from + Math.max(TRY, path) : Infinity };
    this.play();
  }
  private trying: { id: string; back: number; until: number } | null = null;
  /** Called with every move of the playhead. */
  private afterTrying(): void {
    const { trying } = this;
    if (!trying) return;
    const clip = this.doc.clips.find((each) => each.id === trying.id);
    const end = Math.min(clip ? endOf(clip) : 0, trying.until, docEnd(this.doc));
    if (this.at < end) return;
    this.trying = null;
    // After the player is done with this picture.
    queueMicrotask(() => {
      if (this.ended.signal.aborted) return;
      this.player?.pause();
      this.seek(trying.back);
    });
  }

  /** How much of a clip's file there is, in ticks. */
  fileLength(clip: Clip): number {
    if (!clip.asset) return MAX_TICKS;
    const asset = this.state.assets.get(clip.asset);
    return asset ? Math.min(MAX_TICKS, lengthOf(asset)) : clip.in + clip.len;
  }

  // ── Playing ───────────────────────────────────────────────────────────────

  toggle(): void {
    this.trying = null;
    this.player?.toggle();
  }
  play(): void {
    void this.player?.play();
  }
  pause(): void {
    this.trying = null;
    this.player?.pause();
  }
  seek(tick: number): void {
    this.trying = null;
    if (this.player) this.player.seek(tick);
    else {
      this.at = Math.max(0, Math.min(docEnd(this.doc), Math.round(tick)));
      for (const ticker of this.tickers) ticker(this.at);
    }
  }
  /** Only what is heard here; never part of the project. */
  setPreviewVolume(volume: number): void {
    this.volume = volume;
    this.player?.setVolume(volume);
    this.listener.setVolume(volume);
  }
  /** Plays a sound from the library by itself; null, or the same one again, stops it. */
  hear(id: string | null): void {
    const { hearing } = this.state;
    if (hearing === null && id === null) return;
    this.listener.stop();
    const file = id && id !== hearing ? this.source(id) : null;
    this.set({ hearing: file ? id : null });
    if (!file) return;
    this.pause();
    this.listener.start(file);
  }
  /** Where a whole file can be read: on this computer, or the address of what is saved. */
  private source(id: string): File | string | null {
    const saved = this.state.assets.get(id)?.files.find(isComplete);
    return this.sources.local(id) ?? (saved ? this.api.url(saved.id) : null);
  }
  /** Goes through a clip's sound, telling the loudest level found so far. */
  loudest(clip: Clip, signal: AbortSignal, report: (peak: number) => void): void {
    void this.player?.sound.loudest(clip, signal, report);
  }

  // ── Pages ─────────────────────────────────────────────────────────────────

  /** Of pages that were open: where the playhead was, and what showed there. */
  private readonly places = new WeakMap<Page, number>();
  private readonly shots = new WeakMap<Page, Promise<string | null>>();
  private placeIn(page: Page): number {
    return Math.min(this.places.get(page) ?? 0, Math.max(0, docEnd(page) - 1));
  }

  openPage(index: number): void {
    const to = pagesOf(this.doc)[index];
    // Not a step of its own: undo takes back what was changed, on whichever page that was.
    if (to) this.turn(openPage(this.doc, index), this.placeIn(to), false);
  }
  /** The same page again after this one, or an empty one. It opens. */
  addPage(after: number, how: 'copy' | 'empty'): void {
    if (pagesOf(this.doc).length >= MAX_PAGES) {
      this.say(`A project can have ${MAX_PAGES} pages at most.`, true);
      return;
    }
    const from = pagesOf(this.doc)[after];
    if (!from) return;
    const own = after === pageOf(this.doc) ? this.at : this.placeIn(from);
    const at = how === 'copy' ? own : 0;
    this.turn(addPage(this.doc, after, how, newId), at, true);
  }
  removePage(index: number): void {
    const next = removePage(this.doc, index);
    if (next === this.doc) return;
    if (index === pageOf(this.doc)) {
      const to = pagesOf(this.doc)[pagesOf(this.doc)[index + 1] ? index + 1 : index - 1]!;
      this.turn(next, this.placeIn(to), true);
    } else this.apply(next);
    this.say(`Page ${index + 1} is gone. Undo brings it back.`);
  }
  /** To another page. */
  private turn(doc: Doc, at: number, step: boolean): void {
    if (doc === this.doc || this.held || this.state.phase !== 'ready') return;
    const full = tooMuch(doc);
    if (full) {
      this.say(full, true);
      return;
    }
    this.pause();
    const { clips } = this.doc;
    const left = doc.pages?.find((page) => page.clips === clips);
    const was = { at: this.at, shot: this.shotNow() };
    const { making } = this.state;
    this.set({
      selected: null,
      picked: [],
      aiming: null,
      tracing: null,
      onePiece: false,
      pictures: null,
      sizes: null,
      making: making && { ...making, use: 'none' },
    });
    const { history } = this.state;
    this.toHistory(step ? change(history, doc) : { ...history, now: doc, key: null });
    if (left) {
      this.places.set(left, was.at);
      this.shots.set(left, Promise.resolve(was.shot));
    }
    this.seek(at);
  }
  /** A small picture of the open page, as it is on the preview now. */
  shotNow(): string | null {
    return this.player?.shot(SHOT) || null;
  }
  /** One of a page that isn't open. Made once, one after the other. */
  shotOf(page: Page): Promise<string | null> {
    const had = this.shots.get(page);
    if (had) return had;
    const make = async () => {
      const doc: Doc = { v: 1, ...page };
      const picture = this.placeIn(page);
      const made = await smallPicture({ ...this.jobFor(doc), picture, small: SHOT });
      return made && dataUrl(made);
    };
    const made = this.shooting.then(make, make);
    this.shooting = made.catch(() => null);
    this.shots.set(page, made);
    return made;
  }
  private shooting: Promise<unknown> = Promise.resolve();

  // ── Exporting ─────────────────────────────────────────────────────────────

  /** Files this project needs that are neither here nor on the server. */
  get lacking(): Asset[] {
    const clips = this.state.apart === 'pages' ? everyClip(this.doc) : this.doc.clips;
    const ids = new Set(clips.filter((clip) => !this.sources.has(clip)).map((clip) => clip.asset));
    return [...this.state.assets.values()].filter((asset) => ids.has(asset.id));
  }

  /** Whether an export would share the graphics card with a stream. Not knowing is no. */
  async isLive(): Promise<boolean> {
    return Promise.race([
      this.api.live().catch(() => false),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 4000)),
    ]);
  }

  exportApart(apart: Apart): void {
    this.set({ apart });
  }
  /** Whether pictures are made instead of videos. Until somebody chooses, what the canvas is for. */
  get asPicture(): boolean {
    return this.state.pictures ?? this.doc.shape === 'picture';
  }
  exportPictures(pictures: boolean): void {
    this.set({ pictures });
  }
  /**
   * What an export makes now: the whole project, or each piece of video with everything on
   * it, or each page. A picture is of what shows at the playhead, or from the middle of
   * each piece.
   */
  get parts(): { name: string; from: number; doc: Doc; picture?: number }[] {
    const { name, apart } = this.state;
    const now = Math.max(0, Math.min(this.at, docEnd(this.doc) - 1));
    if (apart === 'pages' && this.doc.pages) {
      const open = pageOf(this.doc);
      return pagesOf(this.doc).flatMap((page, i) => {
        const doc: Doc = { v: 1, ...page };
        if (!docEnd(doc)) return [];
        const picture = i === open ? now : this.placeIn(page);
        const part = { name: `${name} - page ${i + 1}`, from: 0, doc };
        return [this.asPicture ? { ...part, picture } : part];
      });
    }
    const doc = alone(this.doc);
    const videos = mainClips(doc);
    const whole = apart !== 'cuts' || videos.length < 2;
    if (this.asPicture) {
      if (whole) return [{ name, from: 0, doc, picture: now }];
      return videos.map((clip, i) => ({
        name: `${name} - cut ${i + 1}`,
        from: 0,
        doc,
        picture: clip.start + Math.floor(clip.len / 2),
      }));
    }
    if (whole) return [{ name, from: 0, doc }];
    return videos.map((clip, i) => ({
      name: `${name} - cut ${i + 1}`,
      from: clip.start,
      doc: ops.partOf(doc, clip.start, endOf(clip)),
    }));
  }

  /** Makes the video of the project as it is now; what is changed after this isn't in it. */
  export(): void {
    const { parts } = this;
    if (this.state.phase !== 'ready' || this.exporter.running) return;
    if (!parts.some(({ doc }) => docEnd(doc))) return;
    this.exportOf = this.state.id;
    this.pause();
    void this.exporter.start(
      parts.map(({ name, from, doc, picture }) => ({
        name,
        from,
        job: { ...this.jobFor(doc), picture },
      })),
    );
  }
  /** What the worker needs to make something of it. */
  private jobFor(doc: Doc): Omit<ExportJob, 'store'> {
    const used = new Set(doc.clips.map((clip) => clip.asset));
    return {
      doc,
      assets: [...this.state.assets.values()].filter((asset) => used.has(asset.id)),
      files: [...used].flatMap((id): [string, File][] => {
        const file = this.sources.local(id);
        return file ? [[id, file]] : [];
      }),
      url: this.api.url(''),
    };
  }
  cancelExport(): void {
    this.exporter.cancel();
  }
  clearExport(): void {
    this.exporter.clear();
  }
  /** Saves a finished video, or all of them in a folder; call it from a click. */
  async saveExport(which: number | 'all'): Promise<void> {
    try {
      const name = await this.exporter.save(which);
      if (name) this.say(which === 'all' ? `Saved them all in “${name}”.` : `Saved “${name}”.`);
    } catch (err) {
      console.warn('[editor] saving failed:', err);
      this.say(whyNot(err), true);
    }
  }

  /** The most frames a second the project's videos have; 0 without a video. */
  async originalSpeed(): Promise<number> {
    let best = 0;
    for (const id of new Set(
      this.doc.clips.filter((c) => c.line === 'video').map((c) => c.asset),
    )) {
      const first = this.doc.clips.find((clip) => clip.asset === id)!.in / TICKS;
      // Can't be read right now: then there is nothing to say about its speed.
      const fps = await this.sources
        .at(id, first)
        .then(({ media }) => media.speed())
        .catch(() => Infinity);
      best = Math.max(best, fps);
    }
    return best;
  }

  // ── Layouts ───────────────────────────────────────────────────────────────

  /** Shows the whole recording at the playhead on a small canvas, to point out parts of it. */
  mirror(canvas: HTMLCanvasElement): () => void {
    this.mirrored = canvas;
    const stop = this.player?.mirror(canvas);
    return () => {
      if (this.mirrored === canvas) this.mirrored = null;
      stop?.();
    };
  }
  private mirrored: HTMLCanvasElement | null = null;

  /** Where the facecam is in the recordings: mostly the same place, so it is kept on this computer. */
  private get cutsKey(): string {
    return `video-editor:${this.place}:cuts`;
  }
  private keepCuts(cuts: Cuts): void {
    try {
      localStorage.setItem(this.cutsKey, JSON.stringify(cuts));
    } catch {
      // Storage is off: it has to be pointed out in every project.
    }
  }
  private kept(): Cuts | null {
    try {
      const kept = cutsSchema.safeParse(JSON.parse(localStorage.getItem(this.cutsKey) ?? 'null'));
      return kept.success ? kept.data : null;
    } catch {
      return null;
    }
  }
  /** Where each part is: as in the project, else as it was the last time, else as saved with a layout. */
  cutsFor(clip: Clip | null, saved: Cuts = USUAL_CUTS): Cuts {
    return cutsIn(this.doc, clip) ?? this.kept() ?? saved;
  }

  onlyOne(onePiece: boolean): void {
    this.set({ onePiece });
  }
  /**
   * Puts all videos in a layout, or only these pieces. A layout says where things
   * go; where the facecam is in the recording stays as it was.
   */
  useLayout(
    shape: Doc['shape'],
    { areas, back, cuts }: Pick<Layout, 'areas'> & { back?: Back; cuts?: Cuts },
    pieces: readonly string[] | null = null,
  ): void {
    const doc = this.laid(
      shape,
      (clip) => ({ areas: [...areas], cuts: this.cutsFor(clip, cuts) }),
      pieces,
      back,
    );
    if (back) this.behind(doc, back, pieces);
    else this.apply(doc);
  }
  /** The project with this layout; what is behind the parts stays as it was unless that is told. */
  private laid(
    shape: Doc['shape'],
    layout: Layout | ((clip: Clip | null) => Layout),
    pieces: readonly string[] | null,
    back?: Back,
  ): Doc {
    const { doc } = this;
    const start = shape === 'picture' ? doc : setFrame(doc, shape);
    const clips = pieces ? doc.clips.filter((clip) => pieces.includes(clip.id)) : [null];
    return clips.reduce((next, clip) => {
      const to = typeof layout === 'function' ? layout(clip) : layout;
      const from = layoutOf(doc, clip);
      return setLayout(next, shape, withBack(to, back ?? backOf(from), from), clip?.id ?? null);
    }, start);
  }
  /** A video that way up, or a picture of that size. */
  useFrame(frame: Frame): void {
    this.apply(setFrame(this.doc, frame));
    this.set({ sizes: null, pictures: null });
  }
  /** The Layout tab shows the sizes for pictures, instead of the layouts for videos. */
  get inSizes(): boolean {
    return this.state.sizes ?? this.doc.shape === 'picture';
  }
  showSizes(sizes: boolean): void {
    this.set({ sizes });
  }
  /** Keeps a size under a name, to use in any project. */
  saveSize(name: string, size: Canvas, id = newId()): Promise<boolean> {
    const layout = { areas: [], cuts: USUAL_CUTS, size };
    return this.saveLayout({ id, name: name.trim(), shape: 'picture', layout });
  }
  /** What is behind the parts: in all videos, or only in these pieces. */
  useBack(back: Back, pieces: readonly string[] | null): void {
    this.behind(setBack(this.doc, pieces, back, this.cutsFor(null)), back, pieces);
  }
  /** Paused, and with a loading circle when something has to be taken out of a recording for it. */
  private behind(to: Doc, back: Back, pieces: readonly string[] | null): void {
    const doc = this.without(to, back, pieces);
    if (back === 'clear' || doc !== to) this.pause();
    this.apply(doc);
    if (back === 'clear' || doc !== to) void this.work('Removing the background…');
  }
  /** Shows a loading circle until the preview shows what was just changed. */
  private async work(words: string): Promise<void> {
    const { player } = this;
    if (!player) return;
    const mine = (this.worked += 1);
    this.set({ working: words });
    const least = new Promise((resolve) => setTimeout(resolve, SEEN));
    await Promise.all([player.settled(), least]);
    if (this.worked === mine) this.set({ working: null });
  }
  private worked = 0;
  /** While a colour for it is being picked: one step to undo until that is settled. */
  tintBack(colour: Hex, pieces: readonly string[] | null): void {
    this.apply(setBack(this.doc, pieces, colour, this.cutsFor(null)), 'tint');
  }
  /**
   * A recording with a plain background of its own would hide the new one, so
   * that is taken away along with it. Only what the playhead is on can be seen.
   */
  private without(doc: Doc, back: Back, pieces: readonly string[] | null): Doc {
    if (back === 'black' || back === 'blur') return doc;
    const edge = this.player?.edge();
    if (!edge?.plain || doc.keys?.[edge.asset]) return doc;
    const used = doc.clips.some(
      (clip) => isMain(clip) && clip.asset === edge.asset && (!pieces || pieces.includes(clip.id)),
    );
    return used ? setKey(doc, edge.asset, { colour: edge.colour, by: usualBy(edge.colour) }) : doc;
  }
  /** Takes the background of a recording away, whatever it looks like, or puts it back. */
  takeAway(asset: string, on: boolean): void {
    if (on) this.pause();
    const colour = (on && this.player?.edgeOf(asset)?.colour) || '#000000';
    const doc = setKey(this.doc, asset, on ? { colour, by: usualBy(colour) } : null);
    this.apply(this.opened(doc, on));
    if (on) void this.work('Removing the background…');
  }
  /**
   * Black behind what just became see-through would look as if nothing went, also
   * in the export. So where nothing else was chosen it becomes transparent, and
   * black again when the recording gets its own background back.
   */
  private opened(doc: Doc, on: boolean): Doc {
    const videos = mainClips(doc);
    if (!on) {
      const isLast = !videos.some((clip) => doc.keys?.[clip.asset]);
      const own = doc.layouts && this.cleared.has(doc.layouts);
      return isLast && own && videos.every((c) => layoutOf(doc, c)?.clear) ? fillBack(doc) : doc;
    }
    const isCovered = doc.clips.some(({ z, over }) => (z ?? over ?? 0) < 0);
    if (!videos.length || isCovered || !videos.every((c) => isBlack(layoutOf(doc, c)))) return doc;
    this.say(CLEARED);
    const next = setBack(doc, null, 'clear', this.cutsFor(null));
    if (next.layouts && next.layouts !== doc.layouts) this.cleared.add(next.layouts);
    return next;
  }
  /** The layouts as they were when they became transparent by themselves: anything chosen since is another one. */
  private readonly cleared = new WeakSet<NonNullable<Doc['layouts']>>();
  /** Makes the black behind a recording transparent; other pieces keep the background they have. */
  openBehind(asset: string): void {
    const black = mainClips(this.doc).filter((c) => isBlack(layoutOf(this.doc, c)));
    const all = black.length === mainClips(this.doc).length;
    const ids = black.filter((clip) => clip.asset === asset).map((clip) => clip.id);
    this.useBack('clear', all ? null : ids);
  }

  /** What an export has behind it: transparent, or what was there before that. Of every page when those are exported. */
  exportBack(clear: boolean): void {
    const { doc } = this;
    const edit = (page: Doc): Doc =>
      clear ? setBack(page, null, 'clear', this.cutsFor(null)) : fillBack(page);
    this.pause();
    this.apply(this.state.apart === 'pages' ? onPages(doc, edit) : edit(doc));
    void this.work(clear ? 'Removing the background…' : 'Changing the background…');
  }
  /** Whatever it is: looked at where it is on the timeline, for its colour has to be seen. */
  async removeBack(clip: Clip, on: boolean): Promise<void> {
    if (!isMain(clip)) return this.cutOut(clip, on);
    if (on) {
      this.pause();
      const { id } = this.state;
      if (this.at < clip.start || this.at >= endOf(clip)) this.seek(clip.start);
      await this.player?.settled();
      if (this.state.id !== id) return;
    }
    this.takeAway(clip.asset, on);
  }
  /** How they look. The same `key` is one step to undo. */
  changeLook(ids: readonly string[], patch: Partial<Looks>, key: string | null = null): void {
    this.apply(ops.setLook(this.doc, ids, patch), key && `look:${ids.join()}:${key}`);
  }
  changeSee(ids: readonly string[], see: number): void {
    this.apply(ops.setSee(this.doc, ids, see), `see:${ids.join()}`);
  }
  /** Where something sits without its effects; null when nothing of it can be put anywhere. */
  spotOf(clip: Clip): Spot | null {
    const size = canPlace(clip) && sizeOf(clip, this.state.assets.get(clip.asset)?.meta);
    return size ? spotOf(clip, size, frameOf(this.doc)) : null;
  }
  /** Puts it there. `free`: with a height of its own. */
  putSpot(id: string, spot: Spot, free: boolean, key: string): void {
    this.putAt(id, placeOf(spot, frameOf(this.doc), free), key);
  }

  /** The same for a sticker or alert: of a picture what is around it goes, of a video one colour. */
  async cutOut({ id: clip, asset, start, len }: Clip, on: boolean): Promise<void> {
    if (!on) {
      this.apply(setKey(this.doc, asset, null));
      return;
    }
    this.pause();
    const { id } = this.state;
    if (this.player) this.set({ working: 'Removing the background…' });
    // It has to be seen: for what colour is around it, and for what becomes of it.
    if (!seenAt(this.doc, this.at).some((each) => each.id === clip)) {
      this.seek(start + Math.min(TICKS / 2, len >> 1));
    }
    await this.player?.settled();
    const file = this.state.assets.get(asset);
    const edge = this.player?.edgeOf(asset);
    if (!file || this.state.id !== id || !edge || edge.bare) {
      this.set({ working: null });
      if (edge?.bare)
        this.say('There is nothing around it to remove: that is see-through already.');
      else if (file && this.state.id === id) this.say('It couldn’t be read. Try that again.', true);
      return;
    }
    const { colour } = edge;
    const key: Key =
      file.kind === 'image'
        ? { colour, by: EDGES_BY, edges: true }
        : { colour, by: usualBy(colour) };
    this.apply(setKey(this.doc, asset, key));
    await this.work('Removing the background…');
  }
  changeKey(asset: string, patch: Partial<Key>): void {
    const key = this.doc.keys?.[asset];
    // What is being set has to be looked at closely.
    if (key) this.pause();
    if (key) this.apply(setKey(this.doc, asset, { ...key, ...patch }), `key:${asset}`);
  }
  /** Points out where a part is in the recording. The same `key` is one step to undo. */
  pointOut(id: string | null, part: Part, rect: Rect, key: string): void {
    const clip = () => this.doc.clips.find((each) => each.id === id) ?? null;
    this.dragged(setCut(this.doc, clip(), part, rect), `cut:${part}:${key}`);
    this.keepCuts(this.cutsFor(clip()));
  }
  /**
   * Puts the parts in other places on the picture. Seen on this piece of video:
   * that is the only one that changes when it has a layout of its own, or when
   * layouts are being chosen for one piece.
   */
  placeAreas(id: string | null, areas: Layout['areas'], key: string): void {
    const clip = this.doc.clips.find((each) => each.id === id) ?? null;
    if (id !== null && !clip) return;
    const step = `area:${key}`;
    const before = this.before(step);
    const was = before?.clips.find((each) => each.id === id) ?? null;
    // Back where it was, a piece doesn't keep the layout of its own it got on the way.
    const back = before && sameAreas(layoutOf(before, was)?.areas ?? [], areas);
    this.apply(back ? before : setAreas(this.doc, clip, areas, this.choosingOne), step);
  }
  /** Whether a layout is for one piece of video; only a question when there are more. */
  get choosingOne(): boolean {
    return this.state.onePiece && mainClips(this.doc).length > 1;
  }
  /** Dragged back, or called off: as if nothing happened. */
  private dragged(next: Doc, step: string): void {
    const before = this.before(step);
    this.apply(before && sameDoc(before, next) ? before : next, step);
  }
  /** The project before this drag, once it changed something. */
  private before(step: string): Doc | undefined {
    const { history } = this.state;
    return history.key === step ? history.past.at(-1) : undefined;
  }

  /** Begins to make a layout, or to change a saved one. */
  make(
    from: Pick<Making, 'id' | 'name' | 'shape' | 'isNew' | 'use'> & {
      areas: Layout['areas'];
      cuts?: Cuts;
    },
  ): void {
    const { areas, use, ...rest } = from;
    const piece = typeof use === 'object' ? use.pieces[0] : null;
    const clip = this.doc.clips.find((each) => each.id === piece) ?? null;
    const cuts = this.cutsFor(clip, from.cuts);
    this.select(null);
    const layout = { areas: [...areas], cuts };
    this.setMaking({
      making: { ...rest, use, layout, cuts, at: null, past: [], next: [], key: null },
    });
  }
  stopMaking(): void {
    this.setMaking({ making: null });
  }
  /** The same `key` is one step to undo. */
  changeMaking(
    patch: Partial<Pick<Making, 'name' | 'shape' | 'layout' | 'at'>>,
    key: string | null = null,
  ): void {
    const { making } = this.state;
    if (!making) return;
    let to: Making = { ...making, ...patch };
    if (!sameLook(making, to)) {
      const { shape, layout, past } = making;
      const going = key !== null && key === making.key;
      if (!going) to = { ...to, past: [...past, { shape, layout }], next: [], key };
      // Dragged back, or called off: as if nothing happened.
      else if (sameLook(past.at(-1), to)) to = { ...to, past: past.slice(0, -1), key: null };
    }
    this.setMaking({ making: to });
  }
  /** The next change is a step of its own. */
  settleMaking(): void {
    const { making } = this.state;
    if (making?.key) this.set({ making: { ...making, key: null } });
  }
  private stepMaking(way: -1 | 1): boolean {
    const { making, makingShown } = this.state;
    if (!making || !makingShown) return false;
    const { shape, layout, past, next } = making;
    const look = way < 0 ? past.at(-1) : next[0];
    if (!look) return true;
    const now = { shape, layout };
    this.setMaking({
      making: {
        ...making,
        ...look,
        ...(way < 0
          ? { past: past.slice(0, -1), next: [now, ...next] }
          : { past: [...past, now], next: next.slice(1) }),
        at: null,
        key: null,
      },
    });
    return true;
  }
  showMaking(makingShown: boolean): void {
    this.setMaking({ makingShown });
  }
  private setMaking(patch: Partial<Pick<State, 'making' | 'makingShown'>>): void {
    this.set(patch);
    this.player?.setDoc(this.shown);
  }

  /** Done: saves the layout, uses it, and puts a new one in this collection. */
  async saveMaking(collection: string | null): Promise<void> {
    const { making } = this.state;
    if (!making) return;
    const { id, isNew, shape, layout } = making;
    const was = this.state.layouts.find((each) => each.id === id);
    if (!(await this.saveLayout({ id, name: making.name.trim(), shape, layout }))) return;
    // Another project may have been opened meanwhile.
    const use = this.state.making?.id === id ? this.state.making.use : 'none';
    this.stopMaking();
    const pointed = JSON.stringify(layout.cuts) !== JSON.stringify(making.cuts);
    if (pointed) this.keepCuts(layout.cuts);
    if (isNew) {
      const pieces = typeof use === 'object' ? use.pieces.filter((id) => this.has(id)) : null;
      if (use === 'none' || pieces?.length === 0) {
        this.say('Your layout is saved under My layouts.');
      } else {
        this.apply(this.laid(shape, layout, pieces));
        this.selectAll(pieces ?? []);
      }
      const into = this.state.collections.find((each) => each.id === collection);
      if (into) await this.saveCollection({ ...into, items: [...into.items, id] });
    } else if (was && use !== 'none') {
      if (was.shape !== shape) return;
      const cuts = pointed ? layout.cuts : null;
      this.apply(moveAreas(this.doc, shape, was.layout.areas, layout.areas, cuts));
    }
  }
  /** Makes a layout, or changes the one with this id. False when that didn't work. */
  async saveLayout(layout: Omit<SavedLayout, 'main'>): Promise<boolean> {
    try {
      this.putLayout(await this.api.saveLayout(layout));
      return true;
    } catch (err) {
      this.sorry(err);
      return false;
    }
  }
  /** Whether new projects start with it. Only one can be the default. */
  async setMainLayout(id: string, main: boolean): Promise<void> {
    try {
      const now = await this.api.setMainLayout(id, main);
      const others = this.state.layouts.map((each) => (main ? { ...each, main: false } : each));
      this.set({ layouts: others });
      this.putLayout(now);
    } catch (err) {
      this.lostLayout(id, err);
    }
  }
  /** Projects that use it keep it. */
  async deleteLayout(id: string): Promise<void> {
    try {
      await this.api.deleteLayout(id);
      this.dropLayout(id);
    } catch (err) {
      this.lostLayout(id, err);
    }
  }
  private putLayout(layout: SavedLayout): void {
    const { layouts } = this.state;
    this.set({
      layouts: layouts.some((each) => each.id === layout.id)
        ? layouts.map((each) => (each.id === layout.id ? layout : each))
        : [...layouts, layout],
    });
  }
  private dropLayout(id: string): void {
    this.set({ layouts: this.state.layouts.filter((each) => each.id !== id) });
  }
  private lostLayout(id: string, err: unknown): void {
    // Deleted in another tab.
    if (err instanceof ApiError && err.status === 404) this.dropLayout(id);
    this.sorry(err);
  }

  // ── Collections ───────────────────────────────────────────────────────────

  /** Makes a collection, or changes the one with this id. False when that didn't work. */
  async saveCollection(collection: Collection): Promise<boolean> {
    const { collections } = this.state;
    const had = collections.some((each) => each.id === collection.id);
    try {
      const saved = await (had
        ? this.api.saveCollection(collection)
        : this.api.createCollection(collection));
      const now = this.state.collections;
      this.set({
        collections: now.some((each) => each.id === saved.id)
          ? now.map((each) => (each.id === saved.id ? saved : each))
          : [...now, saved],
      });
      return true;
    } catch (err) {
      this.lostCollection(collection.id, err);
      return false;
    }
  }

  /** What is in it stays. */
  async deleteCollection(id: string): Promise<void> {
    try {
      await this.api.deleteCollection(id);
      this.set({ collections: this.state.collections.filter((each) => each.id !== id) });
    } catch (err) {
      this.lostCollection(id, err);
    }
  }

  private lostCollection(id: string, err: unknown): void {
    // Deleted in another tab.
    if (err instanceof ApiError && err.status === 404) {
      this.set({ collections: this.state.collections.filter((each) => each.id !== id) });
    }
    this.sorry(err);
  }

  // ── Files ─────────────────────────────────────────────────────────────────

  /** The address of a small file that is saved whole; null when it isn't, or is here anyway. */
  savedUrl(asset: Asset): string | null {
    const saved = asset.files.find(isComplete);
    return saved && !this.sources.local(asset.id) ? this.api.url(saved.id) : null;
  }

  async renameAsset(id: string, name: string): Promise<void> {
    const clean = name.trim().slice(0, ASSET_NAME_MAX);
    const asset = this.state.assets.get(id);
    if (!clean || !asset || clean === asset.name) return;
    try {
      const renamed = await this.api.renameAsset(id, clean);
      // Its upload may have gone on meanwhile.
      const now = this.state.assets.get(id);
      if (now) {
        this.putAsset({ ...now, name: renamed.name, meta: { ...now.meta, ...renamed.meta } });
      }
    } catch (err) {
      this.sorry(err);
    }
  }

  private readonly lookedAt = new Set<string>();
  /** Finds out which pictures move, of those imported before that was kept with them. */
  async sortPictures(): Promise<void> {
    for (const { id, kind, meta } of [...this.state.assets.values()]) {
      if (kind !== 'image' || meta.moves !== undefined || this.lookedAt.has(id)) continue;
      this.lookedAt.add(id);
      const file = await this.sources.small(id).catch(() => null);
      if (this.ended.signal.aborted) return;
      if (!file) {
        // Not here yet: again when something about the files changes.
        this.lookedAt.delete(id);
        continue;
      }
      const found = await moves(file);
      const now = this.state.assets.get(id);
      if (now) this.putAsset({ ...now, meta: { ...now.meta, moves: found } });
    }
  }

  private setAssets(all: Iterable<Asset>): void {
    const assets = new Map([...all].map((asset) => [asset.id, asset]));
    this.sources.assets = assets;
    this.set({ assets });
  }
  private putAsset(asset: Asset): void {
    const rest = [...this.state.assets.values()];
    const had = this.state.assets.has(asset.id);
    this.setAssets(
      had ? rest.map((each) => (each.id === asset.id ? asset : each)) : [asset, ...rest],
    );
  }
  private setLocal(asset: string, here: boolean): void {
    const local = new Set(this.state.local);
    if (here) local.add(asset);
    else local.delete(asset);
    this.set({ local });
  }
  private setJob(asset: string, job: Job | null): void {
    const jobs = new Map(this.state.jobs);
    if (job) jobs.set(asset, job);
    else jobs.delete(asset);
    this.set({ jobs });
  }

  private connect(asset: Asset, file: File): void {
    this.sources.forget(asset.id);
    this.sources.setLocal(asset.id, file);
    this.setLocal(asset.id, true);
    this.player?.forget(asset.id);
    this.sendWhole(asset);
    this.piecesSoon();
  }

  /**
   * Brings files in: looks at them, tells the server and starts saving them. They
   * can be used at once, from this computer. `where`: also put them on the
   * timeline; null leaves them in their tab. Gives back which files they are.
   */
  async import(
    picked: readonly Picked[],
    where: Where | null,
    /** The past stream these are the recording of. */
    vod?: Vod,
  ): Promise<string[]> {
    const ids: string[] = [];
    if (!picked.length || this.state.phase !== 'ready') return ids;
    this.hush();
    this.set({ importing: this.state.importing + picked.length });
    let place = where;
    for (const { file, handle } of picked) {
      try {
        const { kind, meta } = await probe(file);
        // The same file again: nothing to send twice.
        const had = [...this.state.assets.values()].find(
          (each) =>
            each.size === file.size &&
            (each.meta.file ?? each.name) === file.name.trim() &&
            each.kind === kind &&
            Math.abs(each.meta.duration - meta.duration) < 0.01,
        );
        const asset =
          had ??
          (await this.api.addAsset({ id: newId(), kind, name: file.name, size: file.size, meta }));
        if (this.ended.signal.aborted) return ids;
        ids.push(asset.id);
        if (!had) this.putAsset(asset);
        void remember(asset.id, handle);
        this.connect(asset, file);
        if (place) {
          if (place.line && !TAKES[place.line].includes(kind)) {
            this.say(`“${file.name}” doesn’t go on that line, so it went on its own.`);
          }
          this.add(asset.id, place);
          // The next one goes right after it.
          const clip = this.selected;
          if (place.at !== null && clip?.asset === asset.id)
            place = { ...place, at: clip.start + clip.len };
        }
        if (vod) {
          const { id, title, at } = vod;
          const linked = await this.api.linkAsset(asset.id, { id, title, at, from: null });
          // Its upload is going on meanwhile.
          const now = this.state.assets.get(asset.id);
          if (now) this.putAsset({ ...now, vod: linked.vod });
        }
      } catch (err) {
        if (err instanceof MediaError || err instanceof ApiError) this.sorry(err);
        else this.say(`“${file.name}” couldn’t be read.`, true);
      } finally {
        this.set({ importing: this.state.importing - 1 });
      }
    }
    void this.refreshRoom();
    return ids;
  }

  /** A part of a past stream came in. */
  private arrived({ asset, message }: PartImport, project: string | null): void {
    if (!asset) return;
    this.putAsset(asset);
    const here = project === this.state.id && this.state.phase === 'ready';
    if (here) this.add(asset.id, { line: null, at: null });
    const where = here ? 'at the end of the timeline' : 'under Videos, in My files';
    this.say(`“${asset.name}” is in. You find it ${where}.${message ? ` ${message}` : ''}`);
    void this.refreshRoom();
  }

  private async refreshRoom(): Promise<void> {
    try {
      const { used, limit, edited } = await this.api.library();
      this.set({ used, limit, edited: new Set(edited) });
    } catch {
      // Only the meter.
    }
  }

  /** Whether something of this file still has to come from this computer. */
  needsFile(asset: Asset): boolean {
    if (this.state.local.has(asset.id)) return false;
    if (asset.stored === 'whole') return !asset.files.some(isComplete);
    const { cells } = wantedCells(this.doc, asset);
    return cells.some(
      (cell) => !asset.files.some((file) => file.cell === cell && isComplete(file)),
    );
  }

  /** After a refresh: picks up files on this computer the browser lets us open without asking. */
  private async findFiles(): Promise<void> {
    for (const asset of this.state.assets.values()) {
      if (asset.stored === 'whole' && asset.files.some(isComplete)) continue;
      const file = await recall(asset.id, false);
      if (this.ended.signal.aborted) return;
      if (file?.size === asset.size) this.connect(asset, file);
    }
  }

  /** From a click: the browser may ask. False when the person has to pick the file themself. */
  async findAgain(id: string): Promise<boolean> {
    const asset = this.state.assets.get(id);
    const file = await recall(id, true);
    if (!asset || file?.size !== asset.size) return false;
    this.connect(asset, file);
    return true;
  }
  /** Tries a stopped upload again. False when the file has to be picked first. */
  async retry(id: string): Promise<boolean> {
    const asset = this.state.assets.get(id);
    if (!asset || !this.sources.local(id)) return this.findAgain(id);
    this.setJob(id, null);
    this.sendWhole(asset);
    this.piecesSoon();
    return true;
  }
  async reconnect(id: string, picked: Picked | undefined): Promise<void> {
    const asset = this.state.assets.get(id);
    if (!asset || !picked) return;
    if (picked.file.size !== asset.size) {
      this.say(`That is another file than “${asset.name}”.`, true);
      return;
    }
    await remember(id, picked.handle);
    this.connect(asset, picked.file);
  }

  /** Deletes a file. Gives back the other projects that use it, unless `sure`. */
  async deleteAsset(id: string, sure: boolean): Promise<{ id: string; name: string }[] | null> {
    if (!(await this.saved())) return null;
    try {
      await this.api.deleteAsset(id, sure);
    } catch (err) {
      if (err instanceof ApiError && err.more.projects) return err.more.projects;
      this.sorry(err);
      return null;
    }
    if (this.state.hearing === id) this.hear(null);
    this.queue = this.queue.filter((each) => each.asset !== id);
    this.setJob(id, null);
    this.setLocal(id, false);
    this.setAssets([...this.state.assets.values()].filter((each) => each.id !== id));
    this.sources.forget(id);
    this.player?.forget(id);
    void forgetHandle(id);
    this.forgetClips(id);
    void this.refreshRoom();
    return null;
  }

  /** A file is gone for good, so undo doesn't bring back pieces of it either. */
  private forgetClips(asset: string): void {
    const history = rewrite(this.state.history, (doc) =>
      onPages(doc, (page) => ops.forgetAsset(page, asset)),
    );
    if (!sameDoc(history.now, this.doc)) this.toHistory(history);
    else this.set({ history: { ...history, now: this.doc } });
  }

  // ── Sending files ─────────────────────────────────────────────────────────

  get busySending(): boolean {
    return [...this.state.jobs.values()].some((job) => job.state !== 'stopped');
  }

  private sendWhole(asset: Asset): void {
    const file = asset.files[0];
    if (asset.stored !== 'whole' || !file || isComplete(file)) return;
    this.enqueue(asset, file, () => Promise.resolve(this.sources.local(asset.id)!));
  }

  private enqueue(asset: Asset, file: Stored, data: () => Promise<Blob>): void {
    if (this.queue.some((each) => each.file.id === file.id)) return;
    this.queue.push({ asset: asset.id, file, data });
    this.setJob(asset.id, { state: 'waiting', done: file.received, size: file.size });
    void this.pump();
  }

  private async pump(): Promise<void> {
    if (this.sending) return;
    this.sending = true;
    for (let next = this.queue[0]; next; next = this.queue[0]) {
      const { asset, file } = next;
      try {
        await this.sendFile(asset, file, await next.data());
        this.setJob(asset, null);
      } catch (err) {
        if (this.ended.signal.aborted) return;
        if (this.state.assets.has(asset)) {
          const message =
            err instanceof ApiError ? err.message : 'The file couldn’t be read any more.';
          this.setJob(asset, { state: 'stopped', done: file.received, size: file.size, message });
          if (err instanceof ApiError && err.status === 415) {
            this.setAssets([...this.state.assets.values()].filter((each) => each.id !== asset));
            this.forgetClips(asset);
          }
          this.say(message, true);
        }
      }
      this.queue = this.queue.filter((each) => each !== next);
    }
    this.sending = false;
  }

  private async sendFile(id: string, file: Stored, data: Blob): Promise<void> {
    let at = file.received;
    let wait = 1000;
    const { signal } = this.ended;
    while (at < file.size) {
      // Deleted while it was on its way.
      if (!this.state.assets.has(id)) return;
      this.setJob(id, { state: 'sending', done: at, size: file.size });
      try {
        at = await this.api.send(file.id, at, data.slice(at, at + CHUNK), signal);
        wait = 1000;
      } catch (err) {
        if (signal.aborted || !(err instanceof ApiError)) throw err;
        if (err.more.received !== undefined) at = err.more.received;
        else if (!err.passing) throw err;
        // Connection gone: go on from the same place once it is back.
        await new Promise((resolve) => setTimeout(resolve, wait));
        wait = Math.min(30_000, wait * 2);
      }
    }
    const asset = this.state.assets.get(id);
    if (!asset) return;
    const files = asset.files.map((each) =>
      each.id === file.id ? { ...each, received: at } : each,
    );
    this.putAsset({ ...asset, files });
  }

  /** A few seconds after the last change: saves the pieces of big recordings that are in use. */
  private piecesSoon(): void {
    if (this.pieces) clearTimeout(this.pieces);
    this.pieces = setTimeout(() => void this.sendPieces(), 4000);
  }

  private async sendPieces(): Promise<void> {
    if (this.cutting) {
      this.piecesSoon();
      return;
    }
    this.cutting = true;
    try {
      for (const { id } of this.state.assets.values()) {
        const tried = new Set<number>();
        for (;;) {
          // Looked at again for every piece: the project may have changed meanwhile.
          const asset = this.state.assets.get(id);
          const local = this.sources.local(id);
          if (asset?.stored !== 'parts' || !local || this.ended.signal.aborted) break;
          const { cells, tooMuch } = wantedCells(this.doc, asset);
          const cell = cells.find(
            (each) =>
              !tried.has(each) &&
              !asset.files.some((file) => file.cell === each && isComplete(file)),
          );
          if (tooMuch || cell === undefined) break;
          tried.add(cell);
          this.setJob(id, { state: 'waiting', done: 0, size: 1 });
          const { data, from } = await cutPiece(local, cell);
          const updated = await this.api.addPart(id, { cell, from, size: data.size });
          this.putAsset(updated);
          const file = updated.files.find((each) => each.cell === cell);
          if (!file) break;
          await this.sendFile(id, file, data);
          this.setJob(id, null);
        }
      }
    } catch (err) {
      if (this.ended.signal.aborted) return;
      for (const [id, job] of this.state.jobs) {
        if (this.state.assets.get(id)?.stored !== 'parts') continue;
        const message =
          err instanceof ApiError || err instanceof MediaError
            ? err.message
            : 'A piece of this recording couldn’t be saved.';
        this.setJob(id, { ...job, state: 'stopped', message });
        this.say(message, true);
      }
    } finally {
      this.cutting = false;
      void this.refreshRoom();
    }
  }

  /** Leaving: one last save. What doesn't make it is on this computer and goes next time. */
  dispose(): void {
    if ((this.dirty || this.saveRun) && !this.state.conflict) Session.leaving = this.save();
    this.listening?.abort();
    this.listener.stop();
    this.exporter.dispose();
    this.streams.dispose();
    this.keepSpot();
    if (this.photo) clearTimeout(this.photo);
    if (this.timer) clearTimeout(this.timer);
    if (this.pieces) clearTimeout(this.pieces);
    this.ended.abort();
    this.player?.dispose();
    this.player = null;
    this.sources.dispose();
    this.listeners.clear();
    this.tickers.clear();
  }
}
