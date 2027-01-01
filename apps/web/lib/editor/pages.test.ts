import { describe, expect, it } from 'vitest';
import { setFrame } from './layouts';
import { blankDoc, docSchema, everyClip, markOf, MAX_CLIPS, type Clip, type Doc } from './model';
import { forgetAsset } from './ops';
import { addPage, alone, onPages, openPage, pageOf, pagesOf, removePage } from './pages';

const clip = (id: string, asset = 'asset001'): Clip => ({
  id,
  line: 'element',
  asset,
  start: 0,
  len: 300,
  in: 0,
  volume: 1,
  muted: false,
});
let n = 0;
const newId = () => `made${String((n += 1)).padStart(4, '0')}`;
const first: Doc = { ...blankDoc(), shape: 'wide', clips: [clip('first001')] };
/** What is on every page, in order, and which is open. */
const look = (doc: Doc) => [
  pagesOf(doc).map(({ clips }) => clips.map((c) => c.asset)),
  pageOf(doc),
];

describe('pages', () => {
  it('duplicates all of it, and keeps the two apart', () => {
    const doc = addPage(first, 0, 'copy', newId);
    expect(docSchema.parse(doc)).toEqual(doc);
    expect(look(doc)).toEqual([[['asset001'], ['asset001']], 1]);
    expect(doc.clips[0]!.id).not.toBe('first001');
    const changed = setFrame({ ...doc, clips: [clip('other001', 'asset002')] }, { w: 500, h: 500 });
    expect(docSchema.safeParse(changed).success).toBe(true);
    const back = openPage(changed, 0);
    expect(alone(back)).toEqual(first);
    expect(openPage(back, 1)).toEqual(changed);
  });

  it('adds an empty one on the same canvas', () => {
    const small = setFrame(first, { w: 300, h: 200 });
    const doc = addPage(small, 0, 'empty', newId);
    expect([doc.shape, doc.size, doc.clips, doc.layouts]).toEqual([
      'picture',
      { w: 300, h: 200 },
      [],
      small.layouts,
    ]);
  });

  it('keeps their order, whatever is opened, added or removed', () => {
    const put = (doc: Doc, asset: string): Doc => ({ ...doc, clips: [clip(newId(), asset)] });
    let doc = put(first, 'a1');
    for (const asset of ['a2', 'a3']) doc = put(addPage(doc, pageOf(doc), 'empty', newId), asset);
    const order = [['a1'], ['a2'], ['a3']];
    for (const i of [0, 2, 1, 0]) expect(look((doc = openPage(doc, i)))).toEqual([order, i]);
    expect(openPage(doc, 0)).toBe(doc);
    expect(openPage(doc, 7)).toBe(doc);
    const copied = addPage(doc, 1, 'copy', newId);
    expect(look(copied)).toEqual([[['a1'], ['a2'], ['a2'], ['a3']], 2]);
    expect(look(removePage(copied, 0))).toEqual([[['a2'], ['a2'], ['a3']], 1]);
    expect(look(removePage(copied, 3))).toEqual([[['a1'], ['a2'], ['a2']], 2]);
    expect(look(removePage(copied, 2))).toEqual([order, 2]);
    const one = removePage(removePage(doc, 2), 1);
    expect([look(one), 'pages' in one, 'page' in one]).toEqual([[[['a1']], 0], false, false]);
    expect(removePage(one, 0)).toBe(one);
  });

  it('counts everything that is on any of them', () => {
    const doc = addPage(first, 0, 'copy', newId);
    expect(everyClip(doc)).toHaveLength(2);
    const gone = onPages(doc, (page) => forgetAsset(page, 'asset001'));
    expect([everyClip(gone), pageOf(gone), pagesOf(gone).length]).toEqual([[], 1, 2]);
    const many = Array.from({ length: MAX_CLIPS }, (_, i) => clip(`many${i + 1000}`));
    expect(docSchema.safeParse({ ...first, clips: many }).success).toBe(true);
    expect(docSchema.safeParse({ ...doc, clips: many }).success).toBe(false);
  });

  it('is noticed when any page changes, or another is opened', () => {
    const doc = addPage(first, 0, 'copy', newId);
    const other = { ...doc, pages: [{ ...doc.pages![0]!, clips: [] }] };
    const marks = [first, doc, other, openPage(doc, 0)].map((each) => markOf('name', each));
    expect(new Set(marks).size).toBe(4);
  });
});
