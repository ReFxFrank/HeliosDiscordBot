import {
  everyClip,
  newId,
  WHOLE,
  WHOLE_MAX_BYTES,
  type Asset,
  type Collection,
  type PartImport,
  type Doc,
  type Kind,
  type Library,
  type Meta,
  type Project,
  type ProjectRow,
  type SavedLayout,
  type Twitch,
  type Vod,
  type VodLink,
} from './model';

/** What the editor asks of the server. */
export interface EditorApi {
  library(): Promise<Library>;
  /** `from`: the project it is a copy of. */
  createProject(project: { id: string; name: string; doc: Doc; from?: string }): Promise<Project>;
  openProject(id: string): Promise<Project>;
  saveProject(id: string, change: { rev: number; name?: string; doc?: Doc }): Promise<Project>;
  deleteProject(id: string): Promise<void>;
  /** Notes that a video was made of it. */
  exported(id: string): Promise<ProjectRow>;
  /** Keeps a small picture of it for the list. */
  setPicture(id: string, picture: Blob): Promise<ProjectRow>;
  addAsset(asset: {
    id: string;
    kind: Kind;
    name: string;
    size: number;
    meta: Meta;
  }): Promise<Asset>;
  addPart(asset: string, part: { cell: number; from: number; size: number }): Promise<Asset>;
  deleteAsset(id: string, sure: boolean): Promise<void>;
  renameAsset(id: string, name: string): Promise<Asset>;
  createCollection(collection: Collection): Promise<Collection>;
  saveCollection(collection: Collection): Promise<Collection>;
  /** What is in it stays. */
  deleteCollection(id: string): Promise<void>;
  /** Makes a layout, or changes the one with this id. */
  saveLayout(layout: Omit<SavedLayout, 'main'>): Promise<SavedLayout>;
  /** Whether new projects start with it. Then no other one does. */
  setMainLayout(id: string, main: boolean): Promise<SavedLayout>;
  /** Projects that use it keep it. */
  deleteLayout(id: string): Promise<void>;
  /** Notes which past stream a file is the recording of. */
  linkAsset(id: string, vod: VodLink): Promise<Asset>;
  /** Sends the next bytes of a file; gives back how many the server has. */
  send(file: string, at: number, data: Blob, signal: AbortSignal): Promise<number>;
  url(file: string): string;
  /** Whether the channel is live right now. */
  live(): Promise<boolean>;
  /** Where Twitch asks to approve the connection; it comes back to the editor. */
  connectUrl: string;
  twitch(): Promise<Twitch>;
  setTwitch(on: boolean): Promise<Twitch>;
  vods(after: string | null): Promise<{ vods: Vod[]; next: string | null }>;
  /** Has the server fetch a part. The same id never brings it in twice. */
  startImport(part: { id: string; vod: string; from: number; length: number }): Promise<PartImport>;
  getImport(id: string): Promise<PartImport>;
  retryImport(id: string): Promise<PartImport>;
  /** Gives it back when it was in already. */
  dropImport(id: string): Promise<PartImport | null>;
}

/** The server said no. Status 0: it couldn't be reached. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly more: {
      project?: Project;
      projects?: { id: string; name: string }[];
      received?: number;
    } = {},
  ) {
    super(message);
  }
  /** Asking again later may work. */
  get passing(): boolean {
    return this.status === 0 || this.status === 429 || (this.status >= 500 && this.status !== 507);
  }
}

