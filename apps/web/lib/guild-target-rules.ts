/**
 * Rules for ids saved from the dashboard: they must belong to the server
 * being configured, and a role the bot will hand out on its own must not be a
 * staff role. Pure (no I/O); guild-targets.ts reads the data from Discord.
 *
 * Why: the dashboard only checks that you can manage server A. Channel and
 * role ids are just numbers, so without this a manager of server A could save
 * a channel from server B (the bot is in both) and have alerts post there, or
 * pick an Admin role as a "live role" and have the bot give it out.
 *
 * The bot enforces the same rules when it acts, so a save that skips a check
 * (Discord unreachable) still can't make it do anything unsafe.
 */

const ADMINISTRATOR = 1n << 3n;

/**
 * Permissions that make a role unsafe for the bot to give automatically. Keep
 * in step with DANGEROUS_ROLE_PERMISSIONS in apps/bot/src/lib/roleSafety.ts
 * (roleSafety.test.ts fails if the two drift apart). Two powers are left out
 * on purpose:
 * - Mention @everyone: Discord enables it on every new role by default, so
 *   refusing it would break most existing setups.
 * - Manage Messages: common on helper / event-host roles that servers hand
 *   out on purpose, and it can't be used to take over the server.
 */
export const DANGEROUS_ROLE_PERMISSIONS: ReadonlyArray<readonly [bigint, string]> = [
  [ADMINISTRATOR, 'Administrator'],
  [1n << 5n, 'Manage Server'],
  [1n << 28n, 'Manage Roles'],
  [1n << 4n, 'Manage Channels'],
  [1n << 29n, 'Manage Webhooks'],
  [1n << 2n, 'Ban Members'],
  [1n << 1n, 'Kick Members'],
  [1n << 40n, 'Timeout Members'],
];

export interface GuildRoleInfo {
  id: string;
  name: string;
  position: number;
  managed: boolean;
  /** Permission bitfield as Discord sends it (a decimal string). */
  permissions: string;
}

export interface GuildChannelInfo {
  id: string;
}

/** The person saving, as far as role hierarchy goes. */
export interface ActorInfo {
  userId: string;
  ownerId: string;
  roleIds: string[];
}

function bits(permissions: string): bigint {
  try {
    return BigInt(permissions);
  } catch {
    return 0n;
  }
}

/** Names of the staff permissions a role carries (empty when it has none). */
export function dangerousPermissionNames(permissions: string): string[] {
  const value = bits(permissions);
  return DANGEROUS_ROLE_PERMISSIONS.filter(([flag]) => (value & flag) === flag).map(
    ([, name]) => name,
  );
}

/**
 * Whether `actor` may pick `role` for the bot to give out: the server owner
 * and Administrators may pick any role; anyone else only roles strictly below
 * their own highest role (the same rule Discord uses when they do it by hand).
 */
export function actorCanAssign(
  actor: ActorInfo,
  role: GuildRoleInfo,
  roles: GuildRoleInfo[],
  guildId: string,
): boolean {
  if (actor.userId === actor.ownerId) return true;
  const held = roles.filter((r) => r.id === guildId || actor.roleIds.includes(r.id));
  if (held.some((r) => (bits(r.permissions) & ADMINISTRATOR) === ADMINISTRATOR)) return true;
  const highest = Math.max(0, ...held.map((r) => r.position));
  return role.position < highest;
}

/**
 * Why a role can't be one the bot hands out by itself, or null when it can.
 * `actor` is only passed when the role is being newly picked, so an existing
 * saved setting never becomes unsaveable because of who edits it later.
 */
export function assignableRoleError(params: {
  guildId: string;
  roleId: string;
  roles: GuildRoleInfo[];
  actor: ActorInfo | null;
  label: string;
}): string | null {
  const { guildId, roleId, roles, actor, label } = params;
  const role = roles.find((r) => r.id === roleId);
  if (!role || role.id === guildId) {
    return `That ${label} isn’t a role in this server. Pick one from the list.`;
  }
  if (role.managed) {
    return `@${role.name} is managed by an integration, so I can’t give it out. Pick another ${label}.`;
  }
  const dangerous = dangerousPermissionNames(role.permissions);
  if (dangerous.length > 0) {
    return `@${role.name} has ${dangerous.join(', ')}, so I won’t give it out automatically. Pick a ${label} without staff permissions.`;
  }
  if (actor && !actorCanAssign(actor, role, roles, guildId)) {
    return `@${role.name} is at or above your highest role, so you can’t pick it as the ${label}.`;
  }
  return null;
}

/** Why a channel id can't be used for this server, or null when it can. */
export function channelError(channelId: string, channels: GuildChannelInfo[]): string | null {
  return channels.some((channel) => channel.id === channelId)
    ? null
    : 'That channel isn’t in this server. Pick one from the list.';
}

/** Why a role id to ping isn't this server's, or null when it is. */
export function mentionRoleError(roleId: string, roles: GuildRoleInfo[]): string | null {
  return roles.some((role) => role.id === roleId)
    ? null
    : 'That ping role isn’t in this server. Pick one from the list.';
}

