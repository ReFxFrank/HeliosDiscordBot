'use client';

import { useEffect, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import type { Module } from '@refx/shared';
import { setModuleEnabled } from '../lib/config-actions';
import { Switch } from './ui/switch';

export function ModuleToggle({
  guildId,
  module,
  initialEnabled,
  label,
}: {
  guildId: string;
  module: Module;
  initialEnabled: boolean;
  label: string;
}) {
  const [enabled, setEnabled] = useState(initialEnabled);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const router = useRouter();

  // Server-driven changes must win over the optimistic local state — e.g. the
  // bulk enable/disable-all buttons revalidating the page.
  useEffect(() => {
    setEnabled(initialEnabled);
  }, [initialEnabled]);

  // A refusal stays readable for a while, then gets out of the way.
  useEffect(() => {
    if (!error) return;
    const timer = setTimeout(() => setError(null), 10_000);
    return () => clearTimeout(timer);
  }, [error]);

  function toggle(next: boolean): void {
    setEnabled(next); // optimistic
    setError(null);
    startTransition(async () => {
      try {
        const result = await setModuleEnabled(guildId, module, next);
        if (!result.ok) {
          setEnabled(!next); // refused: put it back and say why
          setError(result.error ?? 'That couldn’t be changed.');
          return;
        }
        // Re-fetch the server tree so the status chip, "Modules on" stat, and
        // any Configure links reflect the change without a manual refresh.
        router.refresh();
      } catch {
        setEnabled(!next); // revert on failure
        setError('That couldn’t be changed. Try again.');
      }
    });
  }

  return (
    <div className="relative">
      <Switch checked={enabled} disabled={pending} onChange={toggle} label={`Toggle ${label}`} />
      {error && (
        <p
          role="alert"
          className="absolute right-0 top-8 z-20 w-64 max-w-[70vw] rounded-lg border border-[var(--color-danger)]/40 bg-[var(--color-base-elevated)] px-3 py-2 text-xs text-[var(--color-fg-secondary)] shadow-[0_12px_32px_-12px_rgb(0_0_0/0.8)]"
        >
          {error}
        </p>
      )}
    </div>
  );
}
