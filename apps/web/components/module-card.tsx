import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import type { ModuleMeta } from '../lib/modules';
import { cn } from '../lib/utils';
import { ModuleToggle } from './module-toggle';
import { useDashboardPath } from './dashboard-links';

/**
 * One module on the Overview grid: icon, name, two lines of description, the
 * on/off switch, and a footer with its state and the Configure link. The
 * icon tile turns green when the module is on, so the grid reads at a glance.
 */
export function ModuleCard({
  guildId,
  meta,
  enabled,
}: {
  guildId: string;
  meta: ModuleMeta;
  enabled: boolean;
}) {
  const Icon = meta.icon;
  const dash = useDashboardPath();

  return (
    <div className="card group flex flex-col rounded-2xl transition-colors hover:border-[var(--color-line-strong)]">
      <div className="flex flex-1 flex-col gap-3 p-4">
        <div className="flex items-start justify-between gap-3">
          <span
            className={cn(
              'grid h-9 w-9 shrink-0 place-items-center rounded-lg transition-colors',
              enabled
                ? 'bg-[var(--color-accent-soft)] text-[var(--color-accent)] inset-ring inset-ring-[var(--color-accent-line)]'
                : 'bg-[var(--color-surface-raised)] text-[var(--color-fg-subtle)] inset-ring inset-ring-[var(--color-line)]',
            )}
          >
            <Icon className="h-[18px] w-[18px]" />
          </span>

          <ModuleToggle
            guildId={guildId}
            module={meta.module}
            initialEnabled={enabled}
            label={meta.name}
          />
        </div>

        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-[var(--color-fg)]">{meta.name}</h3>
          <p className="mt-1 line-clamp-2 text-sm text-[var(--color-fg-muted)]">
            {meta.description}
          </p>
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-[var(--color-line-soft)] px-4 py-2.5">
        <StatusChip on={enabled} />

        {meta.configSlug ? (
          <Link
            prefetch={false}
            href={dash(guildId, `/${meta.configSlug}`)}
            className="inline-flex items-center gap-1 rounded-md text-xs font-medium text-[var(--color-fg-muted)] transition-colors hover:text-[var(--color-accent)]"
          >
            Configure
            <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
          </Link>
        ) : (
          <span />
        )}
      </div>
    </div>
  );
}

function StatusChip({ on }: { on: boolean }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 text-xs font-medium',
        on ? 'text-[var(--color-accent)]' : 'text-[var(--color-fg-subtle)]',
      )}
    >
      <span
        aria-hidden
        className={cn(
          'h-1.5 w-1.5 rounded-full',
          on ? 'bg-[var(--color-accent)]' : 'bg-[var(--color-fg-faint)]',
        )}
      />
      {on ? 'Active' : 'Off'}
    </span>
  );
}
