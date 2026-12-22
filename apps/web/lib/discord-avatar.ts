/** Discord's default (embed) avatar for a snowflake: a stable colored fallback. */
function defaultAvatar(userId: string): string {
  let index = 0;
  try {
    index = Number((BigInt(userId) >> 22n) % 6n);
  } catch {
    index = 0;
  }
  return `https://cdn.discordapp.com/embed/avatars/${index}.png`;
}

/** Real avatar (from its hash) or a default avatar if there is none. */
export function discordAvatarUrl(userId: string, avatar: string | null, size = 128): string {
  if (!avatar) return defaultAvatar(userId);
  const ext = avatar.startsWith('a_') ? 'gif' : 'png';
  return `https://cdn.discordapp.com/avatars/${userId}/${avatar}.${ext}?size=${size}`;
}
