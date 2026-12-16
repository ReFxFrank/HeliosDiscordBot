import type { ReactNode } from 'react';
import { buttonClass } from './button';

/**
 * Text inputs, selects and textareas: a sunken well with a 1px border that
 * turns accent green with a soft ring on focus.
 */
export const inputClass =
  'w-full rounded-lg border border-[var(--color-line)] bg-[var(--color-surface-sunken)] px-3 py-2 text-sm text-[var(--color-fg)] outline-none transition-[border-color,box-shadow] placeholder:text-[var(--color-fg-faint)] hover:border-[var(--color-line-strong)] focus:border-[var(--color-accent)] focus:ring-3 focus:ring-[var(--color-accent-soft)] disabled:cursor-not-allowed disabled:opacity-60';
export const monoInputClass = `${inputClass} font-mono`;

export type SaveStatus = 'idle' | 'saved' | 'error';

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-sm font-medium text-[var(--color-fg)]">{label}</span>
      {children}
      {hint && <span className="text-xs text-[var(--color-fg-muted)]">{hint}</span>}
    </label>
  );
}

export function SaveBar({
  pending,
  status,
  onSave,
  savedMessage = 'Saved — live on the bot.',
  label = 'Save changes',
  errorMessage = 'Could not save.',
}: {
  pending: boolean;
  status: SaveStatus;
  onSave: () => void;
  savedMessage?: string;
  label?: string;
  /** Shown when `status` is 'error'; say what went wrong when you know. */
  errorMessage?: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <button
        type="button"
        onClick={onSave}
        disabled={pending}
        className={buttonClass('primary')}
      >
        {pending ? 'Saving…' : label}
      </button>
      {status === 'saved' && (
        <span className="text-sm text-[var(--color-success)]">{savedMessage}</span>
      )}
      {status === 'error' && (
        <span className="text-sm text-[var(--color-danger)]">{errorMessage}</span>
      )}
    </div>
  );
}
