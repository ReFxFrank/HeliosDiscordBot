/**
 * Saves finished videos where somebody says, through the browser's own window. A
 * browser may refuse a page more than one download, also when somebody clicks for
 * it, and doesn't tell the page. This always works.
 */

export interface Saved {
  name: string;
  blob: Blob;
}

type Start = 'videos';
interface Pickers {
  showSaveFilePicker?: (options: {
    id: string;
    startIn: Start;
    suggestedName: string;
    types: { description: string; accept: Record<string, string[]> }[];
  }) => Promise<FileSystemFileHandle>;
  showDirectoryPicker?: (options: {
    id: string;
    startIn: Start;
    mode: 'readwrite';
  }) => Promise<FileSystemDirectoryHandle>;
}
const pickers = () => window as unknown as Pickers;

/** Whether this browser can ask where a file goes. Without that, a click is a download like any other. */
export const canPickFile = (): boolean =>
  typeof window !== 'undefined' && typeof pickers().showSaveFilePicker === 'function';

/** Whether this browser can put them all in a folder. */
export const canPickFolder = (): boolean =>
  typeof window !== 'undefined' && typeof pickers().showDirectoryPicker === 'function';

/** Null when the window was closed without choosing. */
async function picked<T>(asked: Promise<T>): Promise<T | null> {
  try {
    return await asked;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return null;
    throw err;
  }
}

async function write(handle: FileSystemFileHandle, blob: Blob): Promise<void> {
  // On an error nothing of it is kept.
  await blob.stream().pipeTo(await handle.createWritable());
}

/** Asks where, and saves it there. Undefined when this browser can't ask. */
export async function saveFile({ name, blob }: Saved): Promise<string | null | undefined> {
  const ask = pickers().showSaveFilePicker;
  if (!ask) return undefined;
  const webm = name.endsWith('.webm');
  const handle = await picked(
    ask.call(window, {
      id: 'video-export',
      startIn: 'videos',
      suggestedName: name,
      types: [
        {
          description: 'Video',
          accept: webm ? { 'video/webm': ['.webm'] } : { 'video/mp4': ['.mp4'] },
        },
      ],
    }),
  );
  if (!handle) return null;
  try {
    await write(handle, blob);
  } catch (err) {
    // The window already made it, or emptied the one that was replaced.
    const made = handle as FileSystemFileHandle & { remove?: () => Promise<void> };
    const { size } = await handle.getFile().catch(() => ({ size: -1 }));
    if (size === 0) await made.remove?.().catch(() => undefined);
    throw err;
  }
  return handle.name;
}

/** `Clip.mp4`, or `Clip (2).mp4` when that is taken: nothing is ever written over. */
async function freeName(folder: FileSystemDirectoryHandle, name: string): Promise<string> {
  const dot = name.lastIndexOf('.');
  for (let n = 1; ; n++) {
    const next = n === 1 ? name : `${name.slice(0, dot)} (${n})${name.slice(dot)}`;
    try {
      await folder.getFileHandle(next);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'NotFoundError') return next;
      // Something else has that name.
      if (!(err instanceof DOMException && err.name === 'TypeMismatchError')) throw err;
    }
  }
}

/** Asks for a folder, and gives back its name once they are all in it. */
export async function saveAll(
  files: readonly Saved[],
  progress: (index: number) => void,
): Promise<string | null> {
  const folder = await picked(
    pickers().showDirectoryPicker!({
      id: 'video-export-all',
      startIn: 'videos',
      mode: 'readwrite',
    }),
  );
  if (!folder) return null;
  for (const [i, { name, blob }] of files.entries()) {
    progress(i);
    const free = await freeName(folder, name);
    const handle = await folder.getFileHandle(free, { create: true });
    try {
      await write(handle, blob);
    } catch (err) {
      // Not an empty file that looks like the video.
      await folder.removeEntry(free).catch(() => undefined);
      throw err;
    }
  }
  return folder.name;
}

/** Why it couldn't be saved, in words for whoever clicked. */
export function whyNot(err: unknown): string {
  const name = err instanceof DOMException ? err.name : '';
  if (name === 'QuotaExceededError') {
    return 'There isn’t enough free space there. Make some room, or choose another place.';
  }
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'The browser wasn’t allowed to save there. Try again and choose Allow, or choose another folder.';
  }
  return 'That couldn’t be saved. Try again, or choose another folder.';
}
