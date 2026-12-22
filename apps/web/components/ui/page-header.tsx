import type { ReactNode } from 'react';
import { cn } from '../../lib/utils';
import { Art } from '../pond/art';

/**
 * Standard page heading: optional eyebrow, the title, a line of description
 * and actions on the right. `motif` seats Professor Hopps on the far side (use
 * it on landing pages like an Overview, not on every settings page).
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
        className,
      )}
    >
      {motif && (
        <span
          aria-hidden
          data-float="4"
          className="pointer-events-none absolute right-6 -bottom-3 hidden w-[128px] lg:block"
        >
          <Art n="frog" wear="glasses" w={82} className="relative z-[1] mx-auto -mb-[14px]" />
          <Art n="pad" tone="dark" w={128} />
        </span>
      )}
      <div className="relative min-w-0">
        {eyebrow && (
          <p className="mb-1.5 text-xs font-medium text-[var(--color-accent)]">{eyebrow}</p>
        )}
        <h1 className="n-h1">
          {title}
        </h1>
        {description && (
          <p className="n-lead mt-1.5">
            {description}
          </p>
        )}
      </div>
      {actions && <div className="relative flex shrink-0 flex-wrap gap-2">{actions}</div>}
    </header>
  );
}
