import { describe, expect, it, vi } from 'vitest';
import { boxOf, drawFrame, fill, type Ctx } from './draw';
import {
  circle,
  covers,
  isClear,
  layoutOf,
  moveSplit,
  PREMADE,
  putArea,
  setAreas,
  setBack,
  fillBack,
  filledBack,
  withBack,
  setCut,
  setLayout,
  sizeArea,
  splitsOf,
  tidy,
  USUAL_CUTS,
} from './layouts';
import { blankDoc, docSchema, markOf, SIZE, type Clip, type Doc, type Layout } from './model';
import { split } from './ops';
import { originalOf, pixels } from './quality';

const clip = (id: string, start = 0): Clip => ({
  id,
  line: 'video',
  asset: 'recording1',
  start,
  len: 300,
  in: 0,
  volume: 1,
  muted: false,
});
const doc = (...clips: Clip[]): Doc => ({ ...blankDoc(), clips });
const layout = (name: string, shape: Doc['shape'] = 'tall'): Layout => ({
  areas: [...PREMADE.find((each) => each.name === name && each.shape === shape)!.areas],
  cuts: USUAL_CUTS,
});
const recording = { width: 1920, height: 1080 };

describe('filling an area', () => {
  it('is never stretched and never reaches past the recording', () => {
    for (const { shape, areas } of PREMADE) {
      for (const area of areas) {
        const box = boxOf(area, shape);
        const part = fill(recording, USUAL_CUTS[area.of], box);
        expect(part.w / part.h).toBeCloseTo(box.w / box.h, 6);
        expect(part.x).toBeGreaterThanOrEqual(0);
        expect(part.y).toBeGreaterThanOrEqual(0);
        expect(part.x + part.w).toBeLessThanOrEqual(1920.001);
        expect(part.y + part.h).toBeLessThanOrEqual(1080.001);
      }
    }
  });

  it('takes the middle of what was pointed out, and nothing beside it', () => {
    const cut = { x: 0.1, y: 0.5, w: 0.25, h: 0.25 };
    const part = fill(recording, cut, { w: 300, h: 300 });
    expect(part).toEqual({ x: 297, y: 540, w: 270, h: 270 });
  });

  it('leaves no gap between areas, in whole pixels at every size', () => {
    for (const { shape, areas } of PREMADE) {
      const boxes = areas.map((area) => boxOf(area, shape));
      for (const side of [720, 1080, 1440, 2160]) {
        const { scale } = pixels(shape, side);
        for (const { x, y, w, h } of boxes) {
          for (const n of [x, y, w, h]) {
            const px = n * scale;
            expect(Math.abs(px - Math.round(px))).toBeLessThan(1e-6);
          }
        }
      }
    }
    const [cam, game] = layout('Facecam on top').areas.map((area) => boxOf(area, 'tall'));
    expect(cam!.y + cam!.h).toBe(game!.y);
    expect(game!.y + game!.h).toBe(SIZE.tall.h);
  });
});

describe('drawing a layout', () => {
  const drawn = (project: Doc) => {
    const did: string[] = [];
    const ctx = {
      fillRect: () => undefined,
      save: () => did.push('save'),
      restore: () => did.push('restore'),
      beginPath: () => undefined,
      ellipse: () => did.push('round'),
      clip: () => undefined,
    } as unknown as Ctx;
    drawFrame(ctx, project, 10, () => ({
      ...recording,
      draw: (_, x, y, w, h, part) => did.push(`${x},${y},${w},${h}${part ? ' part' : ''}`),
    }));
    return did;
  };

  it('shows the whole recording until one is chosen, and again after', () => {
    const whole = ['0,656.25,1080,607.5'];
    expect(drawn(doc(clip('one')))).toEqual(whole);
    expect(drawn(setLayout(doc(clip('one')), 'tall', layout('Whole picture')))).toEqual(whole);
  });

  it('draws the areas from the back to the front', () => {
    expect(drawn(setLayout(doc(clip('one')), 'tall', layout('Facecam on top')))).toEqual([
      '0,0,1080,672 part',
      '0,672,1080,1248 part',
    ]);
    expect(drawn(setLayout(doc(clip('one')), 'tall', layout('Round facecam')))).toEqual([
      '0,0,1080,1920 part',
      'save',
      'round',
      '270,156,540,540 part',
      'restore',
    ]);
  });
});

