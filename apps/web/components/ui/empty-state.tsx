import type { ReactNode } from 'react';
import { cn } from '../../lib/utils';

/**
 * "Nothing here yet" block: a small line drawing of a frog sitting on a lily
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
      {art === 'frog' && <FrogOnPad className={compact ? 'h-14 w-[84px]' : 'h-20 w-[120px]'} />}
      {art === 'pad' && <PadRipple className={compact ? 'h-8 w-[84px]' : 'h-10 w-[120px]'} />}
      <div className="flex max-w-sm flex-col gap-1">
        <p className="text-sm font-medium text-[var(--color-fg)]">{title}</p>
        {description && (
          <p className="text-sm text-pretty text-[var(--color-fg-muted)]">{description}</p>
        )}
      </div>
      {action && <div className="mt-1">{action}</div>}
    </div>
  );
}

const PAD =
  'M60 56 L73 44.7 A38 12 0 1 0 86.9 47.5 Z';

/** A frog peeking over the rim of a lily pad, in thin strokes. */
export function FrogOnPad({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 120 80" aria-hidden className={cn('shrink-0', className)} fill="none">
      {/* Water */}
      <g stroke="var(--color-line-strong)" strokeWidth="1.5" strokeLinecap="round">
        <path d="M14 68h18M40 72h12M88 70h20" />
      </g>
      {/* Lily pad */}
      <path
        d={PAD}
        fill="var(--color-accent-soft)"
        stroke="var(--color-accent)"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      {/* Frog */}
      <g
        stroke="var(--color-fg-muted)"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="var(--color-surface)"
      >
        <path d="M43 55c0-12 7-19 17-19s17 7 17 19c-5 2-11 3-17 3s-12-1-17-3z" />
        <circle cx="51.5" cy="35" r="6" />
        <circle cx="68.5" cy="35" r="6" />
        <path d="M54 46c3.5 2.5 8.5 2.5 12 0" fill="none" />
        <path d="M47 56.5c-3 1.5-6 1.5-8 .5M73 56.5c3 1.5 6 1.5 8 .5" fill="none" />
      </g>
      <circle cx="52.5" cy="35.5" r="2" fill="var(--color-fg-secondary)" />
      <circle cx="67.5" cy="35.5" r="2" fill="var(--color-fg-secondary)" />
    </svg>
  );
}

/** Just a lily pad and a couple of ripples. */
export function PadRipple({ className }: { className?: string }) {
  return (
    <svg viewBox="0 34 120 40" aria-hidden className={cn('shrink-0', className)} fill="none">
      <g stroke="var(--color-line-strong)" strokeWidth="1.5" strokeLinecap="round">
        <path d="M10 66h20M92 64h18" />
      </g>
      <path
        d={PAD}
        fill="var(--color-accent-soft)"
        stroke="var(--color-accent)"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  );
}
