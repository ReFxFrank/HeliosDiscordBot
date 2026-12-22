/**
 * Player UUIDs and mc-heads.net head URLs. No imports on purpose: the head
 * component (components/pond/minecraft/player-head.tsx) is a client island on the
 * public homepage, and importing ./minecraft-feed there would ship zod and
 * the whole feed schema to every visitor. ./minecraft-feed re-exports these.
 */

const UUID_RE = /^(?:[0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

/**
 * A player UUID in dashed lowercase form, or null when it isn't a strict
 * 32-hex-digit UUID (dashed or not) or is the all-zero placeholder that
 * servers use for made-up sample entries.
 */
export function normalizeMinecraftUuid(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  if (!UUID_RE.test(raw)) return null;
  const hex = raw.replace(/-/g, '').toLowerCase();
  if (/^0+$/.test(hex)) return null;
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** The player's head from mc-heads.net, or null (show the frog placeholder) without a valid uuid. */
export function minecraftHeadUrl(
  uuid: string | null | undefined,
  size: number = 32,
): string | null {
  const id = normalizeMinecraftUuid(uuid);
  if (!id) return null;
  const px = Number.isFinite(size) ? Math.min(256, Math.max(8, Math.round(size))) : 32;
  return `https://mc-heads.net/avatar/${id}/${px}`;
}
