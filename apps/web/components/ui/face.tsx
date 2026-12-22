'use client';

import { useState } from 'react';

/** Someone's picture, or the first letter of their name when it is missing or won't load. */
export function Face({
  name,
  image,
  size,
  className,
}: {
  name: string;
  image: string | null | undefined;
  size: number;
  className?: string;
}) {
  const [broken, setBroken] = useState<string | null>(null);
  if (!image || broken === image)
    return (
      <span className="face" style={{ '--s': `${size}px` } as React.CSSProperties} aria-hidden>
        {name.slice(0, 1).toUpperCase()}
      </span>
    );
  return (
    <img
      // It may have failed before React was listening.
      ref={(img) => {
        if (img?.complete && img.naturalWidth === 0) setBroken(image);
      }}
      src={image}
      alt=""
      width={size}
      height={size}
      className={className}
      onError={() => setBroken(image)}
    />
  );
}
