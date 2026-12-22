import Link from 'next/link';
import { prisma } from '@refx/database';
import { guardGuildAccess } from '../../../../lib/auth-guards';
import { getGuildEntities } from '../../../../lib/discord-guild';
import { compactNumber, fetchGuildInsights, parseRange } from '../../../../lib/insights';
import { EmptyState } from '../../../../components/ui/empty-state';
import { PageHeader } from '../../../../components/ui/page-header';
import { GlassCard } from '../../../../components/ui/glass-card';
import { InsightsView } from '../../../../components/insights/insights-view';
import { memberAvatarUrl } from '../../../../components/leaderboard-list';
import { dashboardHref } from '../../../../lib/dashboard-paths';

export const dynamic = 'force-dynamic';

const RANGES = [7, 30, 90] as const;

export default async function InsightsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ range?: string }>;
}) {
  const { id } = await params;
  await guardGuildAccess(id);
  const range = parseRange((await searchParams).range);

  const [insights, topMembers, entities] = await Promise.all([
    fetchGuildInsights(id, range),
    prisma.userLevel.findMany({
      where: { guildId: id },
      orderBy: { messages: 'desc' },
      take: 8,
    }),
    getGuildEntities(id).catch(() => ({ roles: [], channels: [] })),
  ]);

  const channelName = new Map(entities.channels.map((c) => [c.id, c.name]));
  const maxChannel = insights.topChannels[0]?.count ?? 0;

  return (
    <div className="pg-insights flex flex-col gap-6">
      <PageHeader
        title="Insights"
        description="Who came, who went, and how chatty the server has been."
        actions={
          /* One filter row scoping everything below it. */
          <nav className="n-seg" aria-label="Range">
            {RANGES.map((preset) => (
              <Link
                key={preset}
                prefetch={false}
                href={dashboardHref(id, `/insights?range=${preset}`)}
                aria-current={preset === range ? 'page' : undefined}
              >
                {preset} days
              </Link>
            ))}
          </nav>
        }
      />
      {insights.empty ? (
        <GlassCard>
          <EmptyState
            title="No activity recorded yet"
            description="Insights start collecting once the bot sees messages and joins. Check back tomorrow."
          />
        </GlassCard>
      ) : (
        <>
          <InsightsView
            key={range}
            days={insights.days}
            range={range}
            totals={insights.totals}
            previousMessages={insights.prevTotals.messages}
          />

          <div className="tops">
            <GlassCard className="pb-3">
              <div className="n-card-h" style={{ border: 0 }}>
                <h2 className="n-h3">Top channels</h2>
                <span className="n-hint">Last {range} days</span>
              </div>
              {insights.topChannels.length === 0 ? (
                <EmptyState art="pad" compact title="No messages counted yet" />
              ) : (
                insights.topChannels.map((channel) => (
                  <div key={channel.channelId} className="rank">
                    <span className="who">
                      #{channelName.get(channel.channelId) ?? channel.channelId}
                    </span>
                    <span className="meter">
                      <i
                        style={{
                          width: `${maxChannel > 0 ? Math.max(3, (channel.count / maxChannel) * 100) : 0}%`,
                        }}
                      />
                    </span>
                    <span className="n">{compactNumber(channel.count)}</span>
                  </div>
                ))
              )}
            </GlassCard>

            {/* All-time, from leveling's message counters. */}
            <GlassCard className="pb-3">
              <div className="n-card-h" style={{ border: 0 }}>
                <h2 className="n-h3">Top members</h2>
                <span className="n-hint">All time, messages</span>
              </div>
              {topMembers.length === 0 ? (
                <EmptyState
                  art="pad"
                  compact
                  title="Fills up as members chat"
                  description="Tracked by the Levels module."
                />
              ) : (
                topMembers.map((member, index) => (
                  <div key={member.userId} className="rank">
                    <span className="text-[13px] text-[var(--color-fg-subtle)] tabular-nums">
                      {index + 1}
                    </span>
                    {/* Discord CDN avatar; plain img matches leaderboard-list. */}
                    <img
                      src={memberAvatarUrl(member.userId, member.avatar)}
                      alt=""
                      className="h-7 w-7 shrink-0 rounded-full"
                    />
                    <span className="who">{member.username ?? member.userId}</span>
                    <span className="n">{compactNumber(member.messages)}</span>
                  </div>
                ))
              )}
            </GlassCard>
          </div>
        </>
      )}
    </div>
  );
}
