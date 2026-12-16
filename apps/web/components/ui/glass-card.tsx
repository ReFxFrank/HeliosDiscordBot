import type { ReactNode } from 'react';
import { cn } from '../../lib/utils';

/**
 * Flat card: the surface colour with a crisp 1px border (`.card` in
 * globals.css). Utilities passed in `className` win over the defaults, so a
 * `border-[var(--color-warning)]/30` or `p-0` behaves as written.
 */
export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn('card rounded-2xl', className)}>{children}</div>;
}

/** Old name for {@link Card}; kept so existing pages keep working. */
export const GlassCard = Card;
