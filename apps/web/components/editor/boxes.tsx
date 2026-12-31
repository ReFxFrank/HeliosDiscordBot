'use client';

import { useRef, useState, type KeyboardEvent, type PointerEvent as PointerDown } from 'react';
import { newId, type Part, type Rect } from '../../lib/editor/model';
import { tidy, type Split } from '../../lib/editor/layouts';
import { follow } from './drag';

/** Within this many pixels of the screen, an edge lines up with another. */
const PULL = 7;
const CORNERS = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
] as const;
const CURSORS = ['nwse-resize', 'nesw-resize'] as const;

export interface Box {
  id: string;
  of: Part;
  name: string;
  rect: Rect;
  /** Stays as wide as it is high, on the screen. */
  round?: boolean;
}

/**
 * Boxes over a picture that can be moved and resized: where things go in a
 * layout, and where they are in a recording. All in shares of the picture.
 */
export function Boxes({
  boxes,
  /** Width by height of the picture. */
  ratio,
  selected,
  onSelect,
  onChange,
  onDone,
  onRemove,
  splits = [],
  onSplit,
  filled,
  lines = false,
}: {
  boxes: readonly Box[];
  ratio: number;
  selected: string | null;
  onSelect: (id: string) => void;
  /** The same `key` is the same drag. */
  onChange: (id: string, rect: Rect, key: string, how: 'move' | 'size') => void;
  onDone?: () => void;
  onRemove?: (id: string) => void;
  /** Lines between boxes that can be moved, and where one goes. */
  splits?: readonly Split[];
  onSplit?: (split: Split, to: number, key: string) => void;
  /** Coloured in, for when there is no picture under them. */
  filled?: boolean;
  /** Whether edges line up with the middle and with each other. */
  lines?: boolean;
}) {
  const layer = useRef<HTMLDivElement>(null);
  const [guides, setGuides] = useState<{ x: number | null; y: number | null }>({
    x: null,
    y: null,
  });

  const point = (event: { clientX: number; clientY: number }) => {
    const at = layer.current!.getBoundingClientRect();
    return {
      x: (event.clientX - at.left) / at.width,
      y: (event.clientY - at.top) / at.height,
      /** How far things pull, in shares. */
      px: PULL / at.width,
      py: PULL / at.height,
    };
  };
  type Point = ReturnType<typeof point>;

  /** The nearest line to any of these edges, and how far that is. */
  const pull = (id: string, edges: readonly number[], way: 'x' | 'y', far: number) => {
    const size = way === 'x' ? 'w' : 'h';
    const to = lines
      ? [
          ...[0, 0.5, 1],
          ...boxes
            .filter((box) => box.id !== id)
            .flatMap(({ rect }) => [rect[way], rect[way] + rect[size]]),
        ]
      : [0, 1];
    let best: { by: number; line: number } | null = null;
    for (const edge of edges) {
      for (const line of to) {
        const by = line - edge;
        if (Math.abs(by) <= far && Math.abs(by) < Math.abs(best?.by ?? Infinity)) {
          best = { by, line };
        }
      }
    }
    return best;
  };
  const drag = (
    event: PointerDown,
    /** Null puts everything back. */
    change: (at: Point | null, key: string) => void,
  ) => {
    event.preventDefault();
    event.stopPropagation();
    const grip = event.currentTarget as HTMLElement;
    grip.focus({ preventScroll: true });
    const key = newId();
    const from = { x: event.clientX, y: event.clientY };
    let moving = false;
    follow(
      (at) => {
        moving ||= Math.hypot(at.clientX - from.x, at.clientY - from.y) >= 3;
        if (moving) change(point(at), key);
      },
      (cancelled) => {
        if (cancelled && moving) change(null, key);
        setGuides({ x: null, y: null });
        onDone?.();
      },
    );
  };

  const dragBox = (
    box: Box,
    how: 'move' | 'size',
    event: PointerDown,
    change: (at: Point) => Rect,
  ) => {
    onSelect(box.id);
    drag(event, (at, key) => onChange(box.id, at ? tidy(change(at)) : box.rect, key, how));
  };

  const move = (box: Box) => (event: PointerDown) => {
    if (event.button !== 0) return;
    const start = point(event);
    const { rect } = box;
    dragBox(box, 'move', event, (at) => {
      let x = rect.x + at.x - start.x;
      let y = rect.y + at.y - start.y;
      const px = pull(box.id, [x, x + rect.w / 2, x + rect.w], 'x', at.px);
      const py = pull(box.id, [y, y + rect.h / 2, y + rect.h], 'y', at.py);
      x += px?.by ?? 0;
      y += py?.by ?? 0;
      if (lines) setGuides({ x: px?.line ?? null, y: py?.line ?? null });
      return { ...rect, x, y };
    });
  };

  /** Drags a corner; the one across from it stays where it is. */
  const resized = (box: Box, [cx, cy]: readonly [number, number], x: number, y: number): Rect => {
    const { rect } = box;
    const still = { x: rect.x + rect.w * (1 - cx), y: rect.y + rect.h * (1 - cy) };
    const least = 0.03;
    let w = Math.max(least, cx ? x - still.x : still.x - x);
    let h = Math.max(least, cy ? y - still.y : still.y - y);
    // Not past the edge of the picture.
    w = Math.min(w, cx ? 1 - still.x : still.x);
    h = Math.min(h, cy ? 1 - still.y : still.y);
    if (box.round) {
      w = Math.min(w, h / ratio);
      h = w * ratio;
    }
    return { x: cx ? still.x : still.x - w, y: cy ? still.y : still.y - h, w, h };
  };
  const resize = (box: Box, corner: readonly [number, number]) => (event: PointerDown) => {
    if (event.button !== 0) return;
    const start = point(event);
    const { rect } = box;
    const at0 = { x: rect.x + rect.w * corner[0], y: rect.y + rect.h * corner[1] };
    dragBox(box, 'size', event, (at) => {
      let x = at0.x + at.x - start.x;
      let y = at0.y + at.y - start.y;
      const px = pull(box.id, [x], 'x', at.px);
      const py = pull(box.id, [y], 'y', at.py);
      x += px?.by ?? 0;
      y += py?.by ?? 0;
      if (lines && !box.round) setGuides({ x: px?.line ?? null, y: py?.line ?? null });
      return resized(box, corner, x, y);
    });
  };

  /** Which way an arrow key goes; the timeline doesn't get it. */
  const arrow = (event: KeyboardEvent) => {
    const step = {
      ArrowLeft: { x: -1, y: 0 },
      ArrowRight: { x: 1, y: 0 },
      ArrowUp: { x: 0, y: -1 },
      ArrowDown: { x: 0, y: 1 },
    }[event.key];
    if (!step || event.ctrlKey || event.metaKey || event.altKey) return null;
    event.preventDefault();
    event.stopPropagation();
    return step;
  };
  const keys =
    (box: Box, how: 'move' | 'size', change: (by: { x: number; y: number }) => Rect) =>
    (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === 'Delete' || event.key === 'Backspace') {
        // Also when a box can't be removed: the key must not reach the timeline.
        event.preventDefault();
        event.stopPropagation();
        if (onRemove && !event.repeat) {
          // Or the next press would be for the box that takes its place.
          (event.currentTarget as HTMLElement).blur();
          onRemove(box.id);
        }
        return;
      }
      const step = arrow(event);
      if (!step) return;
      const by = event.shiftKey ? 0.02 : 0.002;
      onChange(box.id, tidy(change({ x: step.x * by, y: step.y * by })), 'keys', how);
    };

  /** How much of what both sides share is before the line. */
  const shareOf = ({ at, low, high }: Split) => Math.round(((at - low) / (high - low)) * 100);
  const splitTo = (split: Split, share: number, key: string) =>
    onSplit?.(split, split.low + (share / 100) * (split.high - split.low), key);
  const slide = (split: Split) => (event: PointerDown) => {
    if (event.button !== 0) return;
    const { way, low, high } = split;
    const start = point(event)[way];
    drag(event, (at, key) => {
      if (!at) return onSplit?.(split, split.at, key);
      const to = split.at + at[way] - start;
      const half = Math.abs(to - (low + high) / 2) <= (way === 'x' ? at.px : at.py);
      splitTo(split, half ? 50 : Math.round(((to - low) / (high - low)) * 100), key);
    });
  };
  /** Whether it is in front of what a line is between: then it is in front of the line too. */
  const isOver = (i: number) =>
    splits.some(({ before, after }) => [...before, ...after].every((each) => each < i));
  const nameOf = (which: readonly number[]) =>
    which.map((i) => boxes.find((box) => box.id === String(i))?.name).join(' and ');

  return (
    <div ref={layer} className="ed-boxes" data-filled={filled ? '' : undefined}>
      {boxes.map((box, i) => {
        const { rect } = box;
        const on = box.id === selected;
        return (
          <div
            // Not its place in the list: when it comes in front, the keyboard stays with it.
            key={`${box.of}${boxes.slice(0, i).filter((each) => each.of === box.of).length}`}
            className="ed-box"
            data-of={box.of}
            data-on={on ? '' : undefined}
            data-round={box.round ? '' : undefined}
            data-over={isOver(i) ? '' : undefined}
            style={{
              left: `${rect.x * 100}%`,
              top: `${rect.y * 100}%`,
              width: `${rect.w * 100}%`,
              height: `${rect.h * 100}%`,
            }}
          >
            <div
              className="ed-box-in"
              tabIndex={0}
              role="group"
              aria-label={`${box.name}. Move it with the arrow keys.`}
              onFocus={() => onSelect(box.id)}
              onPointerDown={move(box)}
              onKeyDown={keys(box, 'move', ({ x, y }) => ({
                ...rect,
                x: rect.x + x,
                y: rect.y + y,
              }))}
              onKeyUp={onDone}
            >
              <span>{box.name}</span>
            </div>
            {on &&
              CORNERS.map((corner, i) => (
                <button
                  key={i}
                  type="button"
                  className="ed-corner"
                  // One is enough for the keyboard.
                  tabIndex={i === 2 ? 0 : -1}
                  aria-hidden={i === 2 ? undefined : true}
                  aria-label={`Size of ${box.name}. Change it with the arrow keys.`}
                  title="Drag to resize"
                  style={{
                    left: `${corner[0] * 100}%`,
                    top: `${corner[1] * 100}%`,
                    cursor: CURSORS[i % 2],
                  }}
                  onPointerDown={resize(box, corner)}
                  onKeyDown={keys(box, 'size', ({ x, y }) =>
                    resized(
                      box,
                      [1, 1],
                      rect.x + rect.w + (box.round ? x + y : x),
                      // A round one follows its smaller side.
                      rect.y + rect.h + (box.round ? (x + y) * ratio : y),
                    ),
                  )}
                  onKeyUp={onDone}
                />
              ))}
          </div>
        );
      })}
      {splits.map((split) => {
        const { way, at, from, to } = split;
        const share = shareOf(split);
        const [side, start, length] =
          way === 'y' ? (['top', 'left', 'width'] as const) : (['left', 'top', 'height'] as const);
        return (
          <div
            key={`${way}${split.before.join()}-${split.after.join()}`}
            className="ed-split"
            data-way={way === 'y' ? 'across' : 'down'}
            role="separator"
            tabIndex={0}
            aria-orientation={way === 'y' ? 'horizontal' : 'vertical'}
            aria-label={`Line between ${nameOf(split.before)} and ${nameOf(split.after)}. Move it with the arrow keys.`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={share}
            aria-valuetext={`${share} to ${100 - share}`}
            title="Drag to change how much room each gets"
            style={{
              [side]: `${at * 100}%`,
              [start]: `${from * 100}%`,
              [length]: `${(to - from) * 100}%`,
            }}
            onPointerDown={slide(split)}
            onKeyDown={(event) => {
              if (event.key === 'Delete' || event.key === 'Backspace') {
                // Not for the timeline either.
                event.preventDefault();
                return;
              }
              const step = arrow(event);
              const by = step?.[way] ?? 0;
              if (by) splitTo(split, share + by * (event.shiftKey ? 10 : 1), 'keys');
            }}
            onKeyUp={onDone}
          >
            <span>
              {share} / {100 - share}
            </span>
          </div>
        );
      })}
      {guides.x !== null && (
        <i className="ed-guide" data-way="down" style={{ left: `${guides.x * 100}%` }} />
      )}
      {guides.y !== null && (
        <i className="ed-guide" data-way="across" style={{ top: `${guides.y * 100}%` }} />
      )}
    </div>
  );
}
