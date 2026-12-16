'use client';

import { cn } from '../../lib/utils';

/**
 * On/off switch. The knob is a tiny lily pad (a disc with a notch) that rolls
 * a quarter turn as it slides across. Same 44×24 footprint as before.
 */
export function Switch({
  checked,
  disabled,
  onChange,
  label,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
  label?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors duration-200 outline-none',
        'focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--color-base)]',
        checked
          ? 'bg-[var(--color-accent-strong)] hover:bg-[var(--color-accent-strong-hover)]'
          : 'bg-[var(--color-surface-raised)] inset-ring inset-ring-[var(--color-line-strong)] hover:bg-[#25272c]',
        disabled && 'cursor-not-allowed opacity-50',
      )}
    >
      <LilyPadKnob
        className={cn(
          'h-[18px] w-[18px] transition-[translate,rotate,color] duration-200 ease-out',
          checked
            ? 'translate-x-[23px] rotate-0 text-white'
            : 'translate-x-[3px] -rotate-90 text-[var(--color-fg-muted)]',
        )}
      />
    </button>
  );
}

/** The knob: a disc with a narrow wedge cut from its edge to its centre. */
function LilyPadKnob({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className={cn('block drop-shadow-sm', className)}>
      <path fill="currentColor" d="M10 10 L12.78 1.44 A9 9 0 1 0 16.02 3.31 Z" />
    </svg>
  );
}
