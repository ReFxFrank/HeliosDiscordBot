import { Art } from '../art';
import { Hills } from './scenery';

/** What the shop stands on: hills, the water's edge, reeds, a pad and a lotus. */
export function PondSide() {
  return (
    <>
      <Hills />
      <div className="shop-water">
        <canvas data-water="day" aria-hidden />
      </div>
      <span className="shop-reed" style={{ left: -20 }} aria-hidden>
        <Art n="reeds" />
      </span>
      <span className="shop-reed" style={{ right: -34 }} aria-hidden>
        <Art n="reeds" />
      </span>
      <span
        className="shop-pad"
        style={{ left: '6%', bottom: 8, width: 120 }}
        data-float="5"
        aria-hidden
      >
        <Art n="pad" tone="dark" />
      </span>
      <span
        className="shop-pad"
        style={{ right: '9%', bottom: 4, width: 104 }}
        data-float="6"
        aria-hidden
      >
        <Art n="lotus" />
      </span>
    </>
  );
}
