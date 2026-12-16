import type { ReactNode } from 'react';
import { Blocks, Gavel, Users } from 'lucide-react';
import { BRAND } from '@refx/shared';
import { ModuleGrid } from './module-grid';
import { QuickSetup } from './quick-setup';
import { Card } from './ui/glass-card';
import { Badge } from './ui/badge';
import { EmptyState } from './ui/empty-state';
import { PageHeader } from './ui/page-header';

export interface OverviewCase {
  caseNumber: number;
  type: string;
  targetId: string;
  createdAt: Date;
}

/**
 * The server Overview: header, stat tiles, the first-run quick setup, the
 * module grid and recent moderation. Presentation only; the page loads the
 * data (the dev preview passes mock data).
 */
export function OverviewView({
  guildId,
  guildName,
  memberCount,
  enabled,
  disabledModules,
  enabledCount,
  moduleTotal,
  caseCount,
  recentCases,
  showQuickSetup,
}: {
  guildId: string;
  /** The stored name; null falls back to the id (title) or "your server". */
  guildName: string | null;
  memberCount: number;
  /** module key -> enabled (plain object: it crosses into the client grid). */
  enabled: Record<string, boolean>;
  disabledModules: string[];
  enabledCount: number;
  moduleTotal: number;
  caseCount: number;
  recentCases: OverviewCase[];
  showQuickSetup: boolean;
}) {
  const share = moduleTotal > 0 ? Math.min(1, enabledCount / moduleTotal) : 0;

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        eyebrow="Overview"
        title={guildName ?? guildId}
        description={`Everything ${BRAND.name} does for ${BRAND.community}, in one place.`}
        motif
      />

      <section aria-label="At a glance" className="grid gap-4 sm:grid-cols-3">
        <StatTile icon={<Users className="h-4 w-4" />} label="Members">
          {memberCount.toLocaleString()}
        </StatTile>
        <StatTile
          icon={<Blocks className="h-4 w-4" />}
          label="Modules on"
          footer={
            <div
              className="h-1 w-full overflow-hidden rounded-full bg-[var(--color-surface-raised)]"
              role="meter"
              aria-label="Modules turned on"
              aria-valuemin={0}
              aria-valuemax={moduleTotal}
              aria-valuenow={enabledCount}
            >
              <div
                className="h-full rounded-full bg-[var(--color-accent)]"
                style={{ width: `${Math.round(share * 100)}%` }}
              />
            </div>
          }
        >
          {enabledCount}
          <span className="ml-1 text-base font-medium text-[var(--color-fg-subtle)]">
            / {moduleTotal}
          </span>
        </StatTile>
        <StatTile icon={<Gavel className="h-4 w-4" />} label="Moderation cases">
          {caseCount.toLocaleString()}
        </StatTile>
      </section>

      {showQuickSetup && <QuickSetup guildId={guildId} guildName={guildName ?? 'your server'} />}

      <ModuleGrid guildId={guildId} enabled={enabled} disabledModules={disabledModules} />

      <section className="flex flex-col gap-3">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-base font-semibold text-[var(--color-fg)]">Recent moderation</h2>
          {caseCount > 0 && (
            <span className="text-xs text-[var(--color-fg-subtle)]">
              Latest {recentCases.length} of {caseCount.toLocaleString()}
            </span>
          )}
        </div>
        <Card className="overflow-hidden">
          {recentCases.length === 0 ? (
            <EmptyState
              title="All quiet on the pond"
              description="No moderation cases yet. Warnings, timeouts and bans will show up here."
            />
          ) : (
            <ul className="divide-y divide-[var(--color-line-soft)]">
              {recentCases.map((c) => (
                <li
                  key={c.caseNumber}
                  className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-sm"
                >
                  <span className="w-12 font-mono text-[var(--color-fg-subtle)]">
                    #{c.caseNumber}
                  </span>
                  <Badge>{c.type}</Badge>
                  <span className="min-w-0 truncate font-mono text-[var(--color-fg-secondary)]">
                    {c.targetId}
                  </span>
                  <time
                    dateTime={c.createdAt.toISOString()}
                    className="ml-auto text-xs tabular-nums text-[var(--color-fg-subtle)]"
                  >
                    {c.createdAt.toISOString().slice(0, 10)}
                  </time>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </section>
    </div>
  );
}

function StatTile({
  icon,
  label,
  footer,
  children,
}: {
  icon: ReactNode;
  label: string;
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Card className="flex flex-col gap-3 p-5">
      <div className="flex items-center gap-2.5 text-sm text-[var(--color-fg-muted)]">
        <span className="grid h-7 w-7 place-items-center rounded-md bg-[var(--color-surface-raised)] text-[var(--color-fg-secondary)]">
          {icon}
        </span>
        {label}
      </div>
      <p className="text-3xl font-semibold tracking-tight tabular-nums text-[var(--color-fg)]">
        {children}
      </p>
      {footer}
    </Card>
  );
}
