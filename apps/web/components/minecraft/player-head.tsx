'use client';

import { useCallback, useState } from 'react';
// The zod-free module, not ../../lib/minecraft-feed: this is a client island.
import { minecraftHeadUrl } from '../../lib/minecraft-heads';
import { Frog } from '../twitch/leaderboard/art';

/**
 * A player's Minecraft head from mc-heads.net, or the frog placeholder when
 * there's no valid UUID or the image fails to load. Always decorative
 * (alt=""): the player's name is shown right next to it, so it's never read
 * twice. The box has a fixed size either way, so swapping in the frog never
 * moves anything.
 */
export function PlayerHead({
  uuid,
  size = 32,
  className,
}: {
  uuid: string | null;
  /** Shown size in CSS pixels (the image is fetched at 2x for sharp pixels). */
  size?: number;
  className?: string;
}) {
  const src = minecraftHeadUrl(uuid, size * 2);
  const [failed, setFailed] = useState(false);
  // An image that already failed before hydration never fires onError for
  // React, so check once it's attached.
  const attach = useCallback((img: HTMLImageElement | null) => {
    if (img && img.complete && img.naturalWidth === 0) setFailed(true);
  }, []);
  const box = `hp-mc-head${className ? ` ${className}` : ''}`;

  if (!src || failed) {
    return (
      <span className={`${box} is-frog`} style={{ width: size, height: size }} aria-hidden>
        <Frog className="hp-mc-head-frog" />
      </span>
    );
  }
  return (
    <span className={box} style={{ width: size, height: size }} aria-hidden>
      <img
        ref={attach}
        src={src}
        alt=""
        width={size}
        height={size}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
      />
    </span>
  );
}
