import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { DashboardLinksProvider } from '../../../components/dashboard-links';
import { DashboardShell } from '../../../components/dashboard-shell';
import { MinecraftControl } from '../../../components/minecraft-control/control';
import { PageHeader } from '../../../components/ui/page-header';
import type { McConsoleAnswer, McLineKind } from '../../../lib/minecraft-console';
import {
  MC_ACTIONS,
  type McEvents,
  type McHistoryItem,
  type McServer,
  type McSnapshot,
  type McView,
} from '../../../lib/minecraft-control';

/**
 * DEV ONLY: the dashboard's Minecraft server page with made-up data, so its
 * look can be checked without a game server, a database or Redis. The same
 * gate as /dev-preview. Options:
 * ?state=normal|empty|starting|stopped|countdown|offline|never|manager. Nothing is sent.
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

const STATES = [
  'normal',
  'empty',
  'starting',
  'stopped',
  'countdown',
  'offline',
  'never',
  'manager',
] as const;
type State = (typeof STATES)[number];

const EVENT_LIST = (
  [
    ['rush', 'Frog Bucks Rush', 'bonus', 8, 'Play and earn extra Frog Bucks!'],
    ['xp', 'Double XP', 'bonus', 8, 'Twice the experience!'],
    ['ores', 'Lucky Ores', 'bonus', 8, 'Every ore drops double!'],
    ['shop', 'Lucky Shop', 'bonus', 8, 'Rare finds in /shop!'],
    ['goblin', 'Treasure Goblin', 'bonus', 6, 'Catch the little thief!'],
    ['presents', 'Present Hunt', 'bonus', 6, 'Find the hidden presents!'],
    ['supply', 'Supply Drop', 'bonus', 6, 'A crate falls from the sky!'],
    ['pinata', 'Piñata Party', 'bonus', 5, 'Hit it until it bursts!'],
    ['moon', 'Moon Gravity', 'silly', 5, 'You jump like on the moon!'],
    ['speed', 'Super Speed', 'silly', 5, 'Everybody runs twice as fast!'],
    ['jump', 'Frog Legs', 'silly', 5, 'Everybody jumps like a frog!'],
    ['tiny', 'Tiny Mode', 'silly', 5, 'Everybody is half as big!'],
    ['giant', 'Giant Mode', 'silly', 5, 'Everybody is twice as big!'],
    ['roulette', 'Size Roulette', 'silly', 5, 'Tiny or giant? Who knows!'],
    ['loot', 'Loot Rain', 'weather', 5, 'Prizes fall from the sky!'],
    ['frogs', 'Frog Rain', 'weather', 5, 'Right-click frogs for prizes!'],
    ['storm', 'Prize Storm', 'weather', 5, 'Lightning drops prizes!'],
    ['meteor', 'Meteor Shower', 'weather', 5, 'Burning stars bring loot!'],
    ['disco', 'Disco Sky', 'weather', 5, 'Dance! Sneak up and down!'],
    ['snow', 'Snowball Fight', 'weather', 5, 'Hit others with snowballs!'],
    ['wind', 'Crazy Wind', 'weather', 4, 'Hold on to your hat!'],
    ['stampede', 'Stampede', 'weather', 5, 'Get out of the way!'],
    ['frogsays', 'Frog Says', 'game', 3, 'Do what the FROG says!'],
    ['teamgoal', 'Big Team Goal', 'game', 8, 'One goal for everybody!'],
    ['quiz', 'Quiz Time', 'game', 4, 'Click the right answer in chat!'],
    ['goldfrog', 'Golden Frog Hunt', 'game', 8, 'Find it and right-click it!'],
    ['lava', 'The Floor Is Lava', 'game', 4, 'Stay off the ground!'],
    ['potato', 'Hot Potato', 'game', 4, 'Pass it on before it bursts!'],
    ['blood', 'Blood Moon', 'fight', 6, 'Type /event join to fight!'],
    ['boss', 'The Swamp King', 'fight', 5, 'Type /event join to fight!'],
    ['frogzilla', 'Frogzilla', 'fight', 5, 'Type /event join to fight!'],
    ['slimeking', 'King Slime', 'fight', 5, 'Type /event join to fight!'],
    ['frost', 'Frost Giant', 'fight', 5, 'Type /event join to fight!'],
    ['waves', 'Monster Waves', 'fight', 5, 'Type /event join to fight!'],
    ['queenbee', 'Queen Bee', 'fight', 5, 'Type /event join to fight!'],
    ['spiderqueen', 'Spider Queen', 'fight', 5, 'Type /event join to fight!'],
    ['mimic', 'The Mimic', 'fight', 5, 'Type /event join to fight!'],
    ['twins', 'The Twins', 'fight', 5, 'Type /event join to fight!'],
    ['sandworm', 'Sandworm', 'fight', 8, 'Type /event join to fight!'],
    ['clockwork', 'Clockwork Giant', 'fight', 8, 'Type /event join to fight!'],
    ['kraken', 'Pond Kraken', 'fight', 8, 'Type /event join to fight!'],
    ['stormdragon', 'Storm Dragon', 'fight', 12, 'Type /event join to fight!'],
    ['shadowking', 'Shadow King', 'fight', 12, 'Type /event join to fight!'],
    ['ancient', 'The Ancient One', 'fight', 12, 'Type /event join to fight!'],
  ] as const
).map(([key, name, kind, minutes, about]) => ({ id: key, name, kind, minutes, about }));

function sampleEvents(state: State): McEvents | null {
  if (state === 'starting' || state === 'stopped') return null;
  return {
    auto: true,
    nextInMs: 30 * MINUTE,
    minPlayers: 2,
    running:
      state === 'empty'
        ? []
        : [
            { id: 'xp', name: 'Double XP', on: true, startsInMs: 0, leftMs: 245_000, by: 'Frank' },
            {
              id: 'frogs',
              name: 'Frog Rain',
              on: false,
              startsInMs: 21_000,
              leftMs: 5 * MINUTE,
              by: null,
            },
          ],
    list: EVENT_LIST,
  };
}

/** Among them what players could try: all of it is only ever text. */
const LINES: [McLineKind, string][] = [
  ['info', 'Done (95.1s)! For help, type "help"'],
  ['join', '[Frog] LilyPadLuna joined the game'],
  ['chat', '<[Frog] LilyPadLuna> hello pond 🐸'],
  ['join', '[Froglet] MossyMarsh joined the game'],
  ['used', 'MossyMarsh: /home'],
  ['chat', '<[Froglet] MossyMarsh> <script>alert(1)</script> <img src=x onerror=alert(1)>'],
  ['chat', '<[Froglet] MossyMarsh> javascript:alert(1) https://example.com/free-diamonds'],
  ['filter', '[ChatFilter] BLOCKED CroakAndDagger via /msg (private)'],
  ['warn', "Can't keep up! Is the server overloaded? Running 2007ms or 40 ticks behind"],
  ['event', '[Events] xp for 8 min, started by Frank'],
  ['typed', 'Frank: give @a minecraft:golden_apple 2'],
  ['answer', 'Gave 2 [Golden Apple] to 3 players'],
  ['info', '[Frog] LilyPadLuna was slain by Sea Serpent'],
  ['error', 'KubeRecipe: Failed to read the recipe ribbit:frog_soup'],
  ['leave', '[Froglet] MossyMarsh left the game'],
];

