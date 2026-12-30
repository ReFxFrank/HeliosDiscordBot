'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { Art } from '../pond/art';

/**
 * Asks before unsaved changes are lost. Editors say they have some with
 * useUnsaved (or useUnsavedGuard, when they compare by themselves), and the
 * dashboard's one <LeaveGuard> catches the ways off a page: links, the page
 * search, signing out, and the back and forward buttons. Closing the tab,
 * reloading and typing an address only ever get the browser's own question.
 */

/** What the question says when it isn't about unsaved changes. */
export interface LeaveWords {
  title: string;
  text: string;
  stay: string;
  leave: string;
}
const UNSAVED: LeaveWords = {
  title: 'Leave without saving?',
  text: 'You changed something on this page and haven’t saved it yet.',
  stay: 'Keep editing',
  leave: 'Leave without saving',
};

/** One entry for every editor on the page with something unsaved. */
const unsavedEditors = new Map<symbol, LeaveWords>();
/** They said leave: let what they pressed through, and don't ask twice. */
let leaving = false;

function askBrowser(event: BeforeUnloadEvent) {
  if (leaving) return;
  event.preventDefault();
  // Chrome before 119 only asks with this.
  event.returnValue = true;
}

/** While `unsaved` is true, leaving the page asks first. `words` must stay the same object. */
export function useUnsavedGuard(unsaved: boolean, words: LeaveWords = UNSAVED): void {
  useEffect(() => {
    if (!unsaved) return;
    const editor = Symbol('unsaved');
    unsavedEditors.set(editor, words);
    // Only while it is needed: the listener keeps pages out of the back/forward cache.
    if (unsavedEditors.size === 1) window.addEventListener('beforeunload', askBrowser);
    return () => {
      unsavedEditors.delete(editor);
      if (unsavedEditors.size === 0) window.removeEventListener('beforeunload', askBrowser);
    };
  }, [unsaved, words]);
}

/**
 * Compares a form's value with what was last saved, and asks before leaving
 * while they differ. Call `markSaved` with the value the server took: not the
 * one on the page, which may have changed since.
 */
export function useUnsaved<T>(value: T): [unsaved: boolean, markSaved: (saved: T) => void] {
  const [saved, setSaved] = useState<T>(() => value);
  const unsaved = value !== saved && JSON.stringify(value) !== JSON.stringify(saved);
  useUnsavedGuard(unsaved);
  return [unsaved, (next) => setSaved(() => next)];
}

/** The address a press on this link leaves for in this tab, or null when it doesn't leave. */
export function leavesFor(
  link: Pick<HTMLAnchorElement, 'href' | 'target' | 'protocol' | 'origin' | 'pathname'> & {
    hasAttribute(name: string): boolean;
  },
  here: Pick<Location, 'origin' | 'pathname'>,
): string | null {
  if (link.target && link.target !== '_self') return null;
  if (link.hasAttribute('download') || !/^https?:$/.test(link.protocol)) return null;
  // The same page with another ?range= or #part keeps what was typed.
  if (link.origin === here.origin && link.pathname === here.pathname) return null;
  return link.href;
}

/** The parts of the Navigation API used here (not in TypeScript's DOM types yet). */
interface TraverseEvent extends Event {
  navigationType: string;
  destination: { url: string; key: string };
}
type Navigation = EventTarget & { traverseTo(key: string): { finished: Promise<unknown> } };

export function LeaveGuard() {
  const dialog = useRef<HTMLDialogElement>(null);
  /** Does what they pressed, once they say leave. */
  const go = useRef<(() => void) | null>(null);
  const pathname = usePathname();
  const [words, setWords] = useState(UNSAVED);

  // Arrived somewhere else (Back pressed twice gets past the question): start over.
  useEffect(() => {
    leaving = false;
    go.current = null;
    dialog.current?.close();
  }, [pathname]);

  useEffect(() => {
    const ask = (then: () => void) => {
      go.current = then;
      const reasons = [...unsavedEditors.values()];
      setWords(reasons.includes(UNSAVED) ? UNSAVED : (reasons[0] ?? UNSAVED));
      if (dialog.current && !dialog.current.open) dialog.current.showModal();
    };
    const holding = () => unsavedEditors.size > 0 && !leaving;

    // On the window and before anything else, so the link never hears the press.
    const onClick = (event: MouseEvent) => {
      if (!holding() || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest('a') : null;
      if (!link?.href) return;
      const href = leavesFor(link, window.location);
      if (!href) return;
      event.preventDefault();
      event.stopPropagation();
      // Press it again, so a menu closes and Next opens the page as it always does.
      ask(() => (link.isConnected ? link.click() : window.location.assign(href)));
    };
    const onSubmit = (event: SubmitEvent) => {
      const form = event.target;
      if (!holding() || !(form instanceof HTMLFormElement) || !('leaves' in form.dataset)) return;
      event.preventDefault();
      event.stopPropagation();
      ask(() => form.requestSubmit());
    };
    // Back and forward. A browser without the Navigation API goes without asking.
    const navigation = (window as { navigation?: Navigation }).navigation;
    const onNavigate = (raw: Event) => {
      const event = raw as TraverseEvent;
      if (!holding() || event.navigationType !== 'traverse' || !event.cancelable) return;
      if (new URL(event.destination.url).pathname === window.location.pathname) return;
      const { key } = event.destination;
      event.preventDefault();
      ask(() => void navigation?.traverseTo(key).finished.catch(() => undefined));
    };

    window.addEventListener('click', onClick, true);
    window.addEventListener('submit', onSubmit, true);
    navigation?.addEventListener('navigate', onNavigate);
    return () => {
      window.removeEventListener('click', onClick, true);
      window.removeEventListener('submit', onSubmit, true);
      navigation?.removeEventListener('navigate', onNavigate);
    };
  }, []);

  const stay = () => {
    go.current = null;
    dialog.current?.close();
  };
  const leave = () => {
    const then = go.current;
    stay();
    leaving = true;
    // If the page never opens (no connection), start asking again.
    window.setTimeout(() => (leaving = false), 10_000);
    then?.();
  };

  return (
    <dialog
      ref={dialog}
      className="n-leave"
      aria-labelledby="leave-title"
      aria-describedby="leave-text"
      onCancel={() => (go.current = null)}
      onClick={(event) => event.target === event.currentTarget && stay()}
    >
      <div data-in="sheet">
        <Art n="peek" wear="glasses" w={92} />
        <h2 id="leave-title" className="n-h2">
          {words.title}
        </h2>
        <p id="leave-text">{words.text}</p>
        <div>
          <button type="button" className="n-btn n-btn-go" onClick={stay}>
            {words.stay}
          </button>
          <button type="button" className="n-btn n-btn-bad" onClick={leave}>
            {words.leave}
          </button>
        </div>
      </div>
    </dialog>
  );
}
