import type { Viewport } from 'next';
import { notFound } from 'next/navigation';
import { prisma, verifyTwitchSongKey } from '@refx/database';
import { BRAND, twitchChatConfigSchema } from '@refx/shared';
import { Card } from '../../../components/ui/glass-card';
import { SongQueue } from '../../../components/pond/songs/song-queue';
import { SongRefresh } from '../../../components/pond/songs/song-refresh';
import { pondSite } from '../../../components/pond/site';
import { publicTheme, publicThemeViewport } from '../../../components/twitch/public-theme';
import { withoutDeckDevices } from '../../../lib/deck-device-config';
import { linkHome } from '../../../lib/public-pages';

export const dynamic = 'force-dynamic';

export const metadata = { title: 'Song queue', robots: { index: false } };

type Params = { params: Promise<{ key: string }> };

/** The mobile browser bar in the page's colour (cream on the froggo theme). */
export async function generateViewport({ params }: Params): Promise<Viewport> {
  const guildId = verifyTwitchSongKey((await params).key, 'queue');
  return publicThemeViewport(guildId ? await linkHome(guildId) : null);
}

/**
 * What the froggo frame needs, only for the server the homepage channel
 * belongs to; null keeps the plain look.
 */
async function loadFroggo(guildId: string) {
  const home = await linkHome(guildId);
  if (!home || publicTheme(home) !== 'froggo') return null;
  const [guild, configRow] = await Promise.all([
    prisma.guild.findUnique({ where: { id: guildId }, select: { id: true, name: true } }),
    prisma.guildModuleConfig.findUnique({
      where: { guildId_module: { guildId, module: 'TWITCH_CHAT' } },
      select: { config: true, enabled: true },
    }),
  ]);
  const parsed = twitchChatConfigSchema.safeParse(configRow?.config ?? {});
  if (!guild || !parsed.success) return null;
  // Without the Frog Deck devices: a public page never sees them.
  const config = withoutDeckDevices(parsed.data);
  return {
    config,
    site: await pondSite({
      page: 'songs',
      guild,
      channel: config.channel ?? home,
      config,
      home,
      chatOn: configRow?.enabled ?? false,
    }),
  };
}

function clock(seconds: number): string {
  const m = Math.floor(seconds / 60);
  return `${m}:${String(seconds % 60).padStart(2, '0')}`;
}

/** The public song queue (what !queue links to). */
export default async function SongQueuePage({ params }: Params) {
  const guildId = verifyTwitchSongKey((await params).key, 'queue');
  if (!guildId) notFound();
  const [playing, queue, froggo] = await Promise.all([
    prisma.twitchSongRequest.findFirst({
      where: { guildId, status: 'playing' },
      orderBy: { playedAt: 'desc' },
    }),
    prisma.twitchSongRequest.findMany({
      where: { guildId, status: 'queued' },
      orderBy: { createdAt: 'asc' },
      take: 200,
    }),
    loadFroggo(guildId),
  ]);

  if (froggo) {
    // Only what the page shows: the rows also hold the requester's Twitch id.
    const view = (song: (typeof queue)[number]) => ({
      id: song.id,
      videoId: song.videoId,
      title: song.title,
      seconds: song.durationSeconds,
      who: song.requestedBy,
    });
    return (
      <>
        <SongRefresh />
        <SongQueue
          site={froggo.site}
          playing={playing ? view(playing) : null}
          queue={queue.map(view)}
          requests={froggo.config.songs}
        />
      </>
    );
  }

  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-4 px-4 py-10">
      <SongRefresh />
      <h1 className="text-xl font-semibold text-[var(--color-fg)]">Song queue</h1>
      <Card className="rounded-xl p-4">
        <p className="text-xs font-medium text-[var(--color-fg-subtle)]">Now playing</p>
        {playing ? (
          <p className="mt-1 text-[var(--color-fg)]">
            {playing.title}{' '}
            <span className="text-sm text-[var(--color-fg-subtle)]">· {playing.requestedBy}</span>
          </p>
        ) : (
          <p className="mt-1 text-[var(--color-fg-muted)]">Nothing right now.</p>
        )}
      </Card>
      <ol className="flex flex-col gap-1.5">
        {queue.length === 0 && (
          <p className="text-[var(--color-fg-muted)]">
            The queue is empty. Request a song with !sr in chat.
          </p>
        )}
        {queue.map((song, index) => (
          <li
            key={song.id}
            className="flex items-center gap-3 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] px-3 py-2"
          >
            <span className="w-6 text-sm text-[var(--color-fg-subtle)]">{index + 1}</span>
            <span className="min-w-0 flex-1 truncate text-[var(--color-fg)]">{song.title}</span>
            <span className="text-xs text-[var(--color-fg-subtle)]">
              {clock(song.durationSeconds)} · {song.requestedBy}
            </span>
          </li>
        ))}
      </ol>
      <p className="text-center text-xs text-[var(--color-fg-subtle)]">{BRAND.name}</p>
    </main>
  );
}
