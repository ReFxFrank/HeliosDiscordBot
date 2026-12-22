import { beforeEach, describe, expect, it, vi } from 'vitest';

/** The song desk's Skip and Remove: they only ever touch the song they were pressed for. */

const GUILD = '1569957462147080303';
type Song = { id: string; guildId: string; status: string };
type Where = { id?: string; guildId: string; status: string };

const fake = vi.hoisted(() => ({ songs: [] as { id: string; guildId: string; status: string }[] }));

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('./audit', () => ({ writeAuditLog: vi.fn(async () => undefined) }));
vi.mock('./redis', () => ({ getRedis: vi.fn(), publishConfigUpdate: vi.fn() }));
vi.mock('./config-core', () => ({ applyModuleConfig: vi.fn() }));
vi.mock('./auth-guards', () => ({
  TwitchBotOwnerOnlyError: class extends Error {},
  requireSession: vi.fn(async () => ({ user: { id: 'manager' } })),
  assertCanManage: vi.fn(async () => undefined),
  assertCanManageTwitchAccount: vi.fn(async () => undefined),
  getManageableGuilds: vi.fn(() => []),
}));
vi.mock('@refx/database', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@refx/database')>()),
  prisma: {
    twitchSongRequest: {
      updateMany: async ({ where, data }: { where: Where; data: { status: string } }) => {
        const hit = fake.songs.filter(
          (song: Song) =>
            song.guildId === where.guildId &&
            song.status === where.status &&
            (where.id === undefined || song.id === where.id),
        );
        for (const song of hit) song.status = data.status;
        return { count: hit.length };
      },
    },
  },
}));

const { songQueueAction } = await import('./twitch-chat-actions');
const statuses = () => fake.songs.map((song) => song.status);

beforeEach(() => {
  fake.songs = ['playing', 'queued', 'queued'].map((status, i) => ({
    id: `song-${i}`,
    guildId: GUILD,
    status,
  }));
});

describe('songQueueAction', () => {
  it('skips one song for two quick presses', async () => {
    expect(await songQueueAction(GUILD, 'skip', 'song-0')).toEqual({ ok: true });
    // The player in OBS has started the next one before the second press lands.
    fake.songs[1]!.status = 'playing';
    expect(await songQueueAction(GUILD, 'skip', 'song-0')).toEqual({
      ok: false,
      error: 'That song already ended, so nothing was skipped.',
    });
    expect(statuses()).toEqual(['skipped', 'playing', 'queued']);
  });

  it('never skips without knowing which song, or a song of another server', async () => {
    expect((await songQueueAction(GUILD, 'skip')).ok).toBe(false);
    fake.songs[0]!.guildId = 'other';
    expect((await songQueueAction(GUILD, 'skip', 'song-0')).ok).toBe(false);
    expect(statuses()).toEqual(['playing', 'queued', 'queued']);
  });
});
