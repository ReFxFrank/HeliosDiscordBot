import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, memoryApi, type EditorApi } from './api';
import { blankDoc, docEnd, isComplete, type Asset, type Clip, type Meta } from './model';
import { layoutOf, USUAL_CUTS } from './layouts';
import { MOST_PIECES, Session, wantedCells } from './session';

const meta: Meta = { duration: 20, width: 1920, height: 1080, sound: true };
const probe = vi.hoisted(() => vi.fn());
vi.mock('./media', async (original) => ({ ...(await original<object>()), probe }));

const notes = new Map<string, string>();
beforeEach(() => {
  vi.useFakeTimers();
  notes.clear();
  probe.mockReset().mockResolvedValue({ kind: 'video', meta });
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => notes.get(key) ?? null,
    setItem: (key: string, value: string) => void notes.set(key, value),
    removeItem: (key: string) => void notes.delete(key),
    key: (i: number) => [...notes.keys()][i] ?? null,
    get length() {
      return notes.size;
    },
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const later = (ms = 1000) => vi.advanceTimersByTimeAsync(ms);
const open = async (api: EditorApi) => {
  const session = new Session(api, 'here');
  await session.start();
  return session;
};
const file = (name = 'clip.mp4', size = 1000) => ({
  file: new File([new Uint8Array(size)], name),
  handle: null,
});
const atEnd = { line: null, at: null };

describe('importing', () => {
  it('puts a video on the timeline and saves the file and the project', async () => {
    const api = memoryApi();
    const session = await open(api);
    await session.import([file()], atEnd);
    expect(session.doc.clips).toMatchObject([{ line: 'video', start: 0, len: 1200 }]);
    await later();
    const { assets, projects } = await api.library();
    expect(assets[0]?.files.every(isComplete)).toBe(true);
    expect(projects).toHaveLength(1);
    expect(session.state.saving).toBe('saved');
    expect(session.state.jobs.size).toBe(0);
  });

  it('doesn’t send the same file twice', async () => {
    const api = memoryApi();
    const session = await open(api);
    await session.import([file(), file()], atEnd);
    expect(session.state.assets.size).toBe(1);
    expect(session.doc.clips.map((clip) => clip.start)).toEqual([0, 1200]);
  });

  it('goes on after a dropped connection, from where it was', async () => {
    const api = memoryApi();
    const at: number[] = [];
    const { send } = api;
    let calls = 0;
    api.send = (id, from, data, signal) => {
      at.push(from);
      if (++calls === 2) return Promise.reject(new ApiError(0, 'gone'));
      return send(id, from, data, signal);
    };
    const session = await open(api);
    const mb = 1024 ** 2;
    await session.import([file('big.mp4', 20 * mb)], atEnd);
    await later(5000);
    expect(at).toEqual([0, 8 * mb, 8 * mb, 16 * mb]);
    expect([...session.state.assets.values()][0]?.files.every(isComplete)).toBe(true);
  });

  it('takes a file the server refuses off the timeline again', async () => {
    const api = memoryApi();
    api.send = () => Promise.reject(new ApiError(415, 'Not a video.'));
    const session = await open(api);
    await session.import([file()], atEnd);
    await later();
    expect(session.doc.clips).toEqual([]);
    expect(session.state.notice).toMatchObject({ text: 'Not a video.', bad: true });
  });

  it('puts short sounds, long sounds and pictures each on their own line', async () => {
    const session = await open(memoryApi());
    const kinds = [
      ['audio', 2, 'sound'],
      ['audio', 90, 'audio'],
      ['image', 0, 'element'],
    ] as const;
    for (const [kind, duration, line] of kinds) {
      probe.mockResolvedValueOnce({ kind, meta: { ...meta, duration } });
      await session.import([file(`${line}.x`)], atEnd);
      expect(session.selected?.line).toBe(line);
    }
  });
});

describe('saving', () => {
  it('a refresh right after a change loses nothing', async () => {
    const api = memoryApi();
    const first = await open(api);
    await first.import([file()], atEnd);
    await later();
    first.seek(300);
    first.cut();
    expect(first.doc.clips).toHaveLength(2);
    // Gone before the save went out.
    const second = await open(api);
    expect(second.doc.clips).toHaveLength(2);
    await later();
    expect((await api.openProject(second.state.id)).doc.clips).toHaveLength(2);
  });

  it('keeps trying while the server is away', async () => {
    const api = memoryApi();
    const session = await open(api);
    const { createProject } = api;
    api.createProject = () => Promise.reject(new ApiError(0, 'gone'));
    session.rename('Frogs');
    await later();
    expect(session.state.saving).toBe('held');
    api.createProject = createProject;
    await later(10_000);
    expect(session.state.saving).toBe('saved');
    expect((await api.library()).projects[0]?.name).toBe('Frogs');
  });

  it('is not fooled when only the answer got lost', async () => {
    const api = memoryApi();
    const session = await open(api);
    session.rename('One');
    await later();
    const { saveProject } = api;
    api.saveProject = async (id, change) => {
      await saveProject(id, change);
      api.saveProject = saveProject;
      throw new ApiError(0, 'gone');
    };
    session.rename('Two');
    await later(10_000);
    expect(session.state).toMatchObject({ saving: 'saved', conflict: null });
  });

  it('never overwrites another tab, and can keep both', async () => {
    const api = memoryApi();
    const one = await open(api);
    one.rename('Mine');
    await later();
    const { id } = one.state;
    await api.saveProject(id, { rev: 1, name: 'Theirs' });
    one.rename('Mine, later');
    await later();
    expect(one.state.conflict?.name).toBe('Theirs');
    one.settleConflict('mine');
    await later();
    const names = (await api.library()).projects.map((row) => row.name).sort();
    expect(names).toEqual(['Mine, later (copy)', 'Theirs']);
  });

  it('a draft of a project deleted elsewhere lives on', async () => {
    const api = memoryApi();
    const one = await open(api);
    one.rename('Kept');
    await later();
    one.rename('Kept too');
    await api.deleteProject(one.state.id);
    const two = await open(api);
    expect(two.state.name).toBe('Kept too');
    await later();
    expect((await api.library()).projects.map((row) => row.name)).toEqual(['Kept too']);
  });

  it('two tabs with two projects never lose each other’s unsaved changes', async () => {
    const api = memoryApi();
    const one = await open(api);
    one.rename('One');
    await later();
    const { saveProject } = api;
    api.saveProject = () => Promise.reject(new ApiError(0, 'gone'));
    one.rename('One, changed');
    await later();
    expect(one.state.saving).toBe('held');
    api.saveProject = saveProject;
    // The other tab: opens something else, changes and saves it.
    const two = await open(api);
    await two.fresh();
    two.rename('Two');
    await later();
    one.dispose();
    const three = await open(api);
    await three.open(one.state.id);
    expect(three.state.name).toBe('One, changed');
  });

  it('two tabs with the same project both keep their unsaved changes', async () => {
    const api = memoryApi();
    const one = await open(api);
    one.rename('Pond');
    await later();
    const two = await open(api);
    two.rename('Pond B');
    await later();
    one.rename('Pond A');
    await later();
    expect(one.state.conflict).not.toBeNull();
    // Before that is answered, the other tab goes on, and this one is refreshed.
    two.rename('Pond B2');
    await later();
    const three = await open(api);
    expect(three.state.projects.map((row) => row.name).sort()).toEqual([
      'Pond A (copy)',
      'Pond B2',
    ]);
    await three.open(three.state.projects.find((row) => row.name === 'Pond A (copy)')!.id);
    await later();
    const names = (await api.library()).projects.map((row) => row.name).sort();
    expect(names).toEqual(['Pond A (copy)', 'Pond B2']);
  });

  it('knows its own save again when the answer got lost and more changed since', async () => {
    const api = memoryApi();
    const session = await open(api);
    session.rename('One');
    await later();
    const { saveProject } = api;
    api.saveProject = async (id, to) => {
      await saveProject(id, to);
      throw new ApiError(0, 'gone');
    };
    session.rename('Two');
    await later();
    api.saveProject = saveProject;
    session.rename('Three');
    await later(5000);
    expect(session.state).toMatchObject({ saving: 'saved', conflict: null, name: 'Three' });
    expect((await api.library()).projects[0]?.name).toBe('Three');
    // The same, with a refresh before the answer came.
    api.saveProject = async (id, to) => {
      await saveProject(id, to);
      return new Promise(() => undefined);
    };
    session.rename('Four');
    await later();
    session.rename('Five');
    api.saveProject = saveProject;
    const next = await open(api);
    await later();
    expect(next.state).toMatchObject({ saving: 'saved', conflict: null, name: 'Five' });
  });

  it('waits for a save on its way before it shows another project', async () => {
    const api = memoryApi();
    const session = await open(api);
    session.rename('One');
    await later();
    const one = session.state.id;
    await session.fresh();
    session.rename('Two');
    await later();
    const { openProject, saveProject } = api;
    api.openProject = async (id) => {
      session.rename('Two, changed');
      await new Promise((resolve) => setTimeout(resolve, 1000));
      return openProject(id);
    };
    api.saveProject = async (id, to) => {
      await new Promise((resolve) => setTimeout(resolve, 3000));
      return saveProject(id, { ...to, rev: 99 });
    };
    void session.open(one);
    await later(10_000);
    // Changed elsewhere meanwhile: that is asked about the right project.
    expect(session.state.name).toBe('Two, changed');
    expect(session.state.conflict?.name).toBe('Two');
  });

  it('an editor that was left stops saving', async () => {
    const api = memoryApi();
    const one = await open(api);
    one.rename('One');
    await later();
    const { saveProject } = api;
    api.saveProject = () => Promise.reject(new ApiError(0, 'gone'));
    one.rename('Old');
    one.dispose();
    await later();
    let saves = 0;
    api.saveProject = (id, to) => {
      saves++;
      return saveProject(id, to);
    };
    await later(120_000);
    expect(saves).toBe(0);
    const two = await open(api);
    expect(two.state.name).toBe('Old');
    two.rename('New');
    await later();
    expect(two.state).toMatchObject({ saving: 'saved', conflict: null, name: 'New' });
  });

  it('left while still opening, it makes nothing up and keeps the draft', async () => {
    const api = memoryApi();
    const { createProject } = api;
    api.createProject = () => Promise.reject(new ApiError(0, 'gone'));
    const one = await open(api);
    one.rename('Mine');
    await later();
    one.dispose();
    api.createProject = createProject;
    const two = new Session(api, 'here');
    const starting = two.start();
    two.dispose();
    await starting;
    await later();
    expect((await api.library()).projects).toEqual([]);
    expect((await open(api)).state.name).toBe('Mine');
  });

  it('keeps the changes when deleting the project didn’t work', async () => {
    const api = memoryApi();
    const session = await open(api);
    session.rename('One');
    await later();
    api.deleteProject = () => Promise.reject(new ApiError(0, 'gone'));
    session.rename('One, changed');
    await session.deleteProject(session.state.id);
    await later();
    expect((await api.library()).projects[0]?.name).toBe('One, changed');
  });

  it('saves what was changed while another project was opening', async () => {
    const api = memoryApi();
    const session = await open(api);
    session.rename('One');
    await later();
    const one = session.state.id;
    await session.fresh();
    session.rename('Two');
    await later();
    const { openProject } = api;
    api.openProject = async (id) => {
      session.rename('Two, changed');
      return openProject(id);
    };
    await session.open(one);
    expect(session.state.name).toBe('One');
    const names = (await api.library()).projects.map((row) => row.name).sort();
    expect(names).toEqual(['One', 'Two, changed']);
  });

  it('nothing can be changed, and no draft lost, while the server can’t be reached at first', async () => {
    const api = memoryApi();
    const one = await open(api);
    one.rename('One');
    await later();
    one.rename('One, changed');
    const { library } = api;
    api.library = () => Promise.reject(new ApiError(0, 'gone'));
    const two = await open(api);
    expect(two.state.phase).toBe('failed');
    two.rename('Blank');
    api.library = library;
    await two.start();
    expect(two.state.name).toBe('One, changed');
  });

  it('never gets longer than what can be saved', async () => {
    probe.mockResolvedValue({ kind: 'video', meta: { ...meta, duration: 5 * 3600 } });
    const session = await open(memoryApi());
    for (let i = 0; i < 4; i++) await session.import([file()], atEnd);
    expect(session.doc.clips).toHaveLength(2);
    expect(session.state.notice?.text).toMatch(/12 hours/);
    await later();
    expect(session.state.saving).toBe('saved');
  });

  it('a deleted project stays deleted', async () => {
    const api = memoryApi();
    const session = await open(api);
    session.rename('Gone');
    await later();
    session.rename('Gone soon');
    await session.deleteProject(session.state.id);
    await later(5000);
    expect((await api.library()).projects).toEqual([]);
  });
});

describe('a part of a past stream', () => {
  const vod = { id: '1', title: 'S', at: '2026-12-28T20:00:00Z', seconds: 9000, thumb: null };
  /** The file has whole pieces of the stream: it begins at `begins` and is 40 seconds long. */
  const bring = async (begins: number, from: number, length: number, seconds = 40) => {
    const api = memoryApi();
    const link = { id: '1', title: 'S', at: vod.at };
    const asset: Asset = {
      id: 'asset001',
      kind: 'video',
      name: 'S',
      size: 9,
      meta: {
        duration: seconds,
        width: 1920,
        height: 1080,
        sound: true,
        pick: { from: from - begins, length },
      },
      stored: 'whole',
      files: [{ id: 'file0001', cell: -1, from: 0, size: 9, received: 9 }],
      vod: { ...link, from: begins },
    };
    api.startImport = ({ id }) =>
      Promise.resolve({
        id,
        vod: { ...link, from },
        length,
        title: 'S',
        state: 'done',
        done: 1,
        message: 'Some of it is muted.',
        asset,
      });
    const session = await open(api);
    await session.streams.bring({ vod, from, length }, session.state.id);
    return session;
  };

  it('shows exactly what was picked, with the rest of the file to spare', async () => {
    const session = await bring(1830.983, 1835, 25);
    expect(session.doc.clips).toMatchObject([{ line: 'video', start: 0, in: 241, len: 1500 }]);
    expect(session.state.notice?.text).toMatch(/end of the timeline\. Some of it is muted\./);
    session.undo();
    expect(session.doc.clips).toHaveLength(0);
    // Put in again later, from My files.
    session.add('asset001');
    expect(session.doc.clips).toMatchObject([{ in: 241, len: 1500 }]);
  });

  it('waits until a drag has ended', async () => {
    const session = await bring(100, 102, 5);
    session.hold();
    session.add('asset001', { line: null, at: null });
    expect(session.doc.clips).toHaveLength(1);
    session.letGo();
    expect(session.doc.clips).toMatchObject([{ start: 0 }, { start: 300, in: 120, len: 300 }]);
  });

  it('never reaches past the file', async () => {
    const { doc } = await bring(8980, 8990, 10, 19.5);
    expect(doc.clips).toMatchObject([{ in: 600, len: 570 }]);
  });
});

describe('stickers and sounds', () => {
  const picture = { kind: 'image', meta: { duration: 0, width: 400, height: 200, sound: false } };
  const withVideo = async (api = memoryApi()) => {
    const session = await open(api);
    await session.import([file()], atEnd);
    probe.mockResolvedValue(picture);
    const [id] = await session.import([file('tag.png', 300)], null);
    return { api, session, id: id! };
  };

  it('stay in their tab until they are used, and can be used at the same time', async () => {
    const { session, id } = await withVideo();
    expect(session.doc.clips).toHaveLength(1);
    session.seek(100);
    session.add(id);
    session.add(id);
    expect(session.doc.clips.slice(1).map((clip) => [clip.line, clip.start])).toEqual([
      ['element', 100],
      ['element', 100],
    ]);
  });

  it('dropped on the picture they go there, at their usual size', async () => {
    const { session, id } = await withVideo();
    session.add(id, { line: null, at: null, spot: { x: 0.2, y: 0.9 } });
    expect(session.selected?.place).toEqual({ x: 0.2, y: 0.9, w: 400, turn: 0 });
    session.undo();
    expect(session.doc.clips).toHaveLength(1);
  });

  it('with the playhead at the end, go on the last bit instead of after the video', async () => {
    const { session, id } = await withVideo();
    session.seek(1200);
    session.add(id);
    expect(session.selected).toMatchObject({ start: 900, len: 300 });
  });

  it('moving one is saved, and a drag is one step to undo', async () => {
    const { api, session, id } = await withVideo();
    session.add(id);
    const clip = session.selected!;
    session.putAt(clip.id, { x: 0.3, y: 0.3, w: 200, turn: 0 }, 'one');
    session.putAt(clip.id, { x: 0.1, y: 0.2, w: 200, turn: 45 }, 'one');
    await later();
    const saved = await api.openProject(session.state.id);
    expect(saved.doc.clips[1]?.place).toEqual({ x: 0.1, y: 0.2, w: 200, turn: 45 });
    session.undo();
    expect(session.doc.clips[1]?.place).toBeUndefined();
  });

  it('several can be selected, and are copied, cut and deleted together', async () => {
    const { session, id } = await withVideo();
    session.add(id);
    const [video, sticker] = session.doc.clips.map((clip) => clip.id);
    session.select(video!);
    session.selectMore(sticker!);
    expect(session.state).toMatchObject({ selected: sticker, picked: [video, sticker] });
    const before = session.doc;
    session.again();
    expect(session.doc.clips).toHaveLength(4);
    expect(session.state.picked).toHaveLength(2);
    expect(session.state.picked).not.toContain(video);
    session.remove();
    expect(session.doc).toEqual(before);
    session.undo();
    session.undo();
    expect(session.doc).toBe(before);
    expect(session.state.picked).toEqual([]);

    session.select(video!);
    session.selectMore(sticker!);
    session.selectMore(sticker!);
    expect(session.state).toMatchObject({ selected: video, picked: [video] });
    session.selectMore(sticker!);
    session.seek(100);
    session.cut();
    expect(session.doc.clips).toHaveLength(4);
    session.copy();
    session.seek(1200);
    session.paste();
    expect(session.doc.clips).toHaveLength(6);
  });

  it('Shift selects from what was clicked before, and Ctrl starts a new place to go from', async () => {
    const { session } = await withVideo();
    for (const at of [200, 400, 600, 800]) {
      session.select(null);
      session.seek(at);
      session.cut();
    }
    const lines = ['element', 'video'] as const;
    const ids = session.doc.clips.toSorted((a, b) => a.start - b.start).map((clip) => clip.id);
    const now = () => session.picked.map((clip) => ids.indexOf(clip.id)).sort();
    session.select(null);
    session.selectTo(ids[2]!, lines);
    expect(now()).toEqual([2]);
    session.selectTo(ids[4]!, lines);
    expect(now()).toEqual([2, 3, 4]);
    expect(session.state.selected).toBe(ids[4]);
    session.selectTo(ids[1]!, lines);
    expect(now()).toEqual([1, 2]);
    session.selectMore(ids[4]!);
    expect(now()).toEqual([1, 2, 4]);
    session.selectTo(ids[3]!, lines);
    expect(now()).toEqual([3, 4]);
    // What it started from is gone: from what is selected then.
    session.select(ids[0]!);
    session.remove();
    session.selectTo(ids[2]!, lines);
    expect(now()).toEqual([2]);
  });

  it('a recording without its background is pasted like that into another project', async () => {
    const { session } = await withVideo();
    const { asset } = session.doc.clips[0]!;
    session.takeAway(asset, true);
    session.changeKey(asset, { by: 0.5 });
    const keys = { [asset]: { colour: '#000000', by: 0.5 } };
    expect(session.doc.keys).toEqual(keys);
    session.select(session.doc.clips[0]!.id);
    session.copy();
    session.takeAway(asset, false);
    session.paste();
    expect(session.doc.keys).toBeUndefined();
    await later();
    await session.fresh();
    session.paste();
    expect(session.doc.clips).toHaveLength(1);
    expect(session.doc.keys).toEqual(keys);
  });

  it('the order of the clicks makes no difference', async () => {
    const { session, id } = await withVideo();
    for (const at of [800, 400]) {
      session.select(null);
      session.seek(at);
      session.cut();
    }
    session.seek(1000);
    session.add(id);
    session.add(id);
    // Or they are the same, and nothing would show which is in front.
    session.putAt(session.selected!.id, { x: 0.2, y: 0.2, w: 100, turn: 0 }, 'x');
    const base = session.doc;
    const ids = (line: Clip['line']) =>
      base.clips
        .filter((clip) => clip.line === line)
        .sort((a, b) => a.start - b.start)
        .map((clip) => clip.id);
    const after = (picked: string[], work: () => void) => {
      session.select(picked[0]!);
      for (const each of picked.slice(1)) session.selectMore(each);
      work();
      const clips = session.doc.clips.map(({ id: _, ...clip }) => clip);
      const added = session.doc.clips.length - base.clips.length;
      const front = session.doc.clips.slice(-2).map((clip) => clip.start);
      session.undo();
      expect(session.doc).toBe(base);
      return { clips, added, front };
    };
    const last = ids('video').slice(1);
    const remove = () => session.remove();
    expect(after(last, remove)).toEqual(after([...last].reverse(), remove));
    const two = ids('element');
    const again = () => session.again();
    expect(after(two, again)).toEqual(after([...two].reverse(), again));
  });

  it('a box dragged back leaves a piece without a layout of its own', async () => {
    const { session } = await withVideo();
    session.seek(400);
    session.cut();
    const areas = (y: number) => [
      { of: 'cam' as const, x: 0, y: 0, w: 1, h: y },
      { of: 'game' as const, x: 0, y, w: 1, h: 1 - y },
    ];
    session.useLayout('tall', { areas: areas(0.4) });
    session.onlyOne(true);
    const before = session.doc;
    const piece = before.clips[0]!.id;
    session.placeAreas(piece, areas(0.5), 'drag');
    expect(session.doc.clips[0]?.layouts).toBeDefined();
    session.placeAreas(piece, areas(0.4), 'drag');
    expect(session.doc).toBe(before);
  });

  it('every cut can be exported as a video of its own', async () => {
    const { session, id } = await withVideo();
    session.add(id);
    session.rename('Frogs');
    expect(session.parts.map((part) => part.name)).toEqual(['Frogs']);
    session.exportApart('cuts');
    // One piece is the whole video.
    expect(session.parts.map((part) => part.name)).toEqual(['Frogs']);
    session.select(null);
    session.seek(400);
    session.cut();
    expect(session.parts.map(({ name, from, doc }) => [name, from, docEnd(doc)])).toEqual([
      ['Frogs - cut 1', 0, 400],
      ['Frogs - cut 2', 400, 800],
    ]);
  });

  it('can get another name, which stays', async () => {
    const { api, session, id } = await withVideo();
    await session.renameAsset(id, '  Twitch tag ');
    await session.renameAsset(id, '   ');
    expect(session.state.assets.get(id)?.name).toBe('Twitch tag');
    expect((await api.library()).assets.find((each) => each.id === id)?.name).toBe('Twitch tag');
    // The same file again is still that one, whatever it is called now.
    expect(await session.import([file('tag.png', 300)], null)).toEqual([id]);
    expect(session.state.assets.size).toBe(2);
  });

  it('collections are kept, changed and deleted, and never take a file with them', async () => {
    const { api, session, id } = await withVideo();
    const one = { id: 'collection1', tab: 'elements', name: 'Twitch', items: [id] } as const;
    expect(await session.saveCollection({ ...one, items: [...one.items] })).toBe(true);
    expect((await open(api)).state.collections).toEqual([one]);
    await session.saveCollection({ ...one, name: 'Tags', items: [] });
    expect((await api.library()).collections).toMatchObject([{ name: 'Tags', items: [] }]);
    await session.deleteCollection(one.id);
    expect(session.state.collections).toEqual([]);
    expect(session.state.assets.has(id)).toBe(true);
  });

  it('a collection that was deleted in another tab goes away here too', async () => {
    const { api, session, id } = await withVideo();
    const one = { id: 'collection1', tab: 'elements' as const, name: 'Twitch', items: [id] };
    await session.saveCollection(one);
    await api.deleteCollection(one.id);
    expect(await session.saveCollection({ ...one, name: 'Tags' })).toBe(false);
    expect(session.state.collections).toEqual([]);
    expect(session.state.notice?.bad).toBe(true);
  });
});

describe('deleting a file', () => {
  it('names the projects that use it first', async () => {
    const api = memoryApi();
    const session = await open(api);
    await session.import([file()], atEnd);
    await later();
    const id = [...session.state.assets.keys()][0]!;
    expect(await session.deleteAsset(id, false)).toHaveLength(1);
    expect(session.doc.clips).toHaveLength(1);
    expect(await session.deleteAsset(id, true)).toBeNull();
    expect(session.doc.clips).toEqual([]);
    // Gone for good: undo doesn't bring back pieces of it.
    while (session.state.history.past.length) session.undo();
    expect(session.doc.clips).toEqual([]);
    session.redo();
    expect(session.doc.clips).toEqual([]);
  });
});

describe('big recordings', () => {
  const asset = { id: 'bigone', meta: { ...meta, duration: 7200 } } as Asset;
  const clip = (from: number, seconds: number): Clip => ({
    id: `c${from}aaaaa`,
    line: 'video',
    asset: 'bigone',
    start: from * 60,
    in: from * 60,
    len: seconds * 60,
    volume: 1,
    muted: false,
  });
  it('saves only the pieces in use, with a few seconds around them', () => {
    const doc = { ...blankDoc(), clips: [clip(61, 20), clip(3601, 5)] };
    expect(wantedCells(doc, asset)).toEqual({ cells: [1, 2, 119, 120], tooMuch: false });
  });
  it('waits while the whole recording is still on the timeline', () => {
    const { cells, tooMuch } = wantedCells({ ...blankDoc(), clips: [clip(0, 7200)] }, asset);
    expect(cells.length).toBeGreaterThan(MOST_PIECES);
    expect(tooMuch).toBe(true);
  });
});

describe('layouts', () => {
  const areas = [{ of: 'cam' as const, x: 0, y: 0, w: 1, h: 1 }];
  const saved = (id = 'layoutone') => ({
    ...{ id, name: 'Mine', shape: 'wide' as const },
    layout: { areas, cuts: USUAL_CUTS },
  });
  const making = { id: 'layoutone', name: 'Mine', shape: 'wide' as const, areas, isNew: true };

  it('can be chosen before there is a video, and is saved with the project', async () => {
    const api = memoryApi();
    const session = await open(api);
    session.useLayout('tall', { areas });
    await session.import([file()], atEnd);
    await later();
    const { projects } = await api.library();
    expect((await api.openProject(projects[0]!.id)).doc.layouts?.tall?.areas).toEqual(areas);
  });

  it('being made shows in the preview only, and Cancel leaves no trace', async () => {
    const session = await open(memoryApi());
    const { doc } = session;
    session.make({ ...making, use: 'all' });
    expect(session.shown).toBe(doc);
    session.showMaking(true);
    expect(session.shown).toMatchObject({ shape: 'wide', layouts: { wide: { areas } } });
    expect(session.shown).toBe(session.shown);
    session.stopMaking();
    expect(session.shown).toBe(doc);
    expect(session.state.history.past).toHaveLength(0);
  });

  it('only one is the default, and new projects start with it', async () => {
    const api = memoryApi();
    const session = await open(api);
    for (const id of ['layoutone', 'layouttwo']) await session.saveLayout(saved(id));
    await session.setMainLayout('layoutone', true);
    await session.setMainLayout('layouttwo', true);
    expect(session.state.layouts.map((each) => each.main)).toEqual([false, true]);
    expect(session.doc).toEqual(blankDoc());
    await session.fresh();
    expect(session.doc).toMatchObject({ shape: 'wide', layouts: { wide: { areas } } });
    expect(session.state.history.past).toHaveLength(0);
    // Also the very first time the editor opens.
    expect((await open(api)).doc.shape).toBe('wide');
    await session.deleteLayout('layouttwo');
    await session.fresh();
    expect(session.doc).toEqual(blankDoc());
  });

  it('remembers where the facecam is for the next project', async () => {
    const session = await open(memoryApi());
    session.useLayout('tall', { areas });
    const cam = { x: 0.7, y: 0.6, w: 0.25, h: 0.3 };
    session.pointOut(null, 'cam', cam, 'drag');
    session.pointOut(null, 'cam', { ...cam, x: 0.72 }, 'drag');
    expect(session.state.history.past).toHaveLength(2);
    await session.fresh();
    session.useLayout('tall', { areas });
    expect(session.doc.layouts?.tall?.cuts.cam.x).toBe(0.72);
  });

  it('a new project with the default layout has the facecam where it was last pointed out', async () => {
    const session = await open(memoryApi());
    await session.saveLayout(saved());
    await session.setMainLayout('layoutone', true);
    await session.fresh();
    const cam = { x: 0.7, y: 0.6, w: 0.25, h: 0.3 };
    session.pointOut(null, 'cam', cam, 'drag');
    await session.fresh();
    expect(session.doc.layouts?.wide?.cuts.cam).toEqual(cam);
    session.useLayout('wide', saved().layout);
    expect(session.doc.layouts?.wide?.cuts.cam).toEqual(cam);
  });

  it('renaming a layout changes nothing in the project, moving things in it does', async () => {
    const session = await open(memoryApi());
    await session.saveLayout(saved());
    session.useLayout('wide', { areas });
    session.pointOut(null, 'cam', { x: 0.7, y: 0.6, w: 0.25, h: 0.3 }, 'drag');
    const { doc } = session;
    const change = { ...making, isNew: false, use: 'all' as const };
    session.make(change);
    session.changeMaking({ name: 'Other name' });
    await session.saveMaking(null);
    expect(session.state.layouts[0]?.name).toBe('Other name');
    expect(session.doc).toBe(doc);
    session.make(change);
    const to = [{ ...areas[0]!, w: 0.5 }];
    session.changeMaking({ layout: { ...session.state.making!.layout, areas: to } });
    await session.saveMaking(null);
    expect(session.doc.layouts?.wide?.areas).toEqual(to);
    expect(session.doc.layouts?.wide?.cuts).toEqual(doc.layouts?.wide?.cuts);
  });

  it('one made for a piece, or for another project, is never given to all videos', async () => {
    const session = await open(memoryApi());
    await session.import([file()], atEnd);
    session.seek(300);
    session.cut();
    const [one, two] = session.doc.clips.map((clip) => clip.id);
    session.make({ ...making, use: { pieces: [two!] } });
    await session.saveMaking(null);
    const has = () =>
      session.doc.clips.map((clip) => layoutOf(session.doc, clip)?.areas.length ?? 0);
    expect(has()).toEqual([0, 1]);
    expect(session.state.selected).toBe(two);
    session.make({ ...making, id: 'layouttwo', use: { pieces: [two!] } });
    session.select(two!);
    session.remove();
    await session.saveMaking(null);
    expect(session.doc.clips.map((clip) => clip.id)).toEqual([one]);
    expect(has()).toEqual([0]);
    session.make({ ...making, id: 'layoutthree', use: 'all' });
    await session.fresh();
    await session.saveMaking(null);
    expect(session.doc).toEqual(blankDoc());
    expect(session.state.layouts).toHaveLength(3);
  });

  it('undo goes back in the layout that is being made, not in the project', async () => {
    const session = await open(memoryApi());
    session.useLayout('tall', { areas });
    session.make({ ...making, use: 'all' });
    session.showMaking(true);
    const look = () => session.state.making!.layout.areas;
    const put = (x: number, key: string) =>
      session.changeMaking(
        { layout: { ...session.state.making!.layout, areas: [{ ...areas[0]!, w: 0.5, x }] } },
        key,
      );
    session.undo();
    expect(session.doc.shape).toBe('tall');
    expect(session.state.history.past).toHaveLength(1);
    put(0.1, 'a');
    put(0.2, 'a');
    put(0.3, 'b');
    session.undo();
    expect(look()[0]?.x).toBe(0.2);
    session.undo();
    expect(look()).toEqual(areas);
    session.redo();
    expect(look()[0]?.x).toBe(0.2);
    expect(session.state.history.past).toHaveLength(1);
  });

  it('a drag that is called off leaves no step to undo', async () => {
    const session = await open(memoryApi());
    session.useLayout('tall', { areas });
    session.pointOut(null, 'cam', { x: 0.7, y: 0.6, w: 0.25, h: 0.3 }, 'drag');
    session.pointOut(null, 'cam', USUAL_CUTS.cam, 'drag');
    expect(session.state.history.past).toHaveLength(1);
  });

  it('undo also takes back the facecam that is remembered', async () => {
    const session = await open(memoryApi());
    session.useLayout('tall', { areas });
    session.pointOut(null, 'cam', { x: 0.7, y: 0.6, w: 0.25, h: 0.3 }, 'drag');
    session.undo();
    await session.fresh();
    session.useLayout('tall', { areas });
    expect(session.doc.layouts?.tall?.cuts.cam).toEqual(USUAL_CUTS.cam);
  });

  it('the facecam pointed out while changing a layout reaches the pieces that use it', async () => {
    const session = await open(memoryApi());
    await session.import([file()], atEnd);
    await session.saveLayout(saved());
    const { id } = session.doc.clips[0]!;
    session.useLayout('wide', { areas }, [id]);
    session.make({ ...making, isNew: false, use: 'all' });
    const { layout } = session.state.making!;
    const cam = { x: 0.7, y: 0.6, w: 0.25, h: 0.3 };
    session.changeMaking({ layout: { ...layout, cuts: { ...layout.cuts, cam } } });
    await session.saveMaking(null);
    expect(session.doc.clips[0]?.layouts?.wide?.cuts.cam).toEqual(cam);
  });
});

describe('effects', () => {
  const ready = async () => {
    const api = memoryApi();
    const session = await open(api);
    await session.import([file()], atEnd);
    return { api, session };
  };

  it('go on the videos at the playhead, are selected, and are saved', async () => {
    const { api, session } = await ready();
    session.seek(300);
    session.addEffect('shake');
    const [, added] = session.doc.clips;
    expect(added).toMatchObject({ line: 'effect', asset: '', start: 300, len: 60 });
    expect(session.selected).toBe(added);
    // Never past the end of the video.
    session.seek(1190);
    session.addEffect('in');
    expect(session.doc.clips[2]).toMatchObject({ start: 1190, len: 10 });
    session.seek(1200);
    session.addEffect('in');
    expect(session.doc.clips[3]).toMatchObject({ start: 1020, len: 180 });
    await later();
    const { projects } = await api.library();
    expect((await api.openProject(projects[0]!.id)).doc).toEqual(session.doc);
  });

  it('need a video, and don’t count as something to export', async () => {
    const session = await open(memoryApi());
    session.addEffect('in');
    expect(session.doc.clips).toHaveLength(0);
  });

  it('are copied, cut and deleted like everything else, and never count as a missing file', async () => {
    const { session } = await ready();
    session.addEffect('in');
    session.copy();
    session.seek(400);
    session.paste();
    expect(session.doc.clips.filter((c) => c.effect).map((c) => c.start)).toEqual([0, 400]);
    session.seek(460);
    session.cut();
    expect(session.doc.clips.filter((c) => c.effect)).toHaveLength(3);
    expect(session.lacking).toEqual([]);
    session.remove();
    expect(session.doc.clips.filter((c) => c.effect)).toHaveLength(2);
    expect(session.state.notice).toBeNull();
  });

  it('are aimed until something else happens', async () => {
    const { session } = await ready();
    session.addEffect('to');
    const { id } = session.selected!;
    expect(session.state.aiming).toBe(id);
    session.changeEffect([id], { to: { x: 0.2, y: 0.8 } }, 'drag');
    expect(session.state.aiming).toBe(id);
    session.select(null);
    expect(session.state.aiming).toBeNull();
    session.aim(id);
    expect(session.state.selected).toBe(id);
    // Taken back until it isn't there any more.
    session.undo();
    session.undo();
    expect(session.state.aiming).toBeNull();
    expect(session.doc.clips).toHaveLength(1);
  });

  it('of a sticker change in one step while a slider is dragged', async () => {
    const { session } = await ready();
    probe.mockResolvedValue({ kind: 'image', meta: { ...meta, duration: 0, sound: false } });
    await session.import([file('frog.png')], atEnd);
    const { id } = session.selected!;
    const steps = session.steps.past.length;
    for (const by of [0.1, 0.2, 0.3]) session.changeFx([id], { shake: by }, 'shake');
    expect(session.selected!.fx).toEqual({ shake: 0.3 });
    expect(session.steps.past).toHaveLength(steps + 1);
    session.undo();
    expect(session.selected).not.toHaveProperty('fx');
  });
});