describe('the blurred background', () => {
  const blurred = (project = doc(clip('pieceone'))) =>
    setLayout(project, 'tall', { ...layout('Whole picture'), blur: true });
  const draw = (picture: { width: number; height: number }) => {
    const did: string[] = [];
    const context = (name: string) => ({
      canvas: { width: 1, height: 1 },
      fillRect: () => undefined,
      drawImage: (_: unknown, ...at: number[]) => did.push(`${name} image ${at.join()}`),
    });
    let n = 0;
    vi.stubGlobal(
      'OffscreenCanvas',
      class {
        made = context(`tiny${++n}`);
        getContext = () => this.made;
      },
    );
    const ctx = context('video') as unknown as Ctx;
    drawFrame(ctx, blurred(), 10, () => ({
      ...picture,
      draw: (on, x, y, w, h) => did.push(`${on === ctx ? 'video' : 'tiny'} ${x},${y},${w},${h}`),
    }));
    vi.unstubAllGlobals();
    return did;
  };

  it('is behind the whole recording, and fills everything', () => {
    expect(draw(recording)).toEqual([
      'tiny 0,0,177,282',
      'tiny2 image 0,0',
      'video image 21,21,135,240,0,0,1080,1920',
      'video 0,656.25,1080,607.5',
    ]);
  });
  it('isn’t made when the recording fills the video already', () => {
    expect(draw({ width: 1080, height: 1920 })).toEqual(['video 0,0,1080,1920']);
  });
  it('is saved, and choosing or leaving it is a change', () => {
    const plain = setLayout(doc(clip('pieceone')), 'tall', layout('Whole picture'));
    const project = blurred(plain);
    expect(docSchema.parse(project)).toEqual(project);
    expect(project).not.toBe(plain);
    expect(markOf('a', project)).not.toBe(markOf('a', plain));
    expect(setCut(project, null, 'cam', { x: 0, y: 0, w: 0.2, h: 0.2 }).layouts?.tall?.blur).toBe(
      true,
    );
  });
});

