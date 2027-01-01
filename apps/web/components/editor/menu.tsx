'use client';

import { useEffect, useRef, useState, type KeyboardEvent as KeyDown, type MouseEvent } from 'react';
import {
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  ArrowUpToLine,
  CopyPlus,
  Eraser,
  Lock,
  LockOpen,
  Move,
  Palette,
  SlidersHorizontal,
  Trash2,
  WandSparkles,
  type LucideIcon,
} from 'lucide-react';
import { canPlace, sizeOf } from '../../lib/editor/draw';
import type { Clip } from '../../lib/editor/model';
import type { Way } from '../../lib/editor/ops';
import { useTools } from './tools';
import { useEditor } from './use-editor';

/** What a right-click on something offers, on the preview and on the timeline. */

const WAYS: readonly { way: Way; label: string; icon: LucideIcon }[] = [
  { way: 'front', label: 'Bring to front', icon: ArrowUpToLine },
  { way: 'forward', label: 'Bring forward', icon: ArrowUp },
  { way: 'back', label: 'Push back', icon: ArrowDown },
  { way: 'behind', label: 'Push to back', icon: ArrowDownToLine },
];

export interface MenuAt {
  x: number;
  y: number;
  id: string;
  /** On the preview a copy lies beside it; on the timeline it comes after it. */
  from: 'picture' | 'timeline';
}

/** Whether it has a background of its own that can be taken away. */
export const canCutOut = (clip: Clip, width: number | undefined): boolean =>
  (canPlace(clip) || clip.line === 'video') && !clip.figure && (width ?? 0) > 0;

/** The menu, and what opens it. */
export function useClipMenu(onElement: () => void, onAnimate: () => void) {
  const { session } = useEditor();
  const [at, setAt] = useState<MenuAt | null>(null);
  const open = (event: MouseEvent, clip: Clip, from: MenuAt['from']) => {
    event.preventDefault();
    event.stopPropagation();
    // One of several: it is for all of them.
    session.lead(clip.id);
    // From the keyboard there is no mouse to be beside.
    const box = event.currentTarget.getBoundingClientRect();
    const keyed = event.clientX === 0 && event.clientY === 0;
    setAt({
      x: keyed ? box.left + 12 : event.clientX,
      y: keyed ? box.top + 12 : event.clientY,
      id: clip.id,
      from,
    });
  };
  const menu = at && (
    <ClipMenu
      key={`${at.x} ${at.y} ${at.id}`}
      at={at}
      onElement={onElement}
      onAnimate={onAnimate}
      onClose={() => setAt(null)}
    />
  );
  return { open, menu };
}

function ClipMenu({
  at,
  onElement,
  onAnimate,
  onClose,
}: {
  at: MenuAt;
  onElement: () => void;
  onAnimate: () => void;
  onClose: () => void;
}) {
  const { session, state } = useEditor();
  const openTool = useTools();
  const box = useRef<HTMLDivElement>(null);
  const back = useRef<Element | null>(null);
  const closed = useRef(onClose);
  closed.current = onClose;
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    back.current = document.activeElement;
    el.showPopover();
    const { width, height } = el.getBoundingClientRect();
    el.style.left = `${Math.max(8, Math.min(at.x, window.innerWidth - width - 8))}px`;
    el.style.top = `${Math.max(8, Math.min(at.y, window.innerHeight - height - 8))}px`;
    el.querySelector<HTMLElement>('button:enabled')?.focus({ preventScroll: true });
  }, [at]);

  const doc = state.history.now;
  const clip = doc.clips.find((each) => each.id === at.id);
  const gone = !clip;
  useEffect(() => {
    if (gone) closed.current();
  }, [gone]);
  if (!clip) return null;
  const clips = doc.clips.filter((each) => state.picked.includes(each.id));
  const placed = clips.filter(
    (each) => canPlace(each) && sizeOf(each, state.assets.get(each.asset)?.meta),
  );
  const ids = placed.map((each) => each.id);
  const locked = placed.length > 0 && placed.every((each) => each.locked);
  const cuts = canCutOut(clip, state.assets.get(clip.asset)?.meta.width);
  const isCut = Boolean(doc.keys?.[clip.asset]);

  const then = (act: () => void) => () => {
    box.current?.hidePopover();
    act();
  };
  const copy = () => (at.from === 'picture' && ids.length ? session.twin(ids) : session.again());
  const keys = (event: KeyDown) => {
    const isDelete = event.key === 'Delete' || event.key === 'Backspace';
    const isCopy = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'd';
    if (isDelete || isCopy) {
      event.preventDefault();
      event.nativeEvent.stopImmediatePropagation();
      if (!event.repeat) then(isDelete ? () => session.remove() : copy)();
      return;
    }
    const items = [...(box.current?.querySelectorAll<HTMLElement>('button:enabled') ?? [])];
    const now = items.indexOf(document.activeElement as HTMLElement);
    const to = {
      ArrowDown: (now + 1) % items.length,
      ArrowUp: (now - 1 + items.length) % items.length,
      Home: 0,
      End: items.length - 1,
    }[event.key];
    // None of the editor's own keys while it is open, such as Delete.
    if (event.key !== 'Escape' && event.key !== 'Enter' && event.key !== 'Tab') {
      // They listen on the document, where React does too.
      event.nativeEvent.stopImmediatePropagation();
    }
    if (to === undefined) return;
    event.preventDefault();
    items[to]?.focus();
  };
  const item = (
    label: string,
    Icon: LucideIcon,
    act: () => void,
    more: { disabled?: boolean; keys?: string } = {},
  ) => (
    <button key={label} type="button" role="menuitem" disabled={more.disabled} onClick={then(act)}>
      <Icon aria-hidden className="i" size={16} />
      {label}
      {more.keys && <kbd>{more.keys}</kbd>}
    </button>
  );
  return (
    <div
      ref={box}
      popover="auto"
      role="menu"
      aria-label={clips.length > 1 ? `For these ${clips.length}` : 'For this one'}
      className="ed-pop ed-menu ed-right"
      onKeyDown={keys}
      onContextMenu={(event) => event.preventDefault()}
      onToggle={(event) => {
        if (event.newState !== 'closed') return;
        if (back.current instanceof HTMLElement) back.current.focus({ preventScroll: true });
        onClose();
      }}
    >
      {placed.length > 0 && (
        <>
          {WAYS.map(({ way, label, icon }) =>
            item(label, icon, () => session.arrange(ids, way), {
              disabled: session.arranged(ids, way) === doc,
            }),
          )}
          <hr />
        </>
      )}
      {item('Duplicate', CopyPlus, copy, { keys: 'Ctrl+D' })}
      {placed.length > 0 &&
        item(locked ? 'Unlock' : 'Lock position', locked ? LockOpen : Lock, () =>
          session.lock(ids, !locked),
        )}
      {placed.length > 0 && item('Animate', WandSparkles, onAnimate)}
      {(placed.length > 0 || clip.line === 'video') &&
        item('Edit its look', SlidersHorizontal, () => openTool('edit'))}
      {placed.length > 0 && item('Position', Move, () => openTool('position'))}
      {clip.figure && item('Change its colour', Palette, onElement)}
      {cuts &&
        item(isCut ? 'Put its background back' : 'Remove background', Eraser, () => {
          if (!isCut) openTool('back');
          void session.removeBack(clip, !isCut);
        })}
      <hr />
      {item('Delete', Trash2, () => session.remove(), { keys: 'Del' })}
    </div>
  );
}
