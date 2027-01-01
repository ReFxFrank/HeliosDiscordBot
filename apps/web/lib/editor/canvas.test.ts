import { describe, expect, it } from 'vitest';
import { spotOf } from './draw';
import { backOf, isClear, layoutOf, setBack, setFrame, USUAL_CUTS } from './layouts';
import {
  blankDoc,
  canvasOf,
  docSchema,
  frameOf,
  markOf,
  unitOf,
  type Clip,
  type Doc,
} from './model';
import { fileName, pictureSize, pixels, qualityOf } from './quality';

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
const wide = (...clips: Clip[]): Doc => ({ ...blankDoc(), shape: 'wide', clips });
const SMALL = { w: 500, h: 500 };

describe('a picture of any size', () => {
  it('is saved with its size, and not without', () => {
    const doc = setFrame(wide(), SMALL);
    expect(docSchema.parse(doc)).toEqual(doc);
    expect([doc.shape, canvasOf(doc), frameOf(doc)]).toEqual(['picture', SMALL, SMALL]);
    expect(docSchema.safeParse({ ...doc, size: undefined }).success).toBe(false);
    for (const w of [15, 4097, 500.5]) {
      expect(docSchema.safeParse({ ...doc, size: { w, h: 500 } }).success).toBe(false);
    }
    expect(docSchema.safeParse(wide()).success).toBe(true);
  });

  it('keeps things in their places, and as big for it', () => {
    const place = { x: 0.25, y: 0.75, w: 540, turn: 20 };
    const figure = { kind: 'star', line: { colour: '#ffffff', w: 54 } } as const;
    const doc = wide(
      clip({ place }),
      clip({ id: 'figure01', asset: '', figure, place: { ...place, h: 270 } }),
      clip({ id: 'sticker2' }),
    );
    const small = setFrame(doc, SMALL);
    expect(small.clips.map((each) => each.place)).toEqual([
      { ...place, w: 250 },
      { ...place, w: 250, h: 125 },
      undefined,
    ]);
    expect(small.clips[1]!.figure!.line!.w).toBe(25);
    expect(docSchema.safeParse(small).success).toBe(true);
    expect(spotOf(small.clips[0]!, { width: 100, height: 50 }, SMALL)).toEqual({
      x: 125,
      y: 375,
      w: 250,
      h: 125,
      turn: 20,
    });
    // And back. Which way up a video is changes no sizes.
    expect(setFrame(small, 'wide').clips).toEqual(doc.clips);
    expect(setFrame(doc, 'tall').clips).toEqual(doc.clips);
    expect([unitOf('tall'), unitOf('wide'), unitOf({ w: 540, h: 900 })]).toEqual([1, 1, 0.5]);
  });

  it('is see-through at first, and remembers another background', () => {
    const doc = setFrame(wide(), SMALL);
    expect([isClear(doc), backOf(layoutOf(doc, null))]).toEqual([true, 'clear']);
    expect(isClear(setFrame(doc, 'wide'))).toBe(false);
    const red = setBack(doc, null, '#ff0000', USUAL_CUTS);
    const again = setFrame(setFrame(red, 'tall'), { w: 800, h: 20 });
    expect([isClear(again), backOf(layoutOf(again, null))]).toEqual([false, '#ff0000']);
    expect(docSchema.safeParse(again).success).toBe(true);
  });

  it('stays the same when nothing changes, and a save notices when it does', () => {
    const doc = setFrame(wide(clip()), SMALL);
    expect(setFrame(doc, { ...SMALL })).toBe(doc);
    const marks = [
      wide(clip()),
      doc,
      setFrame(doc, { w: 500, h: 501 }),
      wide(clip({ look: { filter: 'bw' } })),
      wide(clip({ look: { filter: 'noir' } })),
      wide(clip({ see: 0.5 })),
    ].map((each) => markOf('name', each));
    expect(new Set(marks).size).toBe(marks.length);
  });

  it('is exactly that big as a picture, and even as a video', () => {
    const size = (w: number, h: number) => {
      const doc = setFrame(wide(), { w, h });
      const { side } = qualityOf(doc);
      const video = pixels(frameOf(doc), side);
      return [pictureSize(doc), [video.w, video.h], side];
    };
    expect(size(500, 501)).toEqual([{ w: 500, h: 501 }, [500, 502], 720]);
    expect(size(1920, 1080)[2]).toBe(1080);
    expect(size(4096, 4096)[2]).toBe(2160);
    expect(pictureSize(wide())).toEqual({ w: 1920, h: 1080 });
    const big = { ...wide(), quality: { side: 2160, fps: 60 } } as Doc;
    expect(pictureSize(big)).toMatchObject({ w: 3840, h: 2160 });
    expect([fileName('Frog: 1', 'png'), fileName('', 'png')]).toEqual([
      'Frog 1.png',
      'Picture.png',
    ]);
  });
});
