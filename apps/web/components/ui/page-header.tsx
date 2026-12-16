import type { ReactNode } from 'react';
import { cn } from '../../lib/utils';

/**
 * Standard page heading: optional eyebrow, the title, a line of description
 * and actions on the right. `motif` adds the faint lily pad cluster behind
 * the right-hand side (use it on landing pages like an Overview, not on
 * every settings page).
 */
export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
  motif = false,
  className,
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  motif?: boolean;
  className?: string;
}) {
  return (
    <header
      className={cn(
        'relative flex flex-wrap items-end justify-between gap-x-6 gap-y-4',
        motif && 'overflow-hidden',
        className,
      )}
    >
      {motif && (
        <LilyPadMotif className="pointer-events-none absolute -top-6 right-0 hidden h-32 w-72 sm:block" />
      )}
      <div className="relative min-w-0">
        {eyebrow && (
          <p className="mb-1.5 text-xs font-medium text-[var(--color-accent)]">{eyebrow}</p>
        )}
        <h1 className="text-2xl font-semibold tracking-tight text-[var(--color-fg)] sm:text-3xl">
          {title}
        </h1>
        {description && (
          <p className="mt-1.5 max-w-2xl text-sm text-pretty text-[var(--color-fg-muted)]">
            {description}
          </p>
        )}
      </div>
      {actions && <div className="relative flex shrink-0 flex-wrap gap-2">{actions}</div>}
    </header>
  );
}

/** Three outlined lily pads, drawn very faintly. Decorative. */
export function LilyPadMotif({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 288 128" aria-hidden className={className} fill="none">
      <g stroke="var(--color-accent)" strokeOpacity="0.16" strokeWidth="1.25" strokeLinejoin="round">
        <path d="M206 70 L219.6 28.2 A44 44 0 1 0 236.6 38.4 Z" />
        <path d="M118 92 L125.4 69.2 A24 24 0 1 0 134.7 74.7 Z" />
        <path d="M262 112 L266.9 96.8 A16 16 0 1 0 273.1 100.5 Z" />
      </g>
      <g stroke="var(--color-line-strong)" strokeWidth="1.25" strokeLinecap="round" strokeOpacity="0.7">
        <path d="M150 120h22M236 124h14" />
      </g>
    </svg>
  );
}
