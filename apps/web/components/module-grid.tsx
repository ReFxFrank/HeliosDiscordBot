'use client';

import { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { ToggleLeft, ToggleRight } from 'lucide-react';
import { MODULE_META, groupedModuleMeta, type ModuleCategory } from '../lib/modules';
import { setAllModulesEnabled } from '../lib/config-actions';
import { cn } from '../lib/utils';
import { ModuleCard } from './module-card';
import { buttonClass } from './ui/button';
import { EmptyState } from './ui/empty-state';

type Filter = 'all' | ModuleCategory;

const TABS: { key: Filter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'core', label: 'Core' },
  { key: 'utility', label: 'Utility' },
];

function countFor(key: Filter): number {
  return key === 'all' ? MODULE_META.length : MODULE_META.filter((m) => m.category === key).length;
}

export function ModuleGrid({
  guildId,
  enabled,
  disabledModules = [],
}: {
  guildId: string;
  /** module key -> enabled. Plain object so it serializes across the server boundary. */
  enabled: Record<string, boolean>;
  /** Modules the owner has globally disabled — hidden from the grid entirely. */
  disabledModules?: string[];
}) {
  const [filter, setFilter] = useState<Filter>('all');
  const [bulkPending, startBulk] = useTransition();
  const router = useRouter();

  function bulkToggle(nextEnabled: boolean): void {
    if (
      !nextEnabled &&
      !window.confirm('Turn off ALL modules for this server? Their settings are kept.')
    ) {
      return;
    }
    startBulk(async () => {
      // Idempotent server-side: already-matching modules are skipped and
      // globally-disabled modules are untouched.
      await setAllModulesEnabled(guildId, nextEnabled).catch(() => undefined);
      router.refresh(); // reflect every card's new state without a manual refresh
    });
  }

  // Cards render grouped MEE6-style: for each group, its cards under a heading.
  // The active filter narrows each group's cards; empty groups drop out. Modules
  // the owner globally disabled are hidden, so users never see or reach them.
  const groups = useMemo(() => {
    const off = new Set(disabledModules);
    return (
      groupedModuleMeta()
        // The Twitch bot is switched on from its own Overview page.
        .filter((entry) => entry.group !== 'Twitch')
        .map((entry) => ({
          ...entry,
          modules: entry.modules.filter(
            (m) => !off.has(m.module) && (filter === 'all' || m.category === filter),
          ),
        }))
        .filter((entry) => entry.modules.length > 0)
    );
  }, [filter, disabledModules]);

  return (
    <section className="flex flex-col gap-6" aria-label="Modules">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h2 className="text-base font-semibold text-[var(--color-fg)]">Modules</h2>
          <div
            className="flex gap-0.5 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface-sunken)] p-0.5"
            role="group"
            aria-label="Filter modules"
          >
            {TABS.map((t) => {
              const active = filter === t.key;
              return (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setFilter(t.key)}
                  aria-pressed={active}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-sm font-medium transition-colors',
                    active
                      ? 'bg-[var(--color-surface-raised)] text-[var(--color-fg)] inset-ring inset-ring-[var(--color-line)]'
                      : 'text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]',
                  )}
                >
                  {t.label}
                  <span
                    className={cn(
                      'text-xs tabular-nums',
                      active ? 'text-[var(--color-fg-muted)]' : 'text-[var(--color-fg-subtle)]',
                    )}
                  >
                    {countFor(t.key)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => bulkToggle(true)}
            disabled={bulkPending}
            className={buttonClass('secondary', 'sm')}
          >
            <ToggleRight className="h-4 w-4" /> Enable all
          </button>
          <button
            type="button"
            onClick={() => bulkToggle(false)}
            disabled={bulkPending}
            className={buttonClass('ghost', 'sm')}
          >
            <ToggleLeft className="h-4 w-4" /> Disable all
          </button>
        </div>
      </div>

      {groups.map(({ group, modules }) => (
        <div key={group} className="flex flex-col gap-3">
          <h3 className="flex items-center gap-2 text-sm font-medium text-[var(--color-fg-secondary)]">
            {group}
            <span className="text-xs tabular-nums text-[var(--color-fg-subtle)]">{modules.length}</span>
          </h3>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
            {modules.map((meta) => (
              <ModuleCard
                key={meta.module}
                guildId={guildId}
                meta={meta}
                enabled={enabled[meta.module] ?? false}
              />
            ))}
          </div>
        </div>
      ))}

      {groups.length === 0 && (
        <EmptyState
          bordered
          title="No modules in this view"
          description="Try another filter to see the rest."
        />
      )}
    </section>
  );
}
