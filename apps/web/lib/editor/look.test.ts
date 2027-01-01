import { describe, expect, it } from 'vitest';
import { FILTERS, gradeData, isPlain, matrixOf, tinted, type Filter } from './look';
import { blankDoc, docSchema, type Clip, type Doc, type Look } from './model';
import { setLook, setPlace, setSee, split } from './ops';

const clip = (more: Partial<Clip> = {}): Clip => ({
  id: 'sticker1',
  line: 'element',
  asset: 'asset001',
  start: 0,
  len: 300,
  in: 0,
  volume: 1,
  muted: false,
  ...more,
});
const doc = (...clips: Clip[]): Doc => ({ ...blankDoc(), clips });
const shown = (look: Look, rgb: readonly number[]) => {
  // In the middle, where dark edges do nothing.
  const data = new Uint8ClampedArray([...rgb, 200]);
  gradeData(data, 1, 1, look);
  return [...data];
};
const RED = [200, 40, 60];

describe('a look', () => {
  it('changes nothing until something is set', () => {
    expect(shown({}, RED)).toEqual([...RED, 200]);
    for (const filter of Object.keys(FILTERS) as Filter[]) {
      expect(shown({ filter, by: 0 }, RED)).toEqual([...RED, 200]);
      expect(shown({ filter }, RED)).not.toEqual([...RED, 200]);
      const rows = matrixOf({ filter }).flat();
      expect(rows.every(Number.isFinite)).toBe(true);
    }
    expect([isPlain(undefined), isPlain({ filter: 'bw', by: 0 }), isPlain({ blur: 0.1 })]).toEqual([
      true,
      true,
      false,
    ]);
  });

  it('makes black and white grey, and keeps white white and black black', () => {
    const [r, g, b, a] = shown({ filter: 'bw' }, RED);
    expect([g, b, a]).toEqual([r, r, 200]);
    for (const grey of [0, 255]) {
      expect(shown({ filter: 'bw' }, [grey, grey, grey]).slice(0, 3)).toEqual([grey, grey, grey]);
    }
    expect(shown({ colour: -1 }, RED)).toEqual(shown({ filter: 'bw' }, RED));
    expect(shown({ filter: 'negative' }, RED)).toEqual([55, 215, 195, 200]);
  });

  it('goes the way its slider says', () => {
    const sum = (look: Look) =>
      shown(look, [100, 120, 140])
        .slice(0, 3)
        .reduce((a, n) => a + n, 0);
    expect(sum({ light: 0.5 })).toBeGreaterThan(sum({}));
    expect(sum({ light: -0.5 })).toBeLessThan(sum({}));
    const warm = shown({ warm: 1 }, [100, 120, 140]);
    expect([warm[0]! > 100, warm[2]! < 140]).toEqual([true, true]);
    expect(shown({ contrast: 1 }, [200, 50, 127])[0]).toBe(255);
  });

  it('darkens the corners, not the middle', () => {
    const data = new Uint8ClampedArray(21 * 21 * 4).fill(200);
    gradeData(data, 21, 21, { edges: 1 });
    expect([data[(10 * 21 + 10) * 4], data[0]! < 30]).toEqual([200, true]);
  });

  it('gives a shape other colours', () => {
    const figure = {
      kind: 'star',
      fill: '#c8283c',
      line: { colour: '#ffffff', w: 8 },
      see: 0.5,
    } as const;
    expect(tinted(figure, { filter: 'negative' })).toEqual({
      ...figure,
      fill: '#37d7c3',
      line: { colour: '#000000', w: 8 },
    });
  });
});

describe('looks in a project', () => {
  it('are for what can be seen, and leave nothing behind', () => {
    const plain = doc(
      clip(),
      clip({ id: 'video001', line: 'video' }),
      clip({ id: 'sound001', line: 'sound' }),
    );
    const ids = plain.clips.map(({ id }) => id);
    const next = setSee(setLook(plain, ids, { filter: 'bw', light: 0.2, warm: 0 }), ids, 0.4);
    expect(next.clips.map(({ look, see }) => [look, see])).toEqual([
      [{ filter: 'bw', light: 0.2 }, 0.4],
      [{ filter: 'bw', light: 0.2 }, 0.4],
      [undefined, undefined],
    ]);
    expect(docSchema.safeParse(next).success).toBe(true);
    // How much of a filter goes along with it.
    expect(setLook(next, ids, { by: 0.5 }).clips[0]!.look!.by).toBe(0.5);
    const off = setLook(setLook(next, ids, { by: 0.5 }), ids, { filter: undefined, light: 0 });
    expect(setSee(off, ids, 1)).toEqual(plain);
    expect(setSee(plain, ids, 1)).toBe(plain);
    expect(
      split(next, 'video001', 100, 'piece001').clips.find((c) => c.id === 'piece001'),
    ).toMatchObject({ look: { filter: 'bw', light: 0.2 }, see: 0.4 });
  });

  it('lets a picture be stretched, and takes that back', () => {
    const at = { x: 0.5, y: 0.5, w: 300, turn: 0 };
    const wide = setPlace(doc(clip()), 'sticker1', { ...at, h: 90 });
    expect(wide.clips[0]!.place).toEqual({ ...at, h: 90 });
    expect(setPlace(wide, 'sticker1', at).clips[0]!.place).toEqual(at);
  });
});
