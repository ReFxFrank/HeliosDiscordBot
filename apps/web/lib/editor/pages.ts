import type { Doc, Page } from './model';

/**
 * Pages: a project can have more canvases, each with its own timeline. The one
 * that is open is the project itself, so nothing else has to know about the
 * others: those wait in `pages` until they are opened.
 */

const ownOf = ({ v: _, pages: __, page: ___, ...own }: Doc): Page => own;
/** The open page as a project of its own. */
export const alone = (doc: Doc): Doc => (doc.pages ? { v: 1, ...ownOf(doc) } : doc);

/** Which one is open. */
export const pageOf = (doc: Doc): number => Math.min(doc.page ?? 0, doc.pages?.length ?? 0);
export function pagesOf(doc: Doc): Page[] {
  const at = pageOf(doc);
  const others = doc.pages ?? [];
  return [...others.slice(0, at), ownOf(doc), ...others.slice(at)];
}
const made = (all: readonly Page[], open: number): Doc => ({
  v: 1,
  ...all[open]!,
  ...(all.length > 1 && { pages: all.filter((_, i) => i !== open), page: open }),
});

export const openPage = (doc: Doc, index: number): Doc =>
  index === pageOf(doc) || !pagesOf(doc)[index] ? doc : made(pagesOf(doc), index);

/** Puts a page after this one and opens it: the same again, or an empty one on the same canvas. */
export function addPage(doc: Doc, after: number, how: 'copy' | 'empty', newId: () => string): Doc {
  const all = pagesOf(doc);
  const from = all[after];
  if (!from) return doc;
  const { keys: _, ...rest } = from;
  const page: Page =
    how === 'copy'
      ? { ...from, clips: from.clips.map((clip) => ({ ...clip, id: newId() })) }
      : { ...rest, clips: [] };
  return made([...all.slice(0, after + 1), page, ...all.slice(after + 1)], after + 1);
}

/** The last one can't go. */
export function removePage(doc: Doc, index: number): Doc {
  const all = pagesOf(doc);
  if (all.length < 2 || !all[index]) return doc;
  const open = pageOf(doc);
  const left = all.filter((_, i) => i !== index);
  return made(left, Math.min(index < open ? open - 1 : open, left.length - 1));
}

/** Does something with every page. */
export function onPages(doc: Doc, edit: (page: Doc) => Doc): Doc {
  if (!doc.pages) return edit(doc);
  const all = pagesOf(doc).map((page) => ownOf(edit({ v: 1, ...page })));
  return made(all, pageOf(doc));
}
