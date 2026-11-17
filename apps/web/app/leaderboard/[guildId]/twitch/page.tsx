import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Trophy } from 'lucide-react';
import { BRAND, twitchChatConfigSchema } from '@refx/shared';
import { prisma } from '@refx/database';
import { guildIconUrl } from '../../../../lib/discord';
import { formatWatchTime } from '../../../../lib/twitch-points';
import { BrandMark } from '../../../../components/ui/brand-mark';

export const dynamic = 'force-dynamic';

const MEDALS = ['🥇', '🥈', '🥉'];

interface ViewerRow {
  userId: string;
  login: string;
  displayName: string;
  points: number;
  watchSeconds: number;
}

async function loadGuild(guildId: string) {
  if (!/^\d{5,25}$/.test(guildId)) return null;
  return prisma.guild.findUnique({
    where: { id: guildId },
    select: { id: true, name: true, icon: true },
  });
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ guildId: string }>;
}): Promise<Metadata> {
  const { guildId } = await params;
  const guild = await loadGuild(guildId);
  const name = guild?.name ?? 'Server';
  return {
    title: `${name} Twitch Leaderboard`,
    description: `The Twitch points leaderboard for ${name}, powered by ${BRAND.name}.`,
  };
}

function ViewerList({
  rows,
  sort,
  currency,
}: {
  rows: ViewerRow[];
  sort: 'points' | 'watch';
  currency: string;
}) {
  if (rows.length === 0) {
    return (
      <div className="glass rounded-2xl p-10 text-center text-sm text-white/40">
        Nobody on the board yet — it fills up as viewers watch the stream.
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      {rows.map((row, index) => {
        const rank = index + 1;
        const name = row.displayName.trim() || row.login;
        const points = `${row.points.toLocaleString('en-US')} ${currency}`;
        const watch = formatWatchTime(row.watchSeconds);
        return (
          <div
            key={row.userId}
            className={`glass flex items-center gap-4 rounded-xl p-3 ${
              rank <= 3 ? 'ring-1 ring-[#9146FF]/30' : ''
            }`}
          >
            <div className="w-8 shrink-0 text-center text-lg font-bold">
              {rank <= 3 ? (
                MEDALS[rank - 1]
              ) : (
                <span className="font-mono text-sm text-white/40">#{rank}</span>
              )}
            </div>
            <span
              aria-hidden
              className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#9146FF]/20 text-sm font-semibold text-[#c9a8ff] ring-1 ring-white/10"
            >
              {name.slice(0, 2).toUpperCase()}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-sm font-medium text-white/90">{name}</span>
                <span className="shrink-0 rounded-full bg-[#9146FF]/15 px-2 py-0.5 text-xs font-semibold text-[#c9a8ff]">
                  {sort === 'watch' ? watch : points}
                </span>
              </div>
              <div className="mt-1 flex items-center gap-3 text-[11px] text-white/40">
                {name.toLowerCase() !== row.login && <span className="font-mono">{row.login}</span>}
                <span>{sort === 'watch' ? points : `${watch} watched`}</span>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

export default async function PublicTwitchLeaderboardPage({
  params,
  searchParams,
}: {
  params: Promise<{ guildId: string }>;
  searchParams: Promise<{ sort?: string }>;
}) {
  const { guildId } = await params;
  const sort = (await searchParams).sort === 'watch' ? 'watch' : 'points';
  const guild = await loadGuild(guildId);
  if (!guild) notFound();

  const configRow = await prisma.guildModuleConfig.findUnique({
    where: { guildId_module: { guildId, module: 'TWITCH_CHAT' } },
    select: { config: true },
  });
  const parsed = twitchChatConfigSchema.safeParse(configRow?.config ?? {});
  const config = parsed.success ? parsed.data : null;
  const isPublic = Boolean(
    config?.channel && config.points.enabled && config.points.publicLeaderboard,
  );
  const currency = config?.points.name ?? 'points';

  const rows: ViewerRow[] =
    isPublic && config
      ? await prisma.twitchViewer.findMany({
          where: {
            guildId,
            ...(sort === 'watch' ? { watchSeconds: { gt: 0 } } : { points: { gt: 0 } }),
            login: { notIn: config.points.ignored },
          },
          orderBy:
            sort === 'watch'
              ? [{ watchSeconds: 'desc' }, { login: 'asc' }]
              : [{ points: 'desc' }, { login: 'asc' }],
          take: 100,
          select: {
            userId: true,
            login: true,
            displayName: true,
            points: true,
            watchSeconds: true,
          },
        })
      : [];

  const iconUrl = guildIconUrl(guild.id, guild.icon, 128);
  const base = `/leaderboard/${guildId}/twitch`;

  return (
    <div className="min-h-screen px-4 py-10 sm:px-6">
      <div className="mx-auto flex max-w-3xl flex-col gap-6">
        {/* Header */}
        <header className="flex items-center justify-between gap-3">
          <span className="flex items-center gap-2 font-semibold tracking-tight text-white">
            <BrandMark size={26} />
            {BRAND.name}
          </span>
          <span className="text-sm font-medium text-white/50">{BRAND.community}</span>
        </header>

        {/* Guild banner */}
        <div className="glass flex items-center gap-4 rounded-2xl p-5">
          {iconUrl ? (
            <img
              src={iconUrl}
              alt=""
              aria-hidden
              className="h-16 w-16 shrink-0 rounded-2xl ring-1 ring-white/10"
            />
          ) : (
            <span className="grid h-16 w-16 shrink-0 place-items-center rounded-2xl bg-white/5 text-xl font-semibold text-white/60">
              {(guild.name ?? '?').slice(0, 2).toUpperCase()}
            </span>
          )}
          <div className="min-w-0">
            <h1 className="flex items-center gap-2 text-xl font-bold text-white sm:text-2xl">
              <Trophy className="h-5 w-5 shrink-0 text-[#9146FF]" />
              {guild.name ?? 'Server'} Twitch Leaderboard
            </h1>
            <p className="text-sm text-white/50">
              {isPublic && config?.channel ? (
                <>
                  Ranked by {sort === 'watch' ? 'watch time' : currency} · top 100 viewers of{' '}
                  <a
                    href={`https://twitch.tv/${config.channel}`}
                    target="_blank"
                    rel="noreferrer"
                    className="text-[#c9a8ff] hover:underline"
                  >
                    twitch.tv/{config.channel}
                  </a>
                </>
              ) : (
                'Twitch loyalty points'
              )}
            </p>
          </div>
        </div>

        {isPublic ? (
          <>
            <div className="flex flex-wrap gap-1.5">
              {(['points', 'watch'] as const).map((key) => (
                <Link
                  key={key}
                  href={key === 'points' ? base : `${base}?sort=watch`}
                  className={`rounded-full border px-3 py-1 text-xs capitalize ${sort === key ? 'border-[#9146FF]/60 bg-[#9146FF]/20 text-white' : 'border-white/10 text-white/55 hover:text-white'}`}
                >
                  {key === 'points' ? currency : 'Watch time'}
                </Link>
              ))}
            </div>
            <ViewerList rows={rows} sort={sort} currency={currency} />
          </>
        ) : (
          <div className="glass rounded-2xl p-10 text-center text-sm text-white/50">
            This channel&apos;s Twitch leaderboard is private.
          </div>
        )}

        <footer className="pt-2 text-center text-xs text-white/30">
          Powered by <span className="text-white/50">{BRAND.name}</span>
        </footer>
      </div>
    </div>
  );
}
