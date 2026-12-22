'use client';

import { useEffect, type ReactNode } from 'react';
import { useScene } from '../pond';

/** Where the climbing frog sits above its sign. */
const PERCH = 51;

/**
 * The page's own movement: people on the grass hop now and then, blocks jump
 * when pressed, and a frog climbs down the ladder beside the layers to the one
 * being read.
 */
export function World({ children }: { children: ReactNode }) {
  const ref = useScene<HTMLDivElement>((s, m) => {
    const jump = (el: Element | null | undefined) => {
      if (!el || !s.moving) return;
      m.gsap
        .timeline({ defaults: { transformOrigin: '50% 100%', overwrite: 'auto' } })
        .to(el, { scaleY: 0.88, duration: 0.08 })
        .to(el, { y: -30, scaleY: 1.04, duration: 0.2, ease: 'power2.out' })
        .to(el, { y: 0, duration: 0.18, ease: 'power2.in' })
        .to(el, { scaleY: 0.9, duration: 0.06 })
        .to(el, { scaleY: 1, duration: 0.3, ease: 'back.out(3)' });
    };
    const folk = s.q('.mc-folk');
    const people = s.qa('.mc-man');
    if (folk && people.length) {
      s.every(folk, [2.5, 5], () => jump(people[Math.floor(Math.random() * people.length)]));
    }
    s.on<PointerEvent>(s.root, 'pointerdown', (event) => {
      const target = event.target as Element;
      const cube = target.closest('.cu');
      if (cube && s.moving) {
        m.gsap.fromTo(
          cube,
          { y: 0 },
          { y: -15, duration: 0.13, ease: 'power2.out', yoyo: true, repeat: 1, overwrite: true },
        );
      }
      jump(target.closest('.mc-one')?.querySelector('.mc-man'));
      jump(target.closest('.mc-col')?.querySelector('.mc-head'));
      if (target.closest('.mc-isle-frog')) s.frog('.isle-frog')?.hop({ h: 60 });
      const fun = target.closest('.mc-fun');
      if (fun && s.moving) {
        jump(fun.querySelector('.art'));
        const spot = s.at(fun);
        s.celebrate(spot.x, spot.y, { n: 70 });
      }
    });
  });

  // The signs sit level with their layers. Not part of the scene: they are links, and must be
  // in place with or without the motion layer.
  useEffect(() => {
    const root = ref.current;
    const shaft = root?.querySelector<HTMLElement>('.mc-shaft');
    const climber = shaft?.querySelector<HTMLElement>('.mc-climber');
    if (!root || !shaft || !climber) return;
    const stops = [...shaft.querySelectorAll<HTMLAnchorElement>('a')];
    let frame = 0;
    const place = () => {
      frame = 0;
      if (!shaft.offsetWidth) return;
      const top = shaft.getBoundingClientRect().top;
      let here: HTMLElement | undefined;
      for (const stop of stops) {
        const layer = root.querySelector(stop.hash);
        if (!layer) continue;
        const box = layer.getBoundingClientRect();
        stop.style.top = `${Math.max(148, box.top - top + 100)}px`;
        if (!here || box.top < window.innerHeight * 0.45) here = stop;
      }
      for (const stop of stops) stop.toggleAttribute('data-here', stop === here);
      if (here) climber.style.transform = `translateY(${parseFloat(here.style.top) - PERCH}px)`;
      shaft.dataset.placed = '';
    };
    const later = () => {
      frame ||= requestAnimationFrame(place);
    };
    place();
    const sizes = new ResizeObserver(later);
    sizes.observe(root);
    window.addEventListener('scroll', later, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      sizes.disconnect();
      window.removeEventListener('scroll', later);
    };
  }, [ref]);

  return (
    <div ref={ref} className="mc">
      {children}
    </div>
  );
}
