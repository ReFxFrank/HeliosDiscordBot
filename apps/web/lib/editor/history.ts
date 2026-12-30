import { sameDoc, type Doc } from './model';

/** Undo and redo: the projects before and after this one. They share what didn't change. */
export interface History {
  past: readonly Doc[];
  now: Doc;
  next: readonly Doc[];
  /** What the last change was; the same one again (a slider being dragged) is one step. */
  key: string | null;
}

const KEEP = 200;

export const startHistory = (now: Doc): History => ({ past: [], now, next: [], key: null });

export function change(history: History, doc: Doc, key: string | null = null): History {
  if (doc === history.now) return history;
  if (key !== null && key === history.key) {
    // Dragged back to where it was: as if nothing happened.
    if (doc === history.past.at(-1)) {
      return { past: history.past.slice(0, -1), now: doc, next: [], key: null };
    }
    return { ...history, now: doc, next: [] };
  }
  return { past: [...history.past, history.now].slice(-KEEP), now: doc, next: [], key };
}

/** The next change is a step of its own, even if it is the same slider. */
export const settle = (history: History): History =>
  history.key === null ? history : { ...history, key: null };

/** Changes every step there is, as if it had always been so: for what can't come back. */
export function rewrite(history: History, edit: (doc: Doc) => Doc): History {
  const steps: Doc[] = [];
  let at = 0;
  [...history.past, history.now, ...history.next].forEach((doc, i) => {
    const step = edit(doc);
    const last = steps.at(-1);
    // Steps that only differed in what is gone now are one.
    if (!last || !sameDoc(last, step)) steps.push(step);
    if (i === history.past.length) at = steps.length - 1;
  });
  return { past: steps.slice(0, at), now: steps[at]!, next: steps.slice(at + 1), key: null };
}

export function undo(history: History): History {
  const doc = history.past.at(-1);
  if (!doc) return history;
  return {
    past: history.past.slice(0, -1),
    now: doc,
    next: [history.now, ...history.next],
    key: null,
  };
}

export function redo(history: History): History {
  const [doc, ...next] = history.next;
  if (!doc) return history;
  return { past: [...history.past, history.now], now: doc, next, key: null };
}
