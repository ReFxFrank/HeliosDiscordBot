'use client';

import { useCallback, useState, type CSSProperties } from 'react';
// The zod-free module, not minecraft-feed: this is a client island.
import { minecraftHeadUrl } from '../../../lib/minecraft-heads';
import { Art } from '../art';

/**
 * A player's Minecraft head from mc-heads.net, or a frog when there is no
 * valid UUID or the picture doesn't arrive. Always decorative: the name is
 * written beside it. The box keeps its size either way, so nothing moves.
 */
export function PlayerHead({ uuid, size = 32 }: { uuid: string | null; size?: number }) {
  const src = minecraftHeadUrl(uuid, size * 2);
  const [failed, setFailed] = useState<string | null>(null);
  // A picture that failed before hydration never reports it to React, so ask once it is attached.
  const attach = useCallback(
    (img: HTMLImageElement | null) => {
      if (img && img.complete && img.naturalWidth === 0) setFailed(src);
    },
    [src],
  );
  const frog = !src || failed === src;
  return (
    <span
      className="mc-face"
      data-frog={frog ? '' : undefined}
      style={{ '--s': `${size}px` } as CSSProperties}
      aria-hidden
    >
      {frog ? (
        <Art n="frog" w={Math.round(size * 0.82)} still />
      ) : (
        <img
          ref={attach}
          src={src}
          alt=""
          width={size}
          height={size}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailed(src)}
        />
      )}
    </span>
  );
}
