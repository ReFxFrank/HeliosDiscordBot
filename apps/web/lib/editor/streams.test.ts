import { describe, expect, it, vi } from 'vitest';
import { ApiError, memoryApi, type EditorApi } from './api';
import type { Asset, PartImport, Vod } from './model';
import { endAt, partProblem, secondsIn, startAt, Streams } from './streams';

describe('times as people type them', () => {
  it('reads hours, minutes and seconds', () => {
    expect(secondsIn('1:02:03')).toBe(3723);
    expect(secondsIn(' 62:03 ')).toBe(3723);
    expect(secondsIn('90')).toBe(90);
    expect(secondsIn('0:05')).toBe(5);
  });
  it('says no to anything else', () => {
    for (const text of ['', ':', '1:', '1:60', '1:2:3:4', '-1', '1.5', 'abc', '1:99:00']) {
      expect(secondsIn(text), text).toBeNull();
    }
  });
});

describe('choosing a part', () => {
  const HOUR = 3600;
  it('is always one Twitch takes, wherever the buttons are pressed', () => {
    for (let at = 0; at <= 200; at += 0.7) {
      for (const [from, to] of [
        [0, 30],
        [100, 105],
        [140, 200],
      ] as const) {
        const start = startAt(at, to, 200);
        const end = endAt(at, from, 200);
        expect(partProblem(start.from, start.to, 200)).toBeNull();
        expect(partProblem(end.from, end.to, 200)).toBeNull();
      }
    }
  });
  it('keeps the other side while that fits', () => {
    expect(startAt(100.9, 130, HOUR)).toEqual({ from: 100, to: 130 });
    expect(startAt(200, 130, HOUR)).toEqual({ from: 200, to: 260 });
    expect(endAt(150.2, 100, HOUR)).toEqual({ from: 100, to: 151 });
    expect(endAt(500, 100, HOUR)).toEqual({ from: 100, to: 500 });
    expect(endAt(50, 100, HOUR)).toEqual({ from: 0, to: 50 });
    expect(startAt(100, 3000, HOUR)).toEqual({ from: 100, to: 160 });
  });
  it('knows the limits', () => {
    expect(partProblem(0, 1, HOUR)).toBeNull();
    expect(partProblem(0, 1800, HOUR)).toBeNull();
    expect(partProblem(0, 1801, HOUR)).toBe('Up to 30 minutes at a time. This is 30:01.');
    expect(partProblem(10, 10, HOUR)).toMatch(/after the start/);
    expect(partProblem(HOUR - 10, HOUR + 1, HOUR)).toMatch(/past the end/);
  });
});

const vod: Vod = { id: '1', title: 'S', at: '2026-12-28T20:00:00Z', seconds: 900, thumb: null };
const part = { vod, from: 10, length: 20 };
const made = (id: string, over: Partial<PartImport> = {}): PartImport => ({
  id,
  vod: { id: '1', title: 'S', at: vod.at, from: 10 },
  length: 20,
  title: 'T',
  state: 'waiting',
  done: 0,
  message: null,
  asset: null,
  ...over,
});
const make = (over: Partial<EditorApi>) => {
  const arrived = vi.fn();
  const say = vi.fn();
  const streams = new Streams({ ...memoryApi(), ...over }, () => undefined, arrived, say);
  return { streams, arrived, say };
};

describe('bringing a part in', () => {
  it('never asks for it twice when an answer got lost', async () => {
    const ids: string[] = [];
    let there = false;
    const { streams } = make({
      startImport: ({ id }) => {
        ids.push(id);
        return Promise.reject(new ApiError(0, 'away'));
      },
      getImport: (id) =>
        there ? Promise.resolve(made(id)) : Promise.reject(new ApiError(0, 'away')),
    });
    expect(await streams.bring(part, 'p')).toBe('away');
    there = true;
    expect(await streams.bring(part, 'p')).toBeNull();
    expect(ids[0]).toBe(ids[1]);
    expect(streams.state.imports).toHaveLength(1);
    // Another part is another one.
    await streams.bring({ ...part, from: 50 }, 'p');
    expect(ids[2]).not.toBe(ids[0]);
    streams.dispose();
  });

  it('takes one that was in all along', async () => {
    const asset = { id: 'asset1' } as Asset;
    const { streams, arrived } = make({
      startImport: ({ id }) => Promise.resolve(made(id, { state: 'done', asset })),
    });
    expect(await streams.bring(part, 'project1')).toBeNull();
    expect(arrived.mock.calls).toEqual([[expect.objectContaining({ asset }), 'project1']]);
    expect(streams.state.imports).toHaveLength(0);
    streams.dispose();
  });

  it('says what Twitch refused, and keeps nothing of it', async () => {
    const { streams } = make({ startImport: () => Promise.reject(new ApiError(403, 'No.')) });
    expect(await streams.bring(part, 'p')).toBe('No.');
    expect(streams.state.imports).toHaveLength(0);
    streams.dispose();
  });

  it('hands over one that was in just before it was stopped', async () => {
    const asset = { id: 'asset1' } as Asset;
    const { streams, arrived } = make({
      startImport: ({ id }) => Promise.resolve(made(id)),
      dropImport: (id) => Promise.resolve(made(id, { state: 'done', asset })),
    });
    await streams.bring(part, 'project1');
    await streams.drop(streams.state.imports[0]!.id);
    expect(arrived).toHaveBeenCalledOnce();
    expect(streams.state.imports).toHaveLength(0);
    streams.dispose();
  });

  it('hands over what came in, with the project it was for', async () => {
    vi.useFakeTimers();
    const asset = { id: 'asset1' } as Asset;
    let state: PartImport['state'] = 'saving';
    const { streams, arrived } = make({
      startImport: ({ id }) => Promise.resolve(made(id)),
      getImport: (id) =>
        Promise.resolve(made(id, { state, asset: state === 'done' ? asset : null })),
    });
    await streams.bring(part, 'project1');
    await vi.advanceTimersByTimeAsync(2100);
    expect(streams.state.imports[0]?.state).toBe('saving');
    state = 'done';
    await vi.advanceTimersByTimeAsync(2100);
    expect(arrived.mock.calls).toEqual([[expect.objectContaining({ asset }), 'project1']]);
    expect(streams.state.imports).toHaveLength(0);
    streams.dispose();
    vi.useRealTimers();
  });
});

describe('the list', () => {
  it('goes on where it was, without doubles, and starts over after connecting', async () => {
    const { streams } = make({});
    await streams.show();
    expect(streams.state.vods).toHaveLength(30);
    await Promise.all([streams.more(), streams.more()]);
    expect(streams.state.vods).toHaveLength(60);
    await streams.more();
    await streams.more();
    expect(new Set(streams.state.vods.map((each) => each.id)).size).toBe(70);
    await streams.use(false);
    expect(streams.state.vods).toHaveLength(0);
    expect(streams.state.twitch?.state).toBe('off');
    await streams.use(true);
    expect(streams.state.vods).toHaveLength(30);
  });
});
