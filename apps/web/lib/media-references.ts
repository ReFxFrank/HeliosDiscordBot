import { prisma } from '@refx/database';

/**
 * Saving settings that point at uploaded sounds, songs or videos: each one
 * newly added must still be stored for this server. The unused-media sweeper
 * deletes this server's audio and video that no saved setting uses, so a file
 * uploaded long ago in an unsaved editor (or one copied in from another
 * server's export) would otherwise save fine and then play nothing on stream.
 *
 * Only addresses that weren't in the saved settings already are checked, so
 * an old setting that points at a missing file never blocks a save. Pictures
 * are never swept, so they aren't checked.
 */

/** A /media/<id> address of a sound, song or video (the kinds the sweeper deletes). */
const SWEPT_REFERENCE = /\/media\/([a-z0-9]{20,40})\.(?:mp3|ogg|wav|webm)(?![a-z0-9])/g;

export const MEDIA_NOT_ON_SERVER =
  'A sound, song or video in these settings isn’t stored for this server. Upload it again here, then save.';

/** The ids of every sound, song or video a config mentions, at any depth. */
export function sweptMediaIds(config: unknown): Set<string> {
  const ids = new Set<string>();
  let text: string | undefined;
  try {
    text = JSON.stringify(config ?? null);
  } catch {
    return ids;
  }
  if (!text || !text.includes('/media/')) return ids;
  for (const match of text.matchAll(SWEPT_REFERENCE)) if (match[1]) ids.add(match[1]);
  return ids;
}

/**
 * Null when every sound, song or video the new settings add is stored for
 * this server; otherwise a sentence for the save bar. A database hiccup never
 * blocks the save.
 */
export async function newMediaProblem(
  guildId: string,
  next: unknown,
  before: unknown,
): Promise<string | null> {
  const saved = sweptMediaIds(before);
  const added = [...sweptMediaIds(next)].filter((id) => !saved.has(id));
  if (added.length === 0) return null;
  try {
    const rows = await prisma.mediaAsset.findMany({
      where: { guildId, id: { in: added } },
      select: { id: true },
    });
    return rows.length === added.length ? null : MEDIA_NOT_ON_SERVER;
  } catch {
    return null;
  }
}
