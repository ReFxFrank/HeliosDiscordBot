import type { ButtonHTMLAttributes } from 'react';
import { cn } from '../../lib/utils';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md';

const BASE =
  'inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--color-base)] disabled:pointer-events-none disabled:opacity-50';

const VARIANTS: Record<ButtonVariant, string> = {
  // Green fill, white text (5.3:1).
  primary:
    'bg-[var(--color-accent-strong)] text-[var(--color-on-accent)] hover:bg-[var(--color-accent-strong-hover)]',
  secondary:
    'border border-[var(--color-line)] bg-[var(--color-surface-raised)] text-[var(--color-fg)] hover:border-[var(--color-line-strong)] hover:bg-[#232429]',
  ghost:
    'text-[var(--color-fg-muted)] hover:bg-[var(--color-surface-raised)] hover:text-[var(--color-fg)]',
  danger:
    'border border-[var(--color-danger)]/35 bg-[var(--color-danger)]/10 text-[#ff9b9b] hover:bg-[var(--color-danger)]/18',
};

const SIZES: Record<ButtonSize, string> = {
  sm: 'h-8 px-3 text-xs',
  md: 'h-9 px-4 text-sm',
};

/**
 * Class string for a button-styled element: use it on <button>, <Link> or <a>
 * alike. Extra classes go last and win (tailwind-merge).
 */
export function buttonClass(
  variant: ButtonVariant = 'primary',
  size: ButtonSize = 'md',
  className?: string,
): string {
  return cn(BASE, VARIANTS[variant], SIZES[size], className);
}

export function Button({
  variant = 'primary',
  size = 'md',
  className,
  type = 'button',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: ButtonSize }) {
  return <button type={type} className={buttonClass(variant, size, className)} {...props} />;
}
