import { BRAND } from '@refx/shared';

/**
 * Brand mark. With a logo (`BRAND.logo`) it shows just the image, so a
 * transparent mark (like the ReFx R) keeps its own shape instead of sitting
 * on a coloured tile. Without one (BRAND_LOGO=none) it falls back to a
 * letter tile in the brand colour.
 *
 * Server-component friendly (plain <img>, no client JS). Size in px.
 */
export function BrandMark({
  size = 28,
  rounded = 'rounded-lg',
  className = '',
}: {
  size?: number;
  rounded?: string;
  className?: string;
}) {
  if (BRAND.logo) {
    return (
      <img
        src={BRAND.logo}
        alt=""
        aria-hidden
        width={size}
        height={size}
        className={`shrink-0 object-contain ${rounded} ${className}`}
        style={{ height: size, width: size }}
      />
    );
  }
  return (
    <span
      className={`relative grid shrink-0 place-items-center overflow-hidden ${rounded} bg-[var(--color-brand-strong)] font-semibold text-white ${className}`}
      style={{ height: size, width: size, fontSize: Math.round(size * 0.46) }}
    >
      {BRAND.name.slice(0, 1)}
    </span>
  );
}
