import { BRAND } from '@refx/shared';
import { ModuleGrid } from './module-grid';
import { QuickSetup } from './quick-setup';
import { Card } from './ui/glass-card';
import { Badge, type BadgeTone } from './ui/badge';
import { EmptyState } from './ui/empty-state';
import { PageHeader } from './ui/page-header';
import './discord/overview.css';

export interface OverviewCase {
  caseNumber: number;
  type: string;
  targetId: string;
  createdAt: Date;
}

function caseTone(type: string): BadgeTone {
  if (/BAN|KICK/.test(type) && !type.startsWith('UN')) return 'danger';
  if (/WARN/.test(type)) return 'warning';
  if (/TIMEOUT|MUTE/.test(type)) return 'info';
  return 'neutral';
}

const day = (date: Date): string =>
  date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });

/**
 * The server Overview: the name and its three numbers, the pond of modules, the
 * first-run quick setup and recent moderation. Presentation only; the page loads
 * the data (the dev preview passes mock data).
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
  return (
    <div className="pg-server flex flex-col gap-6">
      <PageHeader
        title={guildName ?? guildId}
        description={`Everything ${BRAND.name} does for your Discord. Open leaves are on, folded ones are off.`}
        actions={
          <dl className="facts" aria-label="At a glance">
            <div>
              <dt>members</dt>
              <dd>{memberCount.toLocaleString()}</dd>
            </div>
            <div>
              <dt>modules on</dt>
              <dd
                role="meter"
                aria-label="Modules turned on"
                aria-valuemin={0}
                aria-valuemax={moduleTotal}
                aria-valuenow={enabledCount}
              >
                {enabledCount} <i>of {moduleTotal}</i>
              </dd>
            </div>
            <div>
              <dt>moderation cases</dt>
              <dd>{caseCount.toLocaleString()}</dd>
            </div>
          </dl>
        }
      />

      <ModuleGrid guildId={guildId} enabled={enabled} disabledModules={disabledModules} />

      <div className={showQuickSetup ? 'low two' : 'low'}>
        {showQuickSetup && (
          <QuickSetup guildId={guildId} guildName={guildName ?? 'your server'} enabled={enabled} />
        )}

        <Card className="overflow-hidden">
          <section aria-labelledby="recent-mod">
            <div className="n-card-h">
              <h2 id="recent-mod" className="n-h2">
                Recent moderation
              </h2>
              {caseCount > 0 && (
                <span className="n-hint">
                  Latest {recentCases.length} of {caseCount.toLocaleString()}
                </span>
              )}
            </div>
            {recentCases.length === 0 ? (
              <EmptyState
                title="All quiet on the pond"
                description="No moderation cases yet. Warnings, timeouts and bans will show up here."
              />
            ) : (
              <ul className="cases">
                {recentCases.map((c) => (
                  <li key={c.caseNumber}>
                    <span className="no">#{c.caseNumber}</span>
                    <Badge tone={caseTone(c.type)}>{c.type}</Badge>
                    <span className="who">{c.targetId}</span>
                    <time dateTime={c.createdAt.toISOString()}>{day(c.createdAt)}</time>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </Card>
      </div>
    </div>
  );
}
