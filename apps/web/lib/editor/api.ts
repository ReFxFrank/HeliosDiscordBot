import {
  newId,
  WHOLE,
  WHOLE_MAX_BYTES,
  type Asset,
  type Doc,
  type Kind,
  type Library,
  type Meta,
  type Project,
} from './model';

/** What the editor asks of the server. */
export interface EditorApi {
  library(): Promise<Library>;
  createProject(project: { id: string; name: string; doc: Doc }): Promise<Project>;
  openProject(id: string): Promise<Project>;
  saveProject(id: string, change: { rev: number; name?: string; doc?: Doc }): Promise<Project>;
  deleteProject(id: string): Promise<void>;
  addAsset(asset: {
    id: string;
    kind: Kind;
    name: string;
    size: number;
    meta: Meta;
  }): Promise<Asset>;
  addPart(asset: string, part: { cell: number; from: number; size: number }): Promise<Asset>;
  deleteAsset(id: string, sure: boolean): Promise<void>;
  /** Sends the next bytes of a file; gives back how many the server has. */
  send(file: string, at: number, data: Blob, signal: AbortSignal): Promise<number>;
  url(file: string): string;
  /** Whether the channel is live right now. */
  live(): Promise<boolean>;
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
    addAsset: (asset) => ask('POST', '/assets', json(asset)),
    addPart: (asset, part) => ask('POST', `/assets/${asset}`, json(part)),
    deleteAsset: (id, sure) => ask('DELETE', `/assets/${id}${sure ? '?sure=1' : ''}`),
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
  };
}

/** Keeps everything in this tab only: for the design preview and the tests. */
export function memoryApi(): EditorApi {
  const projects = new Map<string, Project>();
  const assets = new Map<string, Asset>();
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
      projects: [...projects.values()].reverse(),
      assets: [...assets.values()].reverse(),
      used: [...assets.values()].flatMap((a) => a.files).reduce((sum, f) => sum + f.size, 0),
      limit: 25 * 1024 ** 3,
    })),
    createProject: run((made) => {
      const row = { ...made, rev: 1, updatedAt: new Date().toISOString() };
      projects.set(made.id, row);
      return row;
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
    addAsset: run((made) => {
      const whole = made.size <= WHOLE_MAX_BYTES;
      const row: Asset = {
        ...made,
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
      const uses = [...projects.values()].filter((p) => p.doc.clips.some((c) => c.asset === id));
      if (uses.length && !sure)
        throw new ApiError(409, 'A project uses this file.', { projects: uses });
      assets.delete(id);
    }),
    send: run((id, at, data) => {
      const file = [...assets.values()].flatMap((a) => a.files).find((f) => f.id === id);
      if (!file) throw gone();
      if (file.received !== at)
        throw new ApiError(409, 'Out of step.', { received: file.received });
      return (file.received += data.size);
    }),
    url: (file) => file,
    live: () => Promise.resolve(false),
  };
}
