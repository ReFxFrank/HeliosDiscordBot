'use client';

import { useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '../../lib/utils';
import { Card } from './glass-card';

/**
 * MEE6-style collapsible settings section: a card with a title, one-line
 * description, and a body that expands/collapses. Defaults to expanded.
 */
export function SettingsSection({
  title,
  description,
  defaultOpen = true,
  children,
}: {
  title: string;
  description: string;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <Card>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className={cn(
          'flex w-full items-start justify-between gap-4 rounded-2xl px-5 py-4 text-left outline-none transition-colors hover:bg-[var(--color-surface-raised)] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-accent)]',
          open && 'rounded-b-none',
        )}
      >
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="n-h2 [font-family:var(--display)] font-semibold text-[var(--color-fg)]">{title}</span>
          <span className="text-sm text-[var(--color-fg-muted)]">{description}</span>
        </div>
        <ChevronDown
          className={cn(
            'mt-1 h-5 w-5 shrink-0 text-[var(--color-fg-subtle)] transition-[rotate] duration-500 ease-[var(--spring)]',
            open && 'rotate-180',
          )}
        />
      </button>
      {open && <div data-in="fade" className="border-t border-[var(--color-line-soft)] px-5 py-5">{children}</div>}
    </Card>
  );
}
