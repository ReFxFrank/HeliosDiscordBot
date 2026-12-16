import type { ReactNode } from 'react';
import { cn } from '../../lib/utils';

/**
 * Card wrapper that lifts its border on hover (`.spotlight` in globals.css).
 * It used to draw a pointer-tracking glow; the clean style has no glow, so it
 * no longer needs client JS. Name and props are unchanged.
 */
export function SpotlightCard({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn('spotlight', className)}>{children}</div>;
}
