import type { CSSProperties } from 'react';
import { clsx } from 'clsx';
import { ART, type Look } from './art-data';

export type ArtName =
  | 'frog'
  | 'peek'
  | 'pad'
  | 'pad-top'
  | 'leaf'
  | 'blossom'
  | 'lotus'
  | 'reeds'
  | 'dragonfly'
  | 'star'
  | 'sparkle'
  | 'mushroom'
  | 'vine'
  | 'cloud'
  | 'ribbit'
  | 'fly'
  | 'zzz'
  | 'nala'
  | 'forest'
  | 'tomato'
  | 'boot'
  | 'duck'
  | 'fish'
  | 'pillow'
  | 'baguette'
  | 'newspaper'
  | 'hammer'
  | 'gem';

/**
 * React rewrites an element's insides whenever it is handed a new
 * dangerouslySetInnerHTML object, even with the same text in it, which would
 * cut a drawing's animation short each time its parent renders. So the same
 * drawing always gets the same object. There are only a few looks per drawing.
 */
const bodies = new Map<string, { __html: string }>();
function sameBody(html: string): { __html: string } {
  let body = bodies.get(html);
  if (!body) bodies.set(html, (body = { __html: html }));
  return body;
}

/**
 * One of the pond's drawings (art-data.ts). Give w or h and the other follows.
 * A frog takes a mood (awake, sleep, happy, wow) and something to wear
 * (glasses for Professor Hopps, crown, nightcap, headphones); it breathes,
 * blinks and looks at the pointer by itself. Decoration unless it has a title.
 */
export function Art({
  n,
  w,
  h,
  title,
  className,
  style,
  still,
  ...look
}: Look & {
  n: ArtName;
  w?: number;
  h?: number;
  title?: string;
  className?: string;
  style?: CSSProperties;
  /** A frog that only breathes: no blinking, no following eyes. */
  still?: boolean;
}) {
  const drawing = ART[n]?.(look);
  if (!drawing) return null;
  const [, , vw = 1, vh = 1] = drawing.viewBox.split(' ').map(Number);
  const width = w ?? (h ? Math.round((h * vw) / vh) : undefined);
  const height = h ?? (w ? Math.round((w * vh) / vw) : undefined);
  return (
    <svg
      className={clsx('art', `art-${n}`, n === 'peek' && 'art-frog', className)}
      viewBox={drawing.viewBox}
      width={width}
      height={height}
      preserveAspectRatio={drawing.fit}
      style={style}
      data-mood={drawing.mood}
      data-still={still ? '' : undefined}
      focusable="false"
      {...(title ? { role: 'img', 'aria-label': title } : { 'aria-hidden': true })}
      // Fixed drawings from art-data.ts, never anything a person typed.
      dangerouslySetInnerHTML={sameBody(drawing.body)}
    />
  );
}
