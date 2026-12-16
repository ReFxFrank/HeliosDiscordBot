import type { ReactNode } from 'react';
import { cn } from '../../lib/utils';

export type BadgeTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger' | 'info';

const TONES: Record<BadgeTone, { chip: string; dot: string }> = {
  neutral: {
    chip: 'border-[var(--color-line)] bg-[var(--color-surface-raised)] text-[var(--color-fg-muted)]',
    dot: 'bg-[var(--color-fg-subtle)]',
  },
  accent: {
    chip: 'border-[var(--color-accent-line)] bg-[var(--color-accent-soft)] text-[var(--color-accent)]',
    dot: 'bg-[var(--color-accent)]',
  },
  success: {
    chip: 'border-[var(--color-success)]/30 bg-[var(--color-success)]/10 text-[var(--color-success)]',
    dot: 'bg-[var(--color-success)]',
  },
  warning: {
    chip: 'border-[var(--color-warning)]/30 bg-[var(--color-warning)]/10 text-[var(--color-warning)]',
    dot: 'bg-[var(--color-warning)]',
  },
  danger: {
    chip: 'border-[var(--color-danger)]/30 bg-[var(--color-danger)]/10 text-[var(--color-danger)]',
    dot: 'bg-[var(--color-danger)]',
  },
  info: {
    chip: 'border-[var(--color-info)]/30 bg-[var(--color-info)]/10 text-[var(--color-info)]',
    dot: 'bg-[var(--color-info)]',
  },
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
  const t = TONES[tone];
  return (
    <span
      className={cn(
        'inline-flex h-6 items-center gap-1.5 rounded-md border px-2 text-xs font-medium whitespace-nowrap',
        t.chip,
        className,
      )}
    >
      {dot && <span aria-hidden className={cn('h-1.5 w-1.5 rounded-full', t.dot)} />}
      {children}
    </span>
  );
}
