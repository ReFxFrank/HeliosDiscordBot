import { afterEach, describe, expect, it, vi } from 'vitest';
import { canPickFolder, saveAll, saveFile, whyNot } from './save';

const error = (name: string) => new DOMException('no', name);

/** A folder on the computer, as far as this needs one. */
function folderWith(names: Record<string, string>, full = false) {
  const files = new Map(Object.entries(names));
  const handle = (name: string) => ({
    name,
    createWritable: () => {
      const parts: Uint8Array[] = [];
      return Promise.resolve(
        new WritableStream<Uint8Array>({
          write(data) {
            if (full) throw error('QuotaExceededError');
            parts.push(data);
          },
          close: () => void files.set(name, Buffer.concat(parts).toString()),
        }),
      );
    },
  });
  return {
    files,
    name: 'Clips',
    getFileHandle: (name: string, { create = false } = {}) => {
      if (name === 'folder.mp4') return Promise.reject(error('TypeMismatchError'));
      if (!files.has(name) && !create) return Promise.reject(error('NotFoundError'));
      if (!files.has(name)) files.set(name, '');
      return Promise.resolve(handle(name));
    },
    removeEntry: (name: string) => Promise.resolve(void files.delete(name)),
  };
}
const pick = (folder: unknown) =>
  vi.stubGlobal('window', { showDirectoryPicker: () => Promise.resolve(folder) });
const video = (name: string, text: string) => ({ name, blob: new Blob([text]) });

afterEach(() => vi.unstubAllGlobals());

describe('saving all in a folder', () => {
  it('puts every one there and says where', async () => {
    const folder = folderWith({});
    pick(folder);
    const steps: number[] = [];
    const where = await saveAll([video('a.mp4', 'one'), video('b.mp4', 'two')], (i) =>
      steps.push(i),
    );
    expect(where).toBe('Clips');
    expect(steps).toEqual([0, 1]);
    expect([...folder.files]).toEqual([
      ['a.mp4', 'one'],
      ['b.mp4', 'two'],
    ]);
  });
  it('never writes over what is there', async () => {
    const folder = folderWith({ 'a.mp4': 'mine', 'a (2).mp4': 'mine too' });
    pick(folder);
    await saveAll([video('a.mp4', 'new'), video('folder.mp4', 'new')], () => undefined);
    expect(Object.fromEntries(folder.files)).toEqual({
      'a.mp4': 'mine',
      'a (2).mp4': 'mine too',
      'a (3).mp4': 'new',
      'folder (2).mp4': 'new',
    });
  });
  it('leaves no empty file when the disk is full', async () => {
    const folder = folderWith({ 'old.mp4': 'mine' }, true);
    pick(folder);
    const failed = await saveAll([video('a.mp4', 'one')], () => undefined).catch((err) => err);
    expect(whyNot(failed)).toContain('free space');
    expect([...folder.files.keys()]).toEqual(['old.mp4']);
  });
  it('does nothing when no folder is chosen', async () => {
    vi.stubGlobal('window', { showDirectoryPicker: () => Promise.reject(error('AbortError')) });
    expect(await saveAll([video('a.mp4', 'one')], () => undefined)).toBeNull();
  });
});

it('one file: chosen, called off, or a browser that can’t ask', async () => {
  const folder = folderWith({});
  vi.stubGlobal('window', {
    showSaveFilePicker: () => folder.getFileHandle('x.webm', { create: true }),
  });
  expect(await saveFile(video('a.webm', 'one'))).toBe('x.webm');
  expect(folder.files.get('x.webm')).toBe('one');
  vi.stubGlobal('window', { showSaveFilePicker: () => Promise.reject(error('AbortError')) });
  expect(await saveFile(video('a.webm', 'one'))).toBeNull();
  vi.stubGlobal('window', {});
  expect(await saveFile(video('a.webm', 'one'))).toBeUndefined();
  expect(canPickFolder()).toBe(false);
});
