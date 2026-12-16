/**
 * A small in-memory cache of uploaded files for the public /media route.
 * Files never change once uploaded, so nothing goes stale: the cache only
 * keeps the same popular file (an alert sound played over and over, its byte
 * ranges, a banner Discord keeps fetching) from being read out of Postgres
 * every time. Requests that arrive together for the same file share one read.
 */

export interface MediaFile {
  contentType: string;
  data: Uint8Array<ArrayBuffer>;
}

export class MediaCache {
  private readonly files = new Map<string, MediaFile>();
  private readonly loading = new Map<string, Promise<MediaFile | null>>();
  private bytes = 0;

  constructor(
    /** Most bytes kept in all. */
    private readonly maxBytes: number,
    /** Bigger files are served but not kept. */
    private readonly maxFileBytes: number,
  ) {}

  get size(): number {
    return this.bytes;
  }

  /** The file from the cache, from a read already running, or from `load`. */
  async get(id: string, load: () => Promise<MediaFile | null>): Promise<MediaFile | null> {
    const hit = this.files.get(id);
    if (hit) {
      // Most recently used goes to the back of the line.
      this.files.delete(id);
      this.files.set(id, hit);
      return hit;
    }
    let pending = this.loading.get(id);
    if (!pending) {
      pending = load().then((file) => {
        if (file) this.keep(id, file);
        return file;
      });
      this.loading.set(id, pending);
      void pending.finally(() => this.loading.delete(id)).catch(() => undefined);
    }
    return pending;
  }

  private keep(id: string, file: MediaFile): void {
    const size = file.data.byteLength;
    if (size > this.maxFileBytes || size > this.maxBytes || this.files.has(id)) return;
    this.files.set(id, file);
    this.bytes += size;
    for (const [oldId, old] of this.files) {
      if (this.bytes <= this.maxBytes) break;
      this.files.delete(oldId);
      this.bytes -= old.data.byteLength;
    }
  }
}

/** An If-None-Match header that names this ETag (or `*`). */
export function etagMatches(header: string | null, etag: string): boolean {
  if (!header) return false;
  return header
    .split(',')
    .map((part) => part.trim().replace(/^W\//, ''))
    .some((tag) => tag === '*' || tag === etag);
}