describe('moving things on the preview', () => {
  const { areas } = layout('Facecam on top');
  const [line] = splitsOf(areas);

  it('finds the line between parts that fit together, and no others', () => {
    expect(splitsOf(areas)).toMatchObject([
      { way: 'y', at: 0.35, from: 0, to: 1, low: 0, high: 1, before: [0], after: [1] },
    ]);
    expect(splitsOf(layout('Side by side', 'wide').areas)).toMatchObject([
      { way: 'x', at: 0.68, before: [0], after: [1] },
    ]);
    for (const name of ['Small facecam', 'Round facecam', 'Gameplay only', 'Whole picture']) {
      expect(splitsOf(layout(name).areas)).toEqual([]);
    }
  });
  it('finds a line with two parts on one side', () => {
    const three = [
      { of: 'cam' as const, x: 0, y: 0, w: 0.5, h: 0.4 },
      { of: 'other' as const, x: 0.5, y: 0, w: 0.5, h: 0.4 },
      { of: 'game' as const, x: 0, y: 0.4, w: 1, h: 0.6 },
    ];
    const found = splitsOf(three);
    expect(found.map(({ way, at, before, after }) => [way, at, before, after])).toEqual([
      ['y', 0.4, [0, 1], [2]],
      ['x', 0.5, [0], [1]],
    ]);
    expect(moveSplit(three, found[0]!, 0.5).map(({ y, h }) => [y, h])).toEqual([
      [0, 0.5],
      [0, 0.5],
      [0.5, 0.5],
    ]);
  });
  it('gives one side what the other loses, without a gap at any size', () => {
    for (const to of [0.5, 0.8, 0.37, 0.2]) {
      const moved = moveSplit(areas, line!, to);
      expect(moved.map(({ y, h }) => [y, h])).toEqual([
        [0, to],
        [to, tidy({ x: 0, y: 0, w: 1, h: 1 - to }).h],
      ]);
      const [a, b] = moved.map((area) => boxOf(area, 'tall'));
      expect(a!.y + a!.h).toBe(b!.y);
      expect(b!.y + b!.h).toBe(1920);
      expect(splitsOf(moved)).toHaveLength(1);
      expect(docSchema.safeParse(setAreas(blurless(), null, moved)).success).toBe(true);
    }
  });
  it('leaves something of both', () => {
    expect(moveSplit(areas, line!, 0).map((area) => area.h)).toEqual([0.05, 0.95]);
    expect(moveSplit(areas, line!, 2).map((area) => area.h)).toEqual([0.95, 0.05]);
  });
  it('takes the other one along when a corner at the line is pulled', () => {
    const sized = sizeArea(areas, 0, { x: 0, y: 0, w: 1, h: 0.5 });
    expect(sized.map(({ y, h }) => [y, h])).toEqual([
      [0, 0.5],
      [0.5, 0.5],
    ]);
    // The other side isn't against anything.
    expect(sizeArea(areas, 0, { x: 0, y: 0.1, w: 1, h: 0.25 })[1]).toEqual(areas[1]);
  });
  it('brings what is put over something bigger in front of it', () => {
    const put = putArea(areas, 0, { x: 0.2, y: 0.4, w: 0.4, h: 0.2 });
    expect(put.at).toBe(1);
    expect(put.areas.map((area) => area.of)).toEqual(['game', 'cam']);
    // Not when it is moved where it hides nothing, or lies in front already.
    expect(putArea(areas, 0, { x: 0, y: 0, w: 0.4, h: 0.2 }).at).toBe(0);
    expect(putArea(layout('Small facecam').areas, 0, { x: 0, y: 0, w: 1, h: 1 }).at).toBe(0);
  });
  it('changes all pieces, or the one that is for', () => {
    const project = setLayout(doc(clip('one'), clip('two', 300)), 'tall', layout('Facecam on top'));
    const moved = moveSplit(areas, line!, 0.5);
    const all = setAreas(project, project.clips[1]!, moved);
    expect(all.layouts?.tall?.areas).toEqual(moved);
    expect(all.clips).toBe(project.clips);
    const single = setAreas(project, project.clips[1]!, moved, true);
    expect(single.clips.map((each) => layoutOf(single, each)?.areas)).toEqual([areas, moved]);
    // One of its own stays its own.
    const again = setAreas(single, single.clips[1]!, moveSplit(areas, line!, 0.8));
    expect(again.clips.map((each) => layoutOf(again, each)?.areas[0]!.h)).toEqual([0.35, 0.8]);
    expect(setAreas(project, null, [...areas])).toBe(project);
  });
  const blurless = () => setLayout(blankDoc(), 'tall', layout('Facecam on top'));
});

describe('a see-through background', () => {
  const clear = (id: string | null = null) =>
    setBack(doc(clip('pieceone'), clip('piecetwo', 300)), id ? [id] : null, 'clear', USUAL_CUTS);

  it('is kept with the project, and changes its mark', () => {
    const project = clear();
    expect(isClear(project)).toBe(true);
    expect(docSchema.parse(project)).toEqual(project);
    const black = setBack(project, null, 'black', USUAL_CUTS);
    expect(isClear(black)).toBe(false);
    expect(markOf('a', black)).not.toBe(markOf('a', project));
    expect(setBack(project, null, 'clear', USUAL_CUTS)).toBe(project);
  });
  it('changes nothing else, also in pieces with a layout of their own', () => {
    const own = setLayout(
      setLayout(doc(clip('one'), clip('two', 300)), 'tall', layout('Facecam on top')),
      'tall',
      layout('Small facecam'),
      'two',
    );
    const project = setBack(own, null, 'blur', USUAL_CUTS);
    expect(project.clips.map((each) => layoutOf(project, each))).toEqual(
      own.clips.map((each) => ({ ...layoutOf(own, each), blur: true })),
    );
  });
  it('leaves nothing under the video, and black under the pieces that aren’t', () => {
    const draw = (project: Doc, tick: number) => {
      const did: string[] = [];
      const ctx = {
        clearRect: () => did.push('clear'),
        fillRect: () => did.push('black'),
      } as unknown as Ctx;
      drawFrame(ctx, project, tick, () => ({ ...recording, draw: () => did.push('video') }));
      return did;
    };
    expect(draw(clear(), 10)).toEqual(['clear', 'video']);
    expect(draw(clear('piecetwo'), 310)).toEqual(['clear', 'video']);
    expect(draw(clear('piecetwo'), 10)).toEqual(['clear', 'black', 'video']);
    expect(draw(doc(clip('one')), 10)).toEqual(['black', 'video']);
  });
  it('knows whether a layout leaves room', () => {
    for (const { name, areas } of PREMADE) {
      if (areas.length) expect([name, covers(areas)]).toEqual([name, true]);
    }
    expect(covers([{ of: 'cam', x: 0, y: 0, w: 1, h: 0.4 }])).toBe(false);
    expect(covers([{ of: 'cam', x: 0, y: 0, w: 1, h: 1, round: true }])).toBe(false);
    expect(covers([])).toBe(false);
  });
});

