import Link from 'next/link';
import { prisma } from '@refx/database';
import { loadTwitchPage } from '../../../../../lib/twitch-page';
import { PageHeader } from '../../../../../components/twitch/ui';
import { GlassCard } from '../../../../../components/ui/glass-card';
import { EmptyState } from '../../../../../components/ui/empty-state';
import { dashboardHref } from '../../../../../lib/dashboard-paths';

export const dynamic = 'force-dynamic';

const KINDS: Record<string, string> = {
  all: 'Everything',
  filter: 'Spam filters',
  blocked_term: 'Blocked terms',
  nuke: 'Nukes',
  rollback: 'Undos',
  command: 'Commands',
  quote: 'Quotes',
  points: 'Points',
  tts: 'Text to speech',
  reward: 'Rewards',
  deck: 'Frog Deck',
  dashboard: 'Dashboard changes',
};

export default async function TwitchLogsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ kind?: string }>;
}) {
  const { id } = await params;
  const { kind = 'all' } = await searchParams;
  await loadTwitchPage(id);

  const rows =
    kind === 'dashboard'
      ? (
          await prisma.dashboardAuditLog.findMany({
            where: { guildId: id, module: 'TWITCH_CHAT' },
            orderBy: { createdAt: 'desc' },
            take: 200,
          })
        ).map((row) => ({
          id: row.id,
          createdAt: row.createdAt,
          kind: 'dashboard',
          action: row.action,
          // A Frog Deck device's stream presses are audited as "device:<id>".
          who: row.userId.startsWith('device:')
            ? 'Frog Deck device'
            : `Discord user ${row.userId}`,
          detail: row.action.replace(/^twitch\./, '').replace(/\./g, ' '),
        }))
      : (
          await prisma.twitchModLog.findMany({
            where: { guildId: id, ...(kind !== 'all' && KINDS[kind] ? { kind } : {}) },
            orderBy: { createdAt: 'desc' },
            take: 200,
          })
        ).map((row) => ({
          id: row.id,
          createdAt: row.createdAt,
          kind: row.kind,
          action: row.action,
          who: [
            row.userLogin,
            row.actor && row.actor !== 'bot'
              ? `by ${
                  row.actor.startsWith('dashboard:')
                    ? 'dashboard'
                    : row.actor.startsWith('modpage:')
                      ? `${row.actor.slice('modpage:'.length)} (mod page)`
                      : row.actor.startsWith('device:')
                        ? `${row.actor.slice('device:'.length)} (Frog Deck device)`
                        : row.actor
                }`
              : '',
          ]
            .filter(Boolean)
            .join(' '),
          detail: row.detail,
        }));

  return (
    <div className="flex flex-col gap-5">
      <PageHeader title="Logs">
        What the bot did in chat over the last 30 days, and who changed its settings.
      </PageHeader>
      <div className="flex flex-wrap gap-1.5">
        {Object.entries(KINDS).map(([key, label]) => (
          <Link
            prefetch={false}
            key={key}
            href={dashboardHref(id, `/twitch/logs${key === 'all' ? '' : `?kind=${key}`}`)}
            className={`rounded-full border px-3 py-1 text-xs ${kind === key ? 'border-[var(--color-accent-line)] bg-[var(--color-accent-soft)] text-[var(--color-accent)]' : 'border-[var(--color-line)] text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]'}`}
          >
            {label}
          </Link>
        ))}
      </div>
      <GlassCard className="overflow-x-auto p-0">
        <table className="w-full text-left text-sm">
          <thead className="text-xs text-[var(--color-fg-muted)]">
            <tr>
              <th className="px-4 py-2 font-medium">When</th>
              <th className="px-4 py-2 font-medium">What</th>
              <th className="px-4 py-2 font-medium">Who</th>
              <th className="px-4 py-2 font-medium">Details</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={4}>
                  <EmptyState title="Nothing logged yet." />
                </td>
              </tr>
            )}
            {rows.map((row) => (
              <tr key={row.id} className="border-t border-[var(--color-line-soft)] align-top">
                <td className="whitespace-nowrap px-4 py-2 text-xs text-[var(--color-fg-muted)]">
                  {row.createdAt.toLocaleString('en-US', { timeZone: 'UTC' })} UTC
                </td>
                <td className="whitespace-nowrap px-4 py-2 text-[var(--color-fg-secondary)]">
                  {KINDS[row.kind] ?? row.kind}{' '}
                  <span className="text-xs text-[var(--color-fg-muted)]">{row.action}</span>
                </td>
                <td className="px-4 py-2 font-mono text-xs text-[var(--color-fg-secondary)]">{row.who}</td>
                <td className="px-4 py-2 text-[var(--color-fg-secondary)]">{row.detail}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </GlassCard>
    </div>
  );
}
