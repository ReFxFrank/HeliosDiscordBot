'use client';

import type { ReactNode } from 'react';
import { useScene } from '../pond';

/**
 * The hero's own motion: what is nearer moves more under the pointer, the
 * tadpoles' heads bob, the frog hops when it is poked, and a dragonfly comes
 * and goes from its perch on the reeds.
 */
export function HeroScene({ children }: { children: ReactNode }) {
  const ref = useScene<HTMLElement>((s, { gsap }) => {
    const hero = s.root;
    const frog = s.frog('.star-frog');
    s.on(s.q('.star-frog'), 'pointerdown', () => frog?.hop({ h: 60 }));
    if (!s.moving) return;

    const near = s
      .qa('[data-depth]')
      .map(
        (el) =>
          [
            gsap.quickTo(el, 'x', { duration: 0.9, ease: 'power3' }),
            Number(el.dataset.depth),
          ] as const,
      );
    s.on<PointerEvent>(hero, 'pointermove', (e) => {
      if (e.pointerType === 'touch') return;
      const side = (e.clientX - innerWidth / 2) / (innerWidth / 2);
      near.forEach(([x, depth]) => x(-side * depth));
    });

    s.qa('.wade .art').forEach((el, i) =>
      s.loop(
        el,
        gsap.fromTo(
          el,
          { y: 0 },
          { y: 7, duration: 1.5 + i * 0.22, ease: 'sine.inOut', yoyo: true, repeat: -1 },
        ),
      ),
    );

    const fly = s.q('.fly-by');
    let gone = false;
    if (fly) {
      void import('gsap/MotionPathPlugin').then(({ MotionPathPlugin }) => {
        if (gone) return;
        gsap.registerPlugin(MotionPathPlugin);
        const w = hero.offsetWidth;
        const h = hero.offsetHeight;
        // Measured from where it rests.
        const path = [
          { x: w * 0.84, y: h * 0.39 },
          { x: w * 0.6, y: h * 0.44 },
          { x: w * 0.4, y: h * 0.24 },
          { x: w * 0.2, y: h * 0.16 },
          { x: 0, y: 0 },
        ];
        s.loop(
          hero,
          gsap
            .timeline({ repeat: -1 })
            .to(fly, { y: -3, duration: 0.5, yoyo: true, repeat: 7, ease: 'sine.inOut' })
            .to(fly, { x: -240, y: -h * 0.3, duration: 1.8, ease: 'power2.in' })
            .set(fly, { x: w + 40, y: h * 0.28, scaleX: -1 }, '+=4')
            .to(fly, { motionPath: { path, curviness: 1.3 }, duration: 6.5, ease: 'sine.inOut' })
            .set(fly, { scaleX: 1 }),
        );
      });
    }
    return () => {
      gone = true;
    };
  }, []);
  return (
    <section ref={ref} id="top" className="hero gingham" data-water-zone="" aria-label="Welcome">
      {children}
    </section>
  );
}