export function httpApi(guildId: string): EditorApi {
  const base = `/api/servers/${guildId}/editor`;
  const ask = async <T>(method: string, path: string, init: RequestInit = {}): Promise<T> => {
    let res: Response;
    try {
      res = await fetch(`${base}${path}`, { method, cache: 'no-store', ...init });
    } catch (err) {
      if (init.signal?.aborted) throw err;
      throw new ApiError(0, 'The dashboard can’t be reached right now.');
    }
    const body = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
    if (!res.ok || body === null) {
      const { error, ...more } = body ?? {};
      throw new ApiError(
        res.ok ? 0 : res.status,
        error ?? 'Something went wrong. Try again in a moment.',
        more,
      );
    }
    return body;
  };
  const json = (body: unknown): RequestInit => ({
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json' },
  });
  return {
    library: () => ask('GET', ''),
    createProject: (project) => ask('POST', '/projects', json(project)),
    openProject: (id) => ask('GET', `/projects/${id}`),
    saveProject: (id, change) => ask('PUT', `/projects/${id}`, json(change)),
    deleteProject: (id) => ask('DELETE', `/projects/${id}`),
    exported: (id) => ask('POST', `/projects/${id}/exported`),
    setPicture: (id, picture) => ask('PUT', `/projects/${id}/picture`, { body: picture }),
    addAsset: (asset) => ask('POST', '/assets', json(asset)),
    addPart: (asset, part) => ask('POST', `/assets/${asset}`, json(part)),
    deleteAsset: (id, sure) => ask('DELETE', `/assets/${id}${sure ? '?sure=1' : ''}`),
    renameAsset: (id, name) => ask('PUT', `/assets/${id}`, json({ name })),
    createCollection: (made) => ask('POST', '/collections', json(made)),
    saveCollection: ({ id, name, items }) =>
      ask('PUT', `/collections/${id}`, json({ name, items })),
    deleteCollection: (id) => ask('DELETE', `/collections/${id}`),
    saveLayout: ({ id, name, shape, layout }) =>
      ask('PUT', `/layouts/${id}`, json({ name, shape, layout })),
    setMainLayout: (id, main) => ask('PATCH', `/layouts/${id}`, json({ main })),
    deleteLayout: (id) => ask('DELETE', `/layouts/${id}`),
    linkAsset: (id, vod) => ask('PUT', `/assets/${id}`, json({ vod })),
    send: async (file, at, data, signal) => {
      const path = `/files/${file}?at=${at}&size=${data.size}`;
      const type = { 'Content-Type': 'application/octet-stream' };
      const { received } = await ask<{ received: number }>('PUT', path, {
        body: data,
        headers: type,
        signal,
      });
      return received;
    },
    url: (file) => new URL(`${base}/files/${file}`, location.href).href,
    live: async () => {
      const res = await fetch(`/api/servers/${guildId}/status`, { cache: 'no-store' });
      return res.ok && ((await res.json()) as { live?: boolean }).live === true;
    },
    connectUrl: `/api/twitch/connect?guild=${guildId}&role=broadcaster&from=editor`,
    twitch: () => ask('GET', '/twitch'),
    setTwitch: (on) => ask('PUT', '/twitch', json({ on })),
    vods: (after) =>
      ask('GET', `/twitch/vods${after ? `?after=${encodeURIComponent(after)}` : ''}`),
    startImport: (part) => ask('POST', '/twitch/imports', json(part)),
    getImport: (id) => ask('GET', `/twitch/imports/${id}`),
    retryImport: (id) => ask('POST', `/twitch/imports/${id}`),
    dropImport: async (id) => {
      const { there } = await ask<{ there: PartImport | null }>('DELETE', `/twitch/imports/${id}`);
      return there;
    },
  };
}

/** Made-up past streams, for the design preview. */
const madeUp = (n: number): Vod => ({
  id: String(2_000_000_000 - n),
  title: ['Spooky swamp night, come hang', 'Minecraft Monday with chat', 'Cozy farm and yapping'][
    n % 3
  ]!,
  at: new Date(Date.UTC(2026, 11, 28, 20) - n * 2 * 86_400_000).toISOString(),
  seconds: 7200 + ((n * 2711) % 9000),
  thumb: null,
});
const MADE_UP = 70;