function sampleConsole(now: number): McConsoleAnswer {
  const lines = Array.from({ length: 40 }, (_, i) => {
    const [k, s] = LINES[i % LINES.length]!;
    const t = now - (40 - i) * 7_000;
    return { n: t, t, k, s, ...(i === 26 ? { gap: true as const } : {}) };
  });
  return { lines, last: now, gap: false, commands: [] };
}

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
  const down = starting || state === 'stopped';
  const server: McServer = {
    state: starting ? 'starting' : state === 'stopped' ? 'stopped' : 'running',
    stateSince: now - 190 * MINUTE,
    tps: down ? null : 20,
    mspt: down ? null : 11.4,
    maxPlayers: 20,
    players: down || state === 'empty' ? [] : PLAYERS,
    memoryGb: down ? null : 14.2,
    diskFreeGb: 706,
    lastBackup: { at: now - 185 * MINUTE, ok: true, sizeMb: 2900 },
  };
  const snapshot: McSnapshot = {
    at: state === 'offline' ? now - 6 * MINUTE : now - 1_000,
    // What the real page gets: a manager isn't told about the console.
    capabilities: MC_ACTIONS.filter((action) => state !== 'manager' || action !== 'console'),
    server,
    events: sampleEvents(state),
    job: starting
      ? { commandId: id(1), action: 'restart', step: 'starting', endsInMs: null }
      : state === 'countdown'
        ? { commandId: id(1), action: 'restart', step: 'countdown', endsInMs: 222_000 }
        : null,
  };
  const past: McHistoryItem[] = [
    {
      id: id(8),
      action: 'event_start',
      args: { event: 'xp', minutes: 0 },
      by: 'Frank',
      status: 'done',
      message: 'Double XP starts in 30 seconds.',
      at: now - 4 * MINUTE,
    },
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
            demoConsole={state === 'manager' ? null : sampleConsole(Date.now())}
          />
        </div>
      </DashboardShell>
    </DashboardLinksProvider>
  );
}
