'use client';

import type { ReactNode } from 'react';
import { useScene } from '../pond';

/** Coins fall on each frog at its own pace (data-each, in seconds): the same minute, more for some. */
export function Drips({ children }: { children: ReactNode }) {
  const ref = useScene((s, { gsap }) => {
    if (!s.moving) return;
    s.qa('.drip').forEach((coin) => {
      const each = Number(coin.dataset.each) || 2;
      const frog = coin.parentElement?.querySelector('.art-frog') ?? null;
      const t = gsap
        .timeline({ repeat: -1, repeatDelay: Math.max(0, each - 1.35) })
        .fromTo(
          coin,
          { y: -26, opacity: 0, rotation: -40, scale: 1 },
          { opacity: 1, duration: 0.2 },
          0,
        )
        .to(coin, { y: 40, rotation: 30, duration: 0.62, ease: 'power2.in' }, 0)
        .to(coin, { y: 8, duration: 0.24, ease: 'power2.out' }, 0.62)
        .to(coin, { y: 62, scale: 0.5, opacity: 0, duration: 0.3, ease: 'power2.in' }, 0.86);
      if (frog) {
        t.fromTo(
          frog,
          { scaleY: 1 },
          { scaleY: 0.95, transformOrigin: '50% 100%', duration: 0.09, yoyo: true, repeat: 1 },
          0.6,
        );
      }
      s.loop(coin, t);
    });
  }, []);
  return (
    <div ref={ref} className="earners">
      {children}
    </div>
  );
}