/** Keeps everything in this tab only: for the design preview and the tests. */
export function memoryApi(): EditorApi {
  const cards = new Map<string, { exportedAt: string | null; picture: string | null }>();
  let twitch: Twitch = { state: 'on', name: 'Sample', login: 'sample' };
  const row = ({ id, name, updatedAt }: Project): ProjectRow => ({
    id,
    name,
    updatedAt,
    ...(cards.get(id) ?? { exportedAt: null, picture: null }),
  });
  const card = (id: string, change: Partial<Pick<ProjectRow, 'exportedAt' | 'picture'>>) => {
    const { exportedAt, picture } = row(project(id));
    cards.set(id, { exportedAt, picture, ...change });
    return row(project(id));
  };
  const projects = new Map<string, Project>();
  const assets = new Map<string, Asset>();
  const collections = new Map<string, Collection>();
  const layouts = new Map<string, SavedLayout>();
  const gone = () => new ApiError(404, 'That isn’t here any more.');
  const project = (id: string) => {
    const found = projects.get(id);
    if (!found) throw gone();
    return found;
  };
  const asset = (id: string) => {
    const found = assets.get(id);
    if (!found) throw gone();
    return found;
  };
  // Copies go in and out, as with a real server.
  const answer = <T>(value: T): Promise<T> => Promise.resolve(structuredClone(value));
  const run =
    <A extends unknown[], T>(work: (...args: A) => T) =>
    async (...args: A): Promise<T> =>
      answer(work(...args));
  return {
    library: run(() => ({
      projects: [...projects.values()].reverse().map(row),
      assets: [...assets.values()].reverse(),
      collections: [...collections.values()],
      layouts: [...layouts.values()],
      edited: [...projects.values()].flatMap((p) =>
        everyClip(p.doc).flatMap((clip) => assets.get(clip.asset)?.vod?.id ?? []),
      ),
      imports: [],
      used: [...assets.values()].flatMap((a) => a.files).reduce((sum, f) => sum + f.size, 0),
      limit: 25 * 1024 ** 3,
    })),
    createProject: run(({ from, ...made }) => {
      const now = { ...made, rev: 1, updatedAt: new Date().toISOString() };
      projects.set(made.id, now);
      if (from) card(made.id, { picture: cards.get(from)?.picture ?? null });
      return now;
    }),
    openProject: run(project),
    saveProject: run((id, { rev, ...change }) => {
      const was = project(id);
      if (was.rev !== rev) throw new ApiError(409, 'Changed somewhere else.', { project: was });
      const now = { ...was, ...change, rev: rev + 1, updatedAt: new Date().toISOString() };
      projects.delete(id);
      projects.set(id, now);
      return now;
    }),
    deleteProject: run((id) => void projects.delete(id)),
    exported: run((id) => card(id, { exportedAt: new Date().toISOString() })),
    setPicture: async (id, picture) => {
      const bytes = new Uint8Array(await picture.arrayBuffer());
      const text = Array.from(bytes, (byte) => String.fromCharCode(byte)).join('');
      return answer(card(id, { picture: `data:image/jpeg;base64,${btoa(text)}` }));
    },
    addAsset: run((made) => {
      const whole = made.size <= WHOLE_MAX_BYTES;
      const row: Asset = {
        ...made,
        vod: null,
        stored: whole ? 'whole' : 'parts',
        files: whole ? [{ id: newId(), cell: WHOLE, from: 0, size: made.size, received: 0 }] : [],
      };
      assets.set(made.id, row);
      return row;
    }),
    addPart: run((id, part) => {
      const row = asset(id);
      if (!row.files.some((file) => file.cell === part.cell)) {
        row.files.push({ ...part, id: newId(), received: 0 });
      }
      return row;
    }),
    deleteAsset: run((id, sure) => {
      const uses = [...projects.values()].filter((p) =>
        everyClip(p.doc).some((c) => c.asset === id),
      );
      if (uses.length && !sure)
        throw new ApiError(409, 'A project uses this file.', { projects: uses });
      assets.delete(id);
      for (const each of collections.values()) each.items = each.items.filter((one) => one !== id);
    }),
    renameAsset: run((id, name) => {
      const row = asset(id);
      return Object.assign(row, { name, meta: { ...row.meta, file: row.meta.file ?? row.name } });
    }),
    createCollection: run((made) => {
      collections.set(made.id, structuredClone(made));
      return made;
    }),
    saveCollection: run(({ id, name, items }) => {
      const had = collections.get(id);
      if (!had) throw gone();
      return Object.assign(had, { name, items: [...items] });
    }),
    deleteCollection: run((id) => void collections.delete(id)),
    saveLayout: run((made) => {
      const row = { ...structuredClone(made), main: layouts.get(made.id)?.main ?? false };
      layouts.set(made.id, row);
      return row;
    }),
    setMainLayout: run((id, main) => {
      const row = layouts.get(id);
      if (!row) throw gone();
      if (main) for (const each of layouts.values()) each.main = false;
      return Object.assign(row, { main });
    }),
    deleteLayout: run((id) => {
      layouts.delete(id);
      for (const each of collections.values()) each.items = each.items.filter((one) => one !== id);
    }),
    linkAsset: run((id, vod) => Object.assign(asset(id), { vod })),
    send: run((id, at, data) => {
      const file = [...assets.values()].flatMap((a) => a.files).find((f) => f.id === id);
      if (!file) throw gone();
      if (file.received !== at)
        throw new ApiError(409, 'Out of step.', { received: file.received });
      return (file.received += data.size);
    }),
    url: (file) => file,
    live: () => Promise.resolve(false),
    connectUrl: '#',
    twitch: run(() => twitch),
    setTwitch: run((on) => (twitch = { ...twitch, state: on ? 'on' : 'off' })),
    vods: run((after) => {
      const at = Number(after ?? 0);
      const count = Math.min(30, MADE_UP - at);
      return {
        vods: Array.from({ length: count }, (_, i) => madeUp(at + i)),
        next: at + count < MADE_UP ? String(at + count) : null,
      };
    }),
    startImport: () =>
      Promise.reject(new ApiError(400, 'This is a preview, so nothing is fetched from Twitch.')),
    getImport: () => Promise.reject(gone()),
    retryImport: () => Promise.reject(gone()),
    dropImport: () => Promise.resolve(null),
  };
}
