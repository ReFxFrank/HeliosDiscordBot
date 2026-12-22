import type { ReactNode } from 'react';
import { cn } from '../../lib/utils';
import { Art } from '../pond/art';

/**
 * "Nothing here yet" block: a frog asleep on its lily
 * pad, a title, an optional line of explanation and an optional action.
 * Server-component friendly.
 *
 * `bordered` draws its own dashed outline (for use on the page background);
 * leave it off inside a card.
 */
export function EmptyState({
  title,
  description,
  action,
  art = 'frog',
  compact = false,
  bordered = false,
  className,
}: {
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  /** `frog` (frog on a pad), `pad` (just the pad, for small spots) or `none`. */
  art?: 'frog' | 'pad' | 'none';
  compact?: boolean;
  bordered?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'flex flex-col items-center text-center',
        compact ? 'gap-2 px-4 py-6' : 'gap-3 px-6 py-10',
        bordered && 'rounded-2xl border border-dashed border-[var(--color-line-strong)]',
        className,
      )}
    >
      {art === 'frog' && <FrogOnPad size={compact ? 84 : 118} />}
      {art === 'pad' && <Art n="pad" tone="dark" w={compact ? 72 : 104} />}
      <div className="flex max-w-sm flex-col gap-1">
        <p className="[font-family:var(--display)] text-[17px] font-semibold text-[var(--color-fg)]">{title}</p>
        {description && (
          <p className="text-sm text-pretty text-[var(--color-fg-muted)]">{description}</p>
        )}
      </div>
      {action && <div className="mt-1">{action}</div>}
    </div>
  );
}

/** Nothing to do: the frog naps on its pad. `awake` when something went wrong instead. */
export function FrogOnPad({ size = 118, awake = false }: { size?: number; awake?: boolean }) {
  return (
    <span aria-hidden data-float="3" className="block" style={{ width: size }}>
      <Art
        n="frog"
        mood={awake ? undefined : 'sleep'}
        w={Math.round(size * 0.64)}
        className="relative z-[1] mx-auto -mb-[12%]"
      />
      <Art n="pad" tone="dark" w={size} />
    </span>
  );
}
