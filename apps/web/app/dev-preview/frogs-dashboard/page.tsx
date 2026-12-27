import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { twitchChatConfigSchema, type FrogChangeRow } from '@refx/shared';
import { DashboardShell } from '../../../components/dashboard-shell';
import { FrogsEditor } from '../../../components/twitch/frogs-editor';
import { PageHeader } from '../../../components/twitch/ui';
import { frogChangeItem } from '../../../lib/twitch-frogs';

/**
 * DEV ONLY: the dashboard's Frogs page with made-up openings, so its look can
 * be checked without a database. The same gate as /dev-preview. Options:
 * ?off=1 (switched off), ?empty=1 (nothing opened yet), ?points=off,
 * ?clash=1 (a custom command called !frogs), ?overlay=closed|two|unknown.
 * Saving, tests, clearing and giving need a database and Redis.
 */
export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Frogs dashboard preview',
  robots: { index: false },
};

const GUILD_ID = '100000000000000001';

const NOW = Date.now();
const row = (id: number, minutes: number, over: Partial<FrogChangeRow>): FrogChangeRow => ({
  id: `cm000000000000000000000${id}`,
  guildId: GUILD_ID,
  userId: String(1000 + id),
  login: 'lilypadluna',
  displayName: 'LilyPadLuna',
  kind: 'open',
  frogId: 1,
  copiesDelta: 1,
  shiniesDelta: 0,
  copiesAfter: 1,
  shiniesAfter: 0,
  ownedAfter: 8,
  cost: 150,
  streamId: null,
  source: 'chat',
  by: null,
  requestKey: null,
  at: new Date(NOW - minutes * 60_000),
  ...over,
});

const ROWS = [
  row(1, 0, { frogId: 18 }),
  row(2, 2, { displayName: 'カエル', login: 'kaeru', frogId: 12, copiesAfter: 3 }),
  row(3, 4, { frogId: 1, copiesDelta: -4, shiniesDelta: 1, copiesAfter: 0, shiniesAfter: 1 }),
  row(4, 11, {
    displayName: 'xX_TheVeryLongBullfrog_Xx',
    login: 'xx_theverylongbullfrog_xx',
    frogId: 24,
  }),
  row(5, 26, { kind: 'give', cost: 0, frogId: 21, by: 'twitch:42:froggomod', copiesAfter: 2 }),
  row(6, 27, {
    kind: 'remove',
    cost: 0,
    frogId: 7,
    copiesDelta: 4,
    shiniesDelta: -1,
    copiesAfter: 4,
    source: 'dashboard',
    by: 'dashboard:100000000000000002',
  }),
  row(7, 90, { cost: 0, frogId: 16, copiesAfter: 2, displayName: 'PondPal', login: 'pondpal' }),
];

export default async function FrogsDashboardPreview({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (process.env.DASHBOARD_PREVIEW !== '1' || process.env.NODE_ENV === 'production') notFound();
  const query = await searchParams;
  const clash = query.clash === '1';
  // Switched off, the settings may hold a clash; it shows when she turns it on.
  const config = twitchChatConfigSchema.parse({
    channel: 'thesleepyfroggo',
    points: { enabled: query.points !== 'off', name: 'Ribbits' },
    commands: clash ? [{ id: 'c1', name: 'frogs', response: 'ribbit' }] : [],
    frogBox: { enabled: query.off !== '1' && !clash },
  });
  const status =
    query.overlay === 'unknown'
      ? null
      : query.overlay === 'closed'
        ? { open: false, copies: 0 }
        : { open: true, copies: query.overlay === 'two' ? 2 : 1 };

  return (
    <DashboardShell
      guildId={GUILD_ID}
      current={{ name: 'Ribbit Retreat', icon: null }}
      guilds={[{ id: GUILD_ID, name: 'Ribbit Retreat', icon: null }]}
      globallyOff={new Set()}
      mode="twitch"
      activeHref={`/servers/${GUILD_ID}/twitch/frogs`}
    >
      <div className="flex flex-col gap-6">
        <PageHeader title="Frogs">
          Viewers spend Ribbits on a mystery box, it opens on stream, and the frog inside joins
          their collection for good.
        </PageHeader>
        <FrogsEditor
          guildId={GUILD_ID}
          config={config}
          moduleEnabled
          overlayUrl={`http://localhost:3107/overlay/frogs/${GUILD_ID}-previewpreviewpreviewpreviewprev`}
          status={status}
          recent={query.empty === '1' ? [] : ROWS.map((entry) => frogChangeItem(entry, NOW))}
        />
      </div>
    </DashboardShell>
  );
}
