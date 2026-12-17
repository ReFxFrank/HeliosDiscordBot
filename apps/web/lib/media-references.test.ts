import { beforeEach, describe, expect, it, vi } from 'vitest';

/** New sound, song and video addresses must be stored for the server saving them. */

const findMany = vi.hoisted(() => vi.fn());
vi.mock('@refx/database', () => ({ prisma: { mediaAsset: { findMany } } }));

const { MEDIA_NOT_ON_SERVER, newMediaProblem, sweptMediaIds } = await import('./media-references');

const GUILD = '1569957462147080303';
const ours = 'a'.repeat(24);
const theirs = 'b'.repeat(24);
const old = 'c'.repeat(24);
const picture = 'd'.repeat(24);

beforeEach(() => {
  findMany.mockReset();
  findMany.mockImplementation(
    async ({ where }: { where: { guildId: string; id: { in: string[] } } }) =>
      where.id.in.filter((id) => id === ours && where.guildId === GUILD).map((id) => ({ id })),
  );
});

describe('sweptMediaIds', () => {
  it('finds sounds, songs and videos at any depth, not pictures', () => {
    const config = {
      raidParty: { music: { tracks: [{ url: `/media/${ours}.mp3` }] } },
      alerts: [{ design: { media: { url: `https://hopps.example/media/${theirs}.webm` } } }],
      picture: `/media/${picture}.png`,
    };
    expect([...sweptMediaIds(config)].sort()).toEqual([ours, theirs]);
    expect(sweptMediaIds(null).size).toBe(0);
  });
});

describe('newMediaProblem', () => {
  it('lets a save through when every new file is stored for this server', async () => {
    const next = { url: `/media/${ours}.ogg` };
    expect(await newMediaProblem(GUILD, next, {})).toBeNull();
  });

  it('refuses a file another server owns, or one already cleared away', async () => {
    expect(await newMediaProblem(GUILD, { url: `/media/${theirs}.mp3` }, {})).toBe(
      MEDIA_NOT_ON_SERVER,
    );
    expect(await newMediaProblem('other', { url: `/media/${ours}.mp3` }, {})).toBe(
      MEDIA_NOT_ON_SERVER,
    );
  });

  it('never blocks on files the saved settings already had, and asks nothing when there’s nothing new', async () => {
    const before = { url: `/media/${old}.wav` };
    expect(await newMediaProblem(GUILD, { url: `/media/${old}.wav` }, before)).toBeNull();
    expect(await newMediaProblem(GUILD, { url: `/media/${picture}.gif` }, {})).toBeNull();
    expect(findMany).not.toHaveBeenCalled();
  });

  it('never blocks a save on a database hiccup', async () => {
    findMany.mockRejectedValueOnce(new Error('down'));
    expect(await newMediaProblem(GUILD, { url: `/media/${theirs}.mp3` }, {})).toBeNull();
  });
});
