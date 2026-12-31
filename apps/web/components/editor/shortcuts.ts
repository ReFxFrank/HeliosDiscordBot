import { useEffect } from 'react';
import { docEnd } from '../../lib/editor/model';
import type { Session } from '../../lib/editor/session';

/** Typing, or a control that needs the key itself. */
const typing = (el: Element | null) =>
  el?.matches('input:not([type="range"]), textarea, select, [contenteditable="true"]') ?? false;

/** The usual keys, anywhere in the editor except while typing or in a question. */
export function useShortcuts(session: Session | null): void {
  useEffect(() => {
    if (!session) return;
    // A button reached with Tab keeps its own space bar. One that was clicked
    // doesn't: there it plays, as everywhere.
    let tabbed = false;
    const point = () => (tabbed = false);
    const press = (event: KeyboardEvent) => {
      if (event.key === 'Tab') tabbed = true;
      const el = event.target instanceof Element ? event.target : null;
      if (event.defaultPrevented || event.altKey || typing(el)) return;
      if (document.querySelector('dialog[open]')) return;
      const slider = el?.matches('input[type="range"]') ?? false;
      const key = event.key.toLowerCase();
      let act: (() => void) | null = null;

      if (event.ctrlKey || event.metaKey) {
        if (key === 'z') act = () => (event.shiftKey ? session.redo() : session.undo());
        else if (key === 'y') act = () => session.redo();
        // Selected text on the page is copied as always.
        else if (key === 'c' && session.selected && !String(getSelection())) {
          act = () => session.copy();
        } else if (key === 'v') act = () => session.paste();
        // Not the browser's bookmark, which nobody means in here.
        else if (key === 'd') act = () => session.again();
      } else if (key === ' ') {
        if (!tabbed || !el?.matches('button, a')) act = () => session.toggle();
      } else if (key === 'delete' || key === 'backspace') act = () => session.remove();
      else if (!slider) {
        if (key === 'arrowleft') act = () => session.seek(session.tick - (event.shiftKey ? 60 : 1));
        else if (key === 'arrowright') {
          act = () => session.seek(session.tick + (event.shiftKey ? 60 : 1));
        } else if (key === 'home') act = () => session.seek(0);
        else if (key === 'end') act = () => session.seek(docEnd(session.doc));
      }
      if (!act) return;
      event.preventDefault();
      if (event.repeat && !key.startsWith('arrow') && key !== 'z' && key !== 'y') return;
      act();
    };
    document.addEventListener('pointerdown', point, true);
    document.addEventListener('keydown', press);
    return () => {
      document.removeEventListener('pointerdown', point, true);
      document.removeEventListener('keydown', press);
    };
  }, [session]);
}
