/**
 * Remembers which file on this computer belongs to which imported file, so a
 * recording that is too big to save can be found again after a refresh. The
 * browser keeps a link to the file, not a copy, and may ask before using it.
 */

type Handle = FileSystemFileHandle & {
  queryPermission?: (how: { mode: 'read' }) => Promise<PermissionState>;
  requestPermission?: (how: { mode: 'read' }) => Promise<PermissionState>;
};

/** A picked or dropped file, with its link when the browser gives one. */
export interface Picked {
  file: File;
  handle: FileSystemFileHandle | null;
}

function store<T>(
  mode: IDBTransactionMode,
  work: (all: IDBObjectStore) => IDBRequest<T>,
): Promise<T | null> {
  return new Promise((resolve) => {
    try {
      const opening = indexedDB.open('video-editor', 1);
      opening.onupgradeneeded = () => opening.result.createObjectStore('files');
      opening.onerror = () => resolve(null);
      opening.onsuccess = () => {
        const db = opening.result;
        const request = work(db.transaction('files', mode).objectStore('files'));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => resolve(null);
        request.transaction?.addEventListener('complete', () => db.close());
      };
    } catch {
      resolve(null);
    }
  });
}

export const remember = (asset: string, handle: FileSystemFileHandle | null) =>
  handle ? store('readwrite', (all) => all.put(handle, asset)) : Promise.resolve(null);
export const forgetHandle = (asset: string) => store('readwrite', (all) => all.delete(asset));

/** The file again. Without `ask`, only when the browser doesn't have to ask first. */
export async function recall(asset: string, ask: boolean): Promise<File | null> {
  const handle =
    (await store<Handle>('readonly', (all) => all.get(asset) as IDBRequest<Handle>)) ?? null;
  if (!handle) return null;
  try {
    let state = (await handle.queryPermission?.({ mode: 'read' })) ?? 'granted';
    if (state === 'prompt' && ask) {
      state = (await handle.requestPermission?.({ mode: 'read' })) ?? 'denied';
    }
    return state === 'granted' ? await handle.getFile() : null;
  } catch {
    return null;
  }
}

/** Opens the computer's file picker. Must be called from a click. */
export async function pickFiles(accept: string, multiple = true): Promise<Picked[]> {
  const picker = (
    window as {
      showOpenFilePicker?: (options: {
        multiple: boolean;
        types: { description: string; accept: Record<string, string[]> }[];
      }) => Promise<FileSystemFileHandle[]>;
    }
  ).showOpenFilePicker;
  if (picker) {
    try {
      const types: Record<string, string[]> = {};
      for (const part of accept.split(',')) {
        const [type = '', ...ext] = part.split(' ');
        types[type] = ext;
      }
      const handles = await picker.call(window, {
        multiple,
        types: [{ description: 'Videos, sounds and pictures', accept: types }],
      });
      return Promise.all(handles.map(async (handle) => ({ file: await handle.getFile(), handle })));
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return [];
      // Not allowed here: the plain picker still works.
    }
  }
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = multiple;
    input.accept = accept.replaceAll(' ', ',');
    input.onchange = () =>
      resolve([...(input.files ?? [])].map((file) => ({ file, handle: null })));
    input.oncancel = () => resolve([]);
    input.click();
  });
}

/** What was dropped. The links must be asked for before anything else happens. */
export function dropped(data: DataTransfer): Promise<Picked[]> {
  const items = [...data.items].filter((item) => item.kind === 'file');
  return Promise.all(
    items.map(async (item) => {
      const file = item.getAsFile();
      const link = (
        item as DataTransferItem & {
          getAsFileSystemHandle?: () => Promise<FileSystemHandle | null>;
        }
      ).getAsFileSystemHandle?.();
      const handle = (await link?.catch(() => null)) ?? null;
      if (handle?.kind === 'directory') return null;
      return file && { file, handle: handle as FileSystemFileHandle | null };
    }),
  ).then((all) => all.filter((each) => each !== null));
}

const VIDEO = 'video/* .mp4 .mov .mkv .webm .m4v';
const AUDIO = 'audio/* .mp3 .wav .ogg .m4a .aac .flac';
const IMAGE = 'image/* .png .jpg .jpeg .webp .gif';
export const ACCEPT = {
  video: VIDEO,
  audio: AUDIO,
  image: IMAGE,
  alert: `${VIDEO},${AUDIO},${IMAGE}`,
};
