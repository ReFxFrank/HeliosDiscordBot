import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { DashboardLinksProvider } from '../../../components/dashboard-links';
import { DashboardShell } from '../../../components/dashboard-shell';
import { MinecraftControl } from '../../../components/minecraft-control/control';
import { PageHeader } from '../../../components/ui/page-header';
import {
  MC_ACTIONS,
  type McHistoryItem,
  type McServer,
  type McSnapshot,
  type McView,
} from '../../../lib/minecraft-control';

/**
 * DEV ONLY: the dashboard's Minecraft server page with made-up data, so its
 * look can be checked without a game server, a database or Redis. The same
 * gate as /dev-preview. Options:
 * ?state=normal|empty|starting|countdown|offline|never|manager. Nothing is sent.
 */
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Minecraft server preview' };

const GUILD_ID = '100000000000000001';
const MINUTE = 60_000;
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const PLAYERS = [
  { uuid: '069a79f4-44e9-4726-a5be-fca90e38aaf5', name: 'Notch' },
  { uuid: '853c80ef-3c37-49fd-aa49-938b674adae6', name: 'jeb_' },
  { uuid: '61699b2e-d327-4a01-9f1e-0ea8c3f06bc6', name: 'Dinnerbone' },
];

const STATES = ['normal', 'empty', 'starting', 'countdown', 'offline', 'never', 'manager'] as const;
type State = (typeof STATES)[number];

function sample(state: State, now: number): McView {
  if (state === 'never') {
    return {
      now,
      link: 'never',
      lastSeenAt: null,
      publicStatus: null,
      snapshot: null,
      history: [],
    };
  }
  const starting = state === 'starting';
  const server: McServer = {
    state: starting ? 'starting' : 'running',
    stateSince: now - 190 * MINUTE,
    tps: starting ? null : 20,
    mspt: starting ? null : 11.4,
    maxPlayers: 20,
    players: starting || state === 'empty' ? [] : PLAYERS,
    memoryGb: starting ? null : 14.2,
    diskFreeGb: 706,
    lastBackup: { at: now - 185 * MINUTE, ok: true, sizeMb: 2900 },
  };
  const snapshot: McSnapshot = {
    at: state === 'offline' ? now - 6 * MINUTE : now - 1_000,
    capabilities: [...MC_ACTIONS],
    server,
    job: starting
      ? { commandId: id(1), action: 'restart', step: 'starting', endsInMs: null }
      : state === 'countdown'
        ? { commandId: id(1), action: 'restart', step: 'countdown', endsInMs: 222_000 }
        : null,
  };
  const past: McHistoryItem[] = [
    {
      id: id(2),
      action: 'kick',
      args: { uuid: PLAYERS[0]!.uuid, name: 'Notch', reason: 'Please take a break.' },
      by: 'Frank',
      status: 'done',
      message: 'Kicked Notch.',
      at: now - 42 * MINUTE,
    },
    {
      id: id(3),
      action: 'announce',
      args: { text: 'Stream starts in ten minutes!' },
      by: 'thesleepyfroggo',
      status: 'done',
      message: null,
      at: now - 95 * MINUTE,
    },
    {
      id: id(4),
      action: 'backup',
      args: {},
      by: 'thesleepyfroggo',
      status: 'done',
      message: 'Backup complete, 2.9 GB.',
      at: now - 190 * MINUTE,
    },
    {
      id: id(5),
      action: 'stop',
      args: { delayMinutes: 10, playersOk: false, stateSince: 1 },
      by: 'Frank',
      status: 'refused',
      message: 'Cancelled by Frank.',
      at: now - 26 * 60 * MINUTE,
    },
    {
      id: id(6),
      action: 'mute',
      args: { uuid: PLAYERS[1]!.uuid, name: 'jeb_', minutes: 60 },
      by: 'Moss',
      status: 'unknown',
      message: null,
      at: now - 49 * 60 * MINUTE,
    },
    {
      id: id(7),
      action: 'announce',
      args: { text: 'Back in five.' },
      by: 'Moss',
      status: 'expired',
      message: null,
      at: now - 50 * 60 * MINUTE,
    },
  ];
  const restart: McHistoryItem = {
    id: id(1),
    action: 'restart',
    args: { delayMinutes: 5, playersOk: true, stateSince: 1 },
    by: 'Frank',
    status: 'running',
    message: null,
    at: now - 80_000,
  };
  return {
    now,
    link: state === 'offline' ? 'offline' : 'live',
    lastSeenAt: snapshot.at,
    publicStatus: state === 'offline' ? 'online' : null,
    snapshot,
    history: state === 'empty' ? [] : snapshot.job ? [restart, ...past] : past,
  };
}

export default async function MinecraftDashboardPreview({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (process.env.DASHBOARD_PREVIEW !== '1' || process.env.NODE_ENV === 'production') notFound();
  const query = await searchParams;
  const state = STATES.find((name) => name === query.state) ?? 'normal';

  return (
    <DashboardLinksProvider homeGuildId={GUILD_ID}>
      <DashboardShell
        guildId={GUILD_ID}
        current={{ name: 'Ribbit Retreat', icon: null }}
        guilds={[{ id: GUILD_ID, name: 'Ribbit Retreat', icon: null }]}
        globallyOff={new Set()}
        mode="discord"
        activeHref={`/servers/${GUILD_ID}/minecraft`}
        user={{ name: state === 'manager' ? 'Moss' : 'Frank', image: null }}
        status={{
          chat: { on: true },
          live: false,
          liveSince: null,
          obs: { on: false, text: 'OBS is closed' },
          vts: { on: false, text: 'VTube Studio is closed' },
          waiting: { tts: 0, orders: 0 },
        }}
      >
        <div className="flex flex-col gap-6">
          <PageHeader
            title="Minecraft server"
            description="Who is playing, how the server is doing, and what to do about it."
          />
          <MinecraftControl
            key={state}
            guildId={GUILD_ID}
            admin={state !== 'manager'}
            view={sample(state, Date.now())}
            demo
          />
        </div>
      </DashboardShell>
    </DashboardLinksProvider>
  );
}
