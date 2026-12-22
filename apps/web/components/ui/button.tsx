import type { ButtonHTMLAttributes } from 'react';
import { cn } from '../../lib/utils';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md';

/*
 * The pond's own button (n-btn in pond.css: a press gives, a ripple spreads).
 * Its height is a utility here so the many callers that pass one still win.
 */
const BASE =
  'n-btn min-h-0 shrink-0 disabled:pointer-events-none disabled:opacity-60 aria-disabled:opacity-60';

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'n-btn-go',
  secondary: '',
  ghost: 'n-btn-ghost',
  danger: 'n-btn-bad',
};

const SIZES: Record<ButtonSize, string> = {
  sm: 'n-btn-sm h-[34px] px-3',
  md: 'h-[42px] px-4',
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
