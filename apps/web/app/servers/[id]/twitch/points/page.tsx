import Link from 'next/link';
import { headers } from 'next/headers';
import type { ReactNode } from 'react';
import { prisma } from '@refx/database';
import { publicPagePath } from '@refx/shared';
import { linkHome } from '../../../../../lib/public-pages';
import { loadTwitchPage } from '../../../../../lib/twitch-page';
import { PointsEditor } from '../../../../../components/twitch/points-editor';
import { PageHeader } from '../../../../../components/twitch/ui';
import { GlassCard } from '../../../../../components/ui/glass-card';
import { dashboardHref } from '../../../../../lib/dashboard-paths';

export const dynamic = 'force-dynamic';

function Stat({ label, value, sub }: { label: string; value: string; sub?: ReactNode }) {
  return (
    <GlassCard className="flex flex-col gap-0.5 p-4">
      <span className="text-xs text-[var(--color-fg-muted)]">{label}</span>
      <span className="text-2xl font-semibold tabular-nums text-[var(--color-fg)]">{value}</span>
      {sub && <span className="text-xs text-[var(--color-fg-muted)]">{sub}</span>}
    </GlassCard>
  );
}

export default async function TwitchPointsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { config } = await loadTwitchPage(id);
  const [totals] = await prisma.$queryRaw<{ viewers: number; points: number; watch: number }[]>`
    SELECT COUNT(*)::int AS viewers,
           COALESCE(SUM("points"), 0)::float8 AS points,
           COALESCE(SUM("watchSeconds"), 0)::float8 AS watch
    FROM "TwitchViewer" WHERE "guildId" = ${id}`;
  const host = (await headers()).get('host') ?? '';
  const base = (process.env.AUTH_URL ?? `https://${host}`).replace(/\/+$/, '');
  const fmt = (n: number) => n.toLocaleString('en-US');
  const currency = config.points.name;

  return (
    <div className="flex flex-col gap-5">
      <PageHeader title="Points">
        StreamElements-style loyalty points: viewers earn {currency} for watching and chatting, then
        spend them on mini-games and raffles. The commands (!points, !gamble, !heist…) are listed on{' '}
        <Link
          href={dashboardHref(id, '/twitch/defaults')}
          className="text-[var(--color-fg-secondary)] underline-offset-2 hover:underline"
        >
          Default Commands
        </Link>
        , where each can be turned off or given a different permission.
      </PageHeader>
      <div className="grid gap-3 sm:grid-cols-3">
        <Stat
          label="Viewers tracked"
          value={fmt(totals?.viewers ?? 0)}
          sub={
            <Link
              href={dashboardHref(id, '/twitch/points/viewers')}
              className="text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]"
            >
              See the leaderboard →
            </Link>
          }
        />
        <Stat label={`Total ${currency} held`} value={fmt(totals?.points ?? 0)} />
        <Stat
          label="Total watch time"
          value={`${fmt(Math.floor((totals?.watch ?? 0) / 3600))}h`}
          sub="Counted while live"
        />
      </div>
      <PointsEditor
        guildId={id}
        config={config}
        leaderboardUrl={`${base}${publicPagePath('leaderboard', id, config.channel ?? '', await linkHome(id))}`}
      />
    </div>
  );
}
