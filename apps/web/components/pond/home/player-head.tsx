'use client';

import { useCallback, useState } from 'react';
// The module without the feed's schema: this file goes to the browser.
import { minecraftHeadUrl } from '../../../lib/minecraft-heads';

/** A player's Minecraft head (mc-heads.net), or a plain one when there is none. Their name is always beside it. */
export function PlayerHead({ uuid, size = 24 }: { uuid: string | null; size?: number }) {
  const src = minecraftHeadUrl(uuid, size * 2);
  const [failed, setFailed] = useState(false);
  // One that failed before React was there never says so again: look once.
  const attach = useCallback((img: HTMLImageElement | null) => {
    if (img?.complete && img.naturalWidth === 0) setFailed(true);
  }, []);
  if (!src || failed) {
    return <span className="block-face" style={{ width: size, height: size }} aria-hidden />;
  }
  return (
    <img
      ref={attach}
      className="mc-head"
      src={src}
      alt=""
      width={size}
      height={size}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
    />
  );
}
