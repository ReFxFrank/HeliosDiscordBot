import { pond } from '../pond';

/**
 * A sale, told in motion: coins hop out of the purse onto the counter while
 * the balance runs down with them, then Hopps' tongue takes the lot. Only
 * played once the server has charged; `done` is where the page moves on, and
 * without motion (or with the tab in the background) it is called at once.
 */
export function ringUp(
  stage: HTMLElement | null,
  sale: {
    price: number;
    from: number;
    to: number;
    tick: (shown: number) => void;
    done: () => void;
  },
): { kill: () => void } | null {
  const { gsap } = pond;
  const pile = stage?.querySelector<HTMLElement>('.pile');
  const purse = stage?.querySelector('.purse-pic')?.getBoundingClientRect();
  const frog = stage?.querySelector('.hopps-frog') ?? null;
  if (!gsap || pond.still() || document.hidden || !stage || !pile || !purse) {
    sale.done();
    return null;
  }
  const t = gsap.timeline();
  if (sale.price > 0) {
    const lid = stage.querySelector('.p-lid');
    const all = [...pile.children];
    const coins = all.slice(0, Math.max(2, Math.min(6, Math.round(sale.price / 40))));
    gsap.set(all, { opacity: 0 });
    t.set(pile, { visibility: 'visible' }).to(
      lid,
      { rotation: -24, svgOrigin: '18 40', duration: 0.2, ease: 'back.out(3)' },
      0,
    );
    coins.forEach((coin, i) => {
      const b = coin.getBoundingClientRect();
      const x = purse.left + purse.width / 2 - b.left - b.width / 2;
      // A purse that is scrolled out of sight still drops its coins from the top of the screen.
      const y = Math.max(purse.top + purse.height * 0.3, -40) - b.top - b.height / 2;
      const at = 0.12 + i * 0.075;
      t.set(coin, { x, y, opacity: 1 }, at)
        .to(coin, { x: 0, duration: 0.6, ease: 'sine.inOut' }, at)
        .to(coin, { y: y - 46, duration: 0.17, ease: 'power2.out' }, at)
        .to(coin, { y: 0, duration: 0.43, ease: 'power2.in' }, at + 0.17)
        .fromTo(coin, { rotation: -200 }, { rotation: 0, duration: 0.6, ease: 'none' }, at)
        .to(coin, { y: -9, duration: 0.09, ease: 'power2.out', yoyo: true, repeat: 1 }, at + 0.6);
    });
    const purseful = { v: sale.from };
    t.to(
      purseful,
      {
        v: sale.to,
        duration: 0.12 + coins.length * 0.09,
        ease: 'none',
        onUpdate: () => sale.tick(Math.round(purseful.v)),
      },
      0.14,
    ).to(
      lid,
      { rotation: 0, svgOrigin: '18 40', duration: 0.24, ease: 'bounce.out' },
      0.2 + coins.length * 0.075,
    );
  }
  t.call(
    () =>
      pond.snap(stage, frog, sale.price > 0 ? pile : stage.querySelector('.picked'), {
        eat: sale.price > 0,
        done: () => {
          gsap.set(pile, { visibility: 'hidden' });
          sale.done();
        },
      }),
    undefined,
    '+=0.1',
  );
  return t;
}
