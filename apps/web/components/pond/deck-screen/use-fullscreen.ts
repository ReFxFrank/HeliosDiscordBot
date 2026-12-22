'use client';

import { useEffect, useState } from 'react';

/** Real full screen for one element; `supported` is false where a browser can't (an iPhone, an OBS dock). */
export function useFullscreen(target: () => Element | null | undefined, refused: () => void) {
  const [supported, setSupported] = useState(false);
  const [active, setActive] = useState(false);
  useEffect(() => {
    setSupported(document.fullscreenEnabled === true);
    const onChange = () => setActive(Boolean(document.fullscreenElement));
    onChange();
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);
  const toggle = () => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    else void target()?.requestFullscreen().catch(refused);
  };
  return { supported, active, toggle };
}