describe('choosing a layout', () => {
  it('works without a video, and the video added later has it', () => {
    const empty = setLayout(blankDoc(), 'tall', layout('Facecam on top'));
    expect(layoutOf({ ...empty, clips: [clip('one')] }, clip('one'))?.areas).toHaveLength(2);
  });

  it('is for all videos, or for one piece that keeps it when it is cut', () => {
    let project = setLayout(doc(clip('one'), clip('two', 300)), 'tall', layout('Facecam on top'));
    project = setLayout(project, 'tall', layout('Facecam only'), 'two');
    const of = (id: string) =>
      layoutOf(
        project,
        project.clips.find((each) => each.id === id)!,
      )?.areas.length;
    expect([of('one'), of('two')]).toEqual([2, 1]);
    project = split(project, 'two', 400, 'three');
    expect(of('three')).toBe(1);
    // For all again: no piece stays behind.
    project = setLayout(project, 'tall', layout('Gameplay only'));
    expect(project.clips.every((each) => each.layouts === undefined)).toBe(true);
  });

  it('keeps one for each shape', () => {
    let project = setLayout(doc(clip('one')), 'tall', layout('Facecam on top'));
    project = setLayout(project, 'wide', layout('Side by side', 'wide'));
    expect(project.shape).toBe('wide');
    expect(layoutOf({ ...project, shape: 'tall' }, null)).toEqual(layout('Facecam on top'));
  });

  it('gives the same project back when nothing changes', () => {
    const project = setLayout(doc(clip('one')), 'tall', layout('Facecam on top'));
    expect(setLayout(project, 'tall', layout('Facecam on top'))).toBe(project);
    expect(setCut(project, null, 'cam', USUAL_CUTS.cam)).toBe(project);
    expect(setCut(doc(clip('one')), null, 'cam', USUAL_CUTS.cam).layouts).toBeUndefined();
  });

  it('can be saved, and a change of it is known as one', () => {
    let project = setLayout(doc(clip('pieceone')), 'tall', layout('Round facecam'));
    expect(docSchema.parse(project)).toEqual(project);
    const mark = markOf('a', project);
    project = setCut(project, null, 'cam', { x: 0.7, y: 0.7, w: 0.2, h: 0.2 });
    expect(docSchema.safeParse(project).success).toBe(true);
    expect(markOf('a', project)).not.toBe(mark);
    // The database hands the keys back in another order.
    const { layouts, ...rest } = project;
    const turned = { layouts, ...rest };
    expect(markOf('a', turned)).toBe(markOf('a', project));
  });

  it('points out the facecam for one piece only when that has a layout of its own', () => {
    let project = setLayout(doc(clip('one'), clip('two', 300)), 'tall', layout('Facecam on top'));
    project = setLayout(project, 'tall', layout('Facecam only'), 'two');
    const there = { x: 0.5, y: 0.5, w: 0.2, h: 0.2 };
    const mine = setCut(project, project.clips[1]!, 'cam', there);
    expect(layoutOf(mine, mine.clips[1]!)?.cuts.cam).toEqual(there);
    expect(layoutOf(mine, mine.clips[0]!)?.cuts.cam).toEqual(USUAL_CUTS.cam);
    const all = setCut(project, project.clips[0]!, 'cam', there);
    expect(layoutOf(all, all.clips[0]!)?.cuts.cam).toEqual(there);
    expect(layoutOf(all, all.clips[1]!)?.cuts.cam).toEqual(USUAL_CUTS.cam);
  });
});

