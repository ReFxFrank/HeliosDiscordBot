'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * A viewer's Twitch profile picture, or an initials circle when there is none
 * or the image fails to load. Decorative (alt=""): the viewer's name sits next
 * to it inside the same link.
 */
export function TwitchAvatar({
  src,
  name,
  size,
  eager = false,
  className = '',
}: {
  src: string | null;
  name: string;
  size: number;
  eager?: boolean;
  className?: string;
}) {
  const [broken, setBroken] = useState(false);
  const ref = useRef<HTMLImageElement>(null);

  // An image that already failed before hydration never fires onError again.
  useEffect(() => {
    const img = ref.current;
    if (img?.complete && img.naturalWidth === 0) setBroken(true);
  }, [src]);

  if (!src || broken) {
    return (
      <span
        aria-hidden
        className={`tlb-avatar tlb-avatar-fallback ${className}`}
        style={{ width: size, height: size, fontSize: Math.round(size * 0.36) }}
      >
        {name.slice(0, 2).toUpperCase()}
      </span>
    );
  }
  return (
    <img
      ref={ref}
      src={src}
      alt=""
      width={size}
      height={size}
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setBroken(true)}
      className={`tlb-avatar ${className}`}
    />
  );
}
