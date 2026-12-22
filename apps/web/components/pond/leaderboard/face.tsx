'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';

/** The pad colours behind initials. */
const TINTS = ['#f3c969', '#cfe3bf', '#f4b9c4', '#e9a595', '#cbe0b8', '#f9e3dc'];

/**
 * Someone's profile picture, or their initials on a pad-coloured disc when
 * there is none or it fails to load. Decorative: their name is always beside it.
 */
export function Face({
  src,
  name,
  rank,
  size = 40,
  eager = false,
}: {
  src: string | null;
  name: string;
  rank: number;
  size?: number;
  eager?: boolean;
}) {
  const [broken, setBroken] = useState<string | null>(null);
  const ref = useRef<HTMLImageElement>(null);

  // An image that already failed before hydration never fires onError again.
  useEffect(() => {
    const img = ref.current;
    if (img?.complete && img.naturalWidth === 0) setBroken(src);
  }, [src]);

  const style = { '--s': `${size}px`, '--f': TINTS[(rank - 1) % TINTS.length] } as CSSProperties;
  if (!src || broken === src) {
    return (
      <span className="face" style={style} aria-hidden>
        {Array.from(name).slice(0, 2).join('').toUpperCase()}
      </span>
    );
  }
  return (
    <img
      ref={ref}
      className="face"
      style={style}
      src={src}
      alt=""
      width={size}
      height={size}
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setBroken(src)}
    />
  );
}