it('has the facecam in the same place in both shapes', () => {
  let project = setLayout(doc(clip('one')), 'wide', layout('Side by side', 'wide'));
  project = setLayout(project, 'tall', layout('Facecam on top'));
  const there = { x: 0.5, y: 0.5, w: 0.2, h: 0.2 };
  project = setCut(project, null, 'cam', there);
  expect(project.layouts?.wide?.cuts.cam).toEqual(there);
});

it('is not misled by a piece that has a layout of its own in the other shape', () => {
  let project = setLayout(
    doc(clip('one'), clip('two', 300)),
    'wide',
    layout('Corner facecam', 'wide'),
    'one',
  );
  project = setLayout(project, 'tall', layout('Facecam on top'));
  const there = { x: 0.5, y: 0.5, w: 0.2, h: 0.2 };
  project = setCut(project, project.clips[1]!, 'cam', there);
  project = setCut(project, project.clips[0]!, 'game', { x: 0.1, y: 0, w: 0.9, h: 1 });
  expect(project.layouts?.tall?.cuts.cam).toEqual(there);
});

it('makes a real circle, in both shapes', () => {
  const tall = circle({ of: 'cam', x: 0.2, y: 0.2, w: 0.5, h: 0.5 }, 'tall');
  expect(tall.w * 1080).toBeCloseTo(tall.h * 1920, 0);
  const wide = circle(tall, 'wide');
  expect(Math.abs(wide.w * 1920 - wide.h * 1080)).toBeLessThan(1);
  expect(wide.round).toBe(true);
});

it('keeps a box on the picture', () => {
  expect(tidy({ x: 0.95, y: -1, w: 0.2, h: 0 })).toEqual({ x: 0.8, y: 0, w: 0.2, h: 0.03 });
  expect(tidy({ x: 0, y: 0, w: 5, h: 5 })).toEqual({ x: 0, y: 0, w: 1, h: 1 });
});

it('asks for no more quality than the recording has once parts of it are bigger', () => {
  const assets = new Map([
    [
      'recording1',
      {
        ...{
          id: 'recording1',
          kind: 'video' as const,
          name: 'a',
          size: 1,
          stored: 'whole' as const,
        },
        ...{ files: [], vod: null, meta: { duration: 9, ...recording, sound: true } },
      },
    ],
  ]);
  const whole = originalOf(doc(clip('one')), assets).enough;
  const close = originalOf(setLayout(doc(clip('one')), 'tall', layout('Gameplay only')), assets);
  expect(whole).toBe(2160);
  expect(close.enough).toBe(720);
});

describe('going back from transparent', () => {
  const clear = (project: Doc) => setBack(project, null, 'clear', USUAL_CUTS);
  const own = (id: string, colour: string) => ({
    ...clip(id),
    layouts: { tall: { areas: [], cuts: USUAL_CUTS, colour } },
  });
  it('gives every piece back what it had, also one that was cut off it', () => {
    const project = setBack(doc(clip('pieceone')), null, 'blur', USUAL_CUTS);
    const through = clear({ ...project, clips: [own('pieceone', '#2e8b57')] });
    const cut = { ...through, clips: [...through.clips, { ...through.clips[0]!, id: 'piecetwo' }] };
    const back = fillBack(cut);
    expect(back.layouts!.tall!.blur).toBe(true);
    expect(back.clips.map((c) => c.layouts!.tall!.colour)).toEqual(['#2e8b57', '#2e8b57']);
  });
  it('is what was there last, and black when that is not known', () => {
    const blur = setBack(doc(clip('pieceone')), null, 'blur', USUAL_CUTS);
    const red = setBack(clear(blur), null, '#ff0000', USUAL_CUTS);
    expect(filledBack(clear(red).layouts!.tall)).toBe('#ff0000');
    const saved = JSON.parse(JSON.stringify(clear(red))) as Doc;
    expect(filledBack(saved.layouts!.tall)).toBe('black');
  });
  it('outlives another layout', () => {
    const now = clear(setBack(doc(clip('pieceone')), null, 'blur', USUAL_CUTS)).layouts!.tall!;
    expect(filledBack(withBack({ areas: [], cuts: USUAL_CUTS }, 'clear', now))).toBe('blur');
  });
});
