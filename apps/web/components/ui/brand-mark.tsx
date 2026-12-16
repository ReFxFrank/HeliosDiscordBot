import { BRAND } from '@refx/shared';
import { cn } from '../../lib/utils';

/**
 * The dashboard's lily pad mark: a notched disc with a few veins, drawn in
 * `currentColor` (accent green by default). Decorative; size in px.
 */
export function LilyPadMark({ size = 24, className }: { size?: number; className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      width={size}
      height={size}
      aria-hidden
      className={cn('shrink-0 text-[var(--color-accent)]', className)}
    >
      <path fill="currentColor" d="M16 16 L18.7 3.28 A13 13 0 1 0 24 5.76 Z" />
      <g stroke="#0c0d0f" strokeOpacity="0.28" strokeWidth="1.3" strokeLinecap="round">
        <path d="M16 16 L25.36 14.35" />
        <path d="M16 16 L22.11 23.28" />
        <path d="M16 16 L12.75 24.93" />
        <path d="M16 16 L6.64 17.65" />
        <path d="M16 16 L9.89 8.72" />
      </g>
    </svg>
  );
}

/**
 * Brand mark. `variant="lily"` is the lily pad mark (dashboard chrome).
 * The default shows the instance logo (`BRAND.logo`) as a plain image, so the
 * community's own artwork keeps its shape; without a logo (BRAND_LOGO=none)
 * it falls back to the lily pad on a quiet tile.
 *
 * Server-component friendly (plain <img>/<svg>, no client JS). Size in px.
 */
export function BrandMark({
  size = 28,
  rounded = 'rounded-lg',
  className = '',
  variant = 'logo',
}: {
  size?: number;
  rounded?: string;
  className?: string;
  variant?: 'logo' | 'lily';
}) {
  if (variant === 'logo' && BRAND.logo) {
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
  if (variant === 'lily') return <LilyPadMark size={size} className={className} />;
  return (
    <span
      className={`grid shrink-0 place-items-center border border-[var(--color-line)] bg-[var(--color-surface-raised)] ${rounded} ${className}`}
      style={{ height: size, width: size }}
    >
      <LilyPadMark size={Math.round(size * 0.66)} />
    </span>
  );
}
