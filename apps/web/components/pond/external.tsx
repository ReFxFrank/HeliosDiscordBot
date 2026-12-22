import type { CSSProperties, ReactNode } from 'react';

/** A link to another site: a new tab, and screen readers are told so. */
export function External({
  href,
  className,
  style,
  press,
  children,
}: {
  href: string;
  className?: string;
  style?: CSSProperties;
  /** Ripples when pressed (buttons do that by themselves). */
  press?: boolean;
  children: ReactNode;
}) {
  return (
    <a
      href={href}
      className={className}
      style={style}
      data-press={press ? '' : undefined}
      target="_blank"
      rel="noopener noreferrer"
    >
      {children}
      <span className="sr"> (opens in a new tab)</span>
    </a>
  );
}
