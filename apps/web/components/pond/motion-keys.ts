import type { Scene } from './motion';

/**
 * Keyboard and screen readers, for every page the motion layer is on. No
 * component has to ask for these: dialogs take and give back the focus, tabs
 * move with the arrow keys, toasts are read out, and focus is never lost when
 * a button is replaced.
 */

const FOCUS =
  'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
const DIALOG = '[role="dialog"]';
const TOAST = '.n-toast,.d-toast';
const SAFE = /^(keep|cancel|no\b|not now|never mind|back|leave it|undo)/i;

const words = (e: HTMLElement) => e.innerText.trim();
const reach = (box: Element) =>
  [...box.querySelectorAll<HTMLElement>(FOCUS)].filter(
    (e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden',
  );
/** Where focus lands in a dialog: what it asks for, else the answer that changes nothing. */
const safest = (list: HTMLElement[]) =>
  list.find((e) => e.dataset.first !== undefined) ??
  list.find((e) => SAFE.test(words(e))) ??
  list.find((e) => e.matches('.n-btn-ghost')) ??
  list[0];

const known = new WeakSet<Element>();

/** A dialog takes the keyboard: the page behind goes quiet, Escape closes it, and focus goes back to what opened it. */
function dialog(box: HTMLElement, opener: HTMLElement | null): () => void {
  const before = box.previousElementSibling;
  const veil = before?.matches('.veil') ? before : null;
  const quiet: HTMLElement[] = [];
  if (box.getAttribute('aria-modal') === 'true' || veil) {
    for (let e: Element | null = box; e && e !== document.body; e = e.parentElement) {
      for (const n of e.parentElement?.children ?? []) {
        if (n === e || n === veil || !(n instanceof HTMLElement) || n.inert) continue;
        // A native dialog ("Leave without saving?") may open on top of this one.
        if (n.matches(`.pond-fx,.pond-live,dialog,${TOAST},script,style`)) continue;
        n.inert = true;
        quiet.push(n);
      }
    }
  }
  // A component that moves focus itself is left to do so.
  requestAnimationFrame(() => {
    if (box.isConnected && !box.contains(document.activeElement))
      safest(reach(box))?.focus({ preventScroll: true });
  });
  box.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    setTimeout(() => {
      if (!box.isConnected) return;
      const all = reach(box);
      const close =
        box.querySelector<HTMLElement>('[data-close],[aria-label^="Close"]') ??
        all.find((b) => SAFE.test(words(b))) ??
        all.find((b) => b.matches('.n-btn-ghost'));
      close?.click();
    });
  });
  return () => {
    quiet.forEach((n) => (n.inert = false));
    const lost = !document.activeElement || document.activeElement === document.body;
    if (lost && opener?.isConnected) opener.focus({ preventScroll: true });
  };
}

/** Tabs move with the arrow keys, and only the open one is a stop on the way through the page. */
export function tabs(list: HTMLElement, s: Scene): void {
  const all = () => [...list.querySelectorAll<HTMLElement>('[role="tab"]')];
  const rove = () => {
    const t = all();
    const on = t.find((x) => x.getAttribute('aria-selected') === 'true') ?? t[0];
    t.forEach((x) => (x.tabIndex = x === on ? 0 : -1));
  };
  rove();
  const mo = new MutationObserver(rove);
  mo.observe(list, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['aria-selected'],
  });
  s.off(() => mo.disconnect());
  s.on<KeyboardEvent>(list, 'keydown', (e) => {
    const t = all();
    const i = t.indexOf(document.activeElement as HTMLElement);
    const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: t.length - 1 }[e.key];
    if (i < 0 || to === undefined || e.defaultPrevented) return;
    e.preventDefault();
    const next = t[(to + t.length) % t.length];
    next?.focus();
    if (next?.tagName === 'BUTTON') next.click(); // a tab that is a link waits for Enter
  });
}

export function keyboard(root: HTMLElement, s: Scene): void {
  let last: HTMLElement | null = null;
  let above: HTMLElement[] = [];
  let byKey = false;
  let was = '';
  const open = new Map<HTMLElement, () => void>();
  const live = document.createElement('div');
  live.className = 'sr pond-live';
  live.setAttribute('role', 'status');
  root.append(live);
  s.off(() => live.remove());
  s.on(root, 'focusin', (e) => {
    last = e.target as HTMLElement;
    byKey = last.matches(':focus-visible');
    above = [];
    for (let p = last.parentElement; p; p = p.parentElement) {
      above.push(p);
      if (p === root) break;
    }
  });
  /** A toast is born already filled in, which screen readers skip; saying it in a box that was there all along works. */
  const speak = (t: HTMLElement) => {
    t.removeAttribute('role');
    const say = () => {
      live.textContent = '';
      setTimeout(() => (live.textContent = t.innerText.trim()), 60);
    };
    say();
    const mo = new MutationObserver(say);
    mo.observe(t, { childList: true, subtree: true, characterData: true });
    s.off(() => mo.disconnect());
  };
  const take = (d: HTMLElement) => {
    if (known.has(d)) return;
    known.add(d);
    open.set(d, dialog(d, last));
  };
  const give = (d: HTMLElement) => {
    open.get(d)?.();
    open.delete(d);
    known.delete(d);
  };
  const within = (nodes: HTMLElement[], selector: string) =>
    nodes.flatMap((n) => [
      ...(n.matches(selector) ? [n] : []),
      ...n.querySelectorAll<HTMLElement>(selector),
    ]);

  const mo = new MutationObserver((list) => {
    const added: HTMLElement[] = [];
    const gone: HTMLElement[] = [];
    for (const r of list) {
      r.addedNodes.forEach((n) => n instanceof HTMLElement && added.push(n));
      r.removedNodes.forEach((n) => n instanceof HTMLElement && gone.push(n));
    }
    for (const d of [...open.keys()]) if (!d.isConnected) give(d);
    for (const d of within(added, DIALOG)) if (d.isConnected) take(d);
    for (const t of within(added, TOAST))
      if (t.isConnected && !t.classList.contains('pond-ghost')) speak(t);
    // A button that turned into a question ("Give it back" / "Keep"), or a row that was dealt with:
    // focus moves on instead of getting lost.
    const from = last;
    if (
      from &&
      byKey &&
      !from.isConnected &&
      document.activeElement === document.body &&
      gone.some((n) => n.contains(from))
    ) {
      const home = above.find((p) => p.isConnected);
      const news = home
        ? added
            .filter((n) => home.contains(n))
            .flatMap((n) => [n, ...reach(n)])
            .filter((e) => e.matches('button,a[href]'))
        : [];
      // "Keep" puts you back on the button you came from.
      const next =
        news.find((e) => was && words(e) === was) ??
        safest(news) ??
        (home && reach(home).find((e) => e.matches('button,a[href]')));
      was = from.textContent?.trim() ?? '';
      next?.focus({ preventScroll: true });
    }
  });
  mo.observe(root, { childList: true, subtree: true });
  root.querySelectorAll<HTMLElement>(DIALOG).forEach(take);
  s.off(() => {
    mo.disconnect();
    [...open.keys()].forEach(give);
  });
}
