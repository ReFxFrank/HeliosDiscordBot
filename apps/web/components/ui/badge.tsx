import type { ReactNode } from 'react';
import { cn } from '../../lib/utils';

export type BadgeTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger' | 'info';

const TONES: Record<BadgeTone, string> = {
  neutral: '',
  accent: 'is-good',
  success: 'is-good',
  warning: 'is-warn',
  danger: 'is-bad',
  info: 'is-info',
};

/** Small status chip, optionally led by a dot. */
export function Badge({
  tone = 'neutral',
  dot = false,
  className,
  children,
}: {
  tone?: BadgeTone;
  dot?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span className={cn('n-badge', TONES[tone], className)}>
      {dot && <span aria-hidden className="n-dot" />}
      {children}
    </span>
  );
}
