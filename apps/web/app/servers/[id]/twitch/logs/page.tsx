import { prisma } from '@refx/database';
import { loadTwitchPage } from '../../../../../lib/twitch-page';
import { PageHeader } from '../../../../../components/twitch/ui';
import { LogsView } from '../../../../../components/twitch/logs-view';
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
  frog: 'Frogs',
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
          who: row.userId.startsWith('device:') ? 'Frog Deck device' : `Discord user ${row.userId}`,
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
    <div className="flex flex-col gap-6">
      <PageHeader title="Logs">
        What the bot did in chat over the last 30 days, and who changed its settings.
      </PageHeader>
      <LogsView
        kinds={KINDS}
        kind={kind}
        rows={rows}
        hrefs={Object.fromEntries(
          Object.keys(KINDS).map((key) => [
            key,
            dashboardHref(id, `/twitch/logs${key === 'all' ? '' : `?kind=${key}`}`),
          ]),
        )}
      />
    </div>
  );
}
