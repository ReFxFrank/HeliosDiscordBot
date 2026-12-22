import type { ReactNode } from 'react';
import { Art } from '../pond/art';
import { buttonClass } from './button';

/**
 * Text inputs, selects and textareas (n-input in pond.css): a sunken well that
 * turns green with a soft ring on focus. Utilities after it win.
 */
export const inputClass = 'n-input min-h-0 disabled:cursor-not-allowed disabled:opacity-60';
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

/** Holds a long page's save bar at the bottom of the window, a frog looking over it. */
export function SaveDock({ children }: { children: ReactNode }) {
  return (
    <div className="n-save">
      <Art n="peek" wear="glasses" w={74} />
      {children}
    </div>
  );
}

export function SaveBar({
  pending,
  status,
  unsaved = false,
  onSave,
  savedMessage = 'Saved — live on the bot.',
  label = 'Save changes',
  errorMessage = 'Could not save.',
}: {
  pending: boolean;
  status: SaveStatus;
  /** The page has changes the server doesn’t (see useUnsaved). */
  unsaved?: boolean;
  onSave: () => void;
  savedMessage?: string;
  label?: string;
  /** Shown when `status` is 'error'; say what went wrong when you know. */
  errorMessage?: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <button type="button" onClick={onSave} disabled={pending} className={buttonClass('primary')}>
        {pending ? 'Saving…' : label}
      </button>
      {unsaved && !pending && status !== 'error' && (
        <span className="text-sm text-[var(--color-warning)]">Not saved yet.</span>
      )}
      {status === 'saved' && !unsaved && (
        <span role="status" data-in="pop" className="n-badge is-good min-h-[30px] px-3 text-sm">
          {savedMessage}
        </span>
      )}
      {status === 'error' && (
        <span role="alert" className="text-sm text-[#ff9191]">
          {errorMessage}
        </span>
      )}
    </div>
  );
}
