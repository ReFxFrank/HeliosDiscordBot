import { PermissionFlagsBits, type Role } from 'discord.js';

/**
 * Which roles the bot will hand out on its own (role panels, job roles, the
 * social live role, and any other feature configured from the dashboard).
 *
 * The dashboard only needs Manage Server, and Discord only checks role
 * POSITION when a bot gives a role, never what the role can do. Without this
 * check someone with Manage Server could put an Admin role on a role panel and
 * click it. So a role carrying any of these powers is never given out
 * automatically; staff roles have to be given by a person in Discord.
 *
 * Two powers are deliberately NOT on the list:
 * - Mention @everyone: Discord turns it on for every new role by default, so
 *   refusing it would quietly break most existing panels and job-role
 *   mappings. It's a spam risk, not a takeover risk.
 * - Manage Messages: common on helper / event-host roles that servers hand
 *   out on purpose, and it can't be used to take over the server.
 *
 * The dashboard keeps a copy in apps/web/lib/guild-target-rules.ts to reject
 * these roles on save; roleSafety.test.ts fails if the two lists drift apart.
 */
export const DANGEROUS_ROLE_PERMISSIONS: ReadonlyArray<readonly [bigint, string]> = [
  [PermissionFlagsBits.Administrator, 'Administrator'],
  [PermissionFlagsBits.ManageGuild, 'Manage Server'],
  [PermissionFlagsBits.ManageRoles, 'Manage Roles'],
  [PermissionFlagsBits.ManageChannels, 'Manage Channels'],
  [PermissionFlagsBits.ManageWebhooks, 'Manage Webhooks'],
  [PermissionFlagsBits.BanMembers, 'Ban Members'],
  [PermissionFlagsBits.KickMembers, 'Kick Members'],
  [PermissionFlagsBits.ModerateMembers, 'Timeout Members'],
];

/** The minimal role shape the checks need (keeps them unit-testable). */
export type RoleLike = Pick<Role, 'managed'> & {
  permissions: { has(permission: bigint, checkAdmin?: boolean): boolean };
};

/** Names of the dangerous permissions this role carries (empty when it has none). */
export function dangerousPermissionNames(role: RoleLike): string[] {
  // checkAdmin=false: report what the role really has, not "everything" for admins.
  return DANGEROUS_ROLE_PERMISSIONS.filter(([flag]) => role.permissions.has(flag, false)).map(
    ([, name]) => name,
  );
}

/**
 * Why the bot won't give this role automatically, or null when it may.
 * Position is checked separately by each caller (they already explain it).
 */
export function unsafeRoleReason(role: RoleLike): string | null {
  if (role.managed) return 'it’s managed by an integration';
  const dangerous = dangerousPermissionNames(role);
  if (dangerous.length > 0) return `it has ${dangerous.join(', ')}`;
  return null;
}

export function isSafeAssignableRole(role: RoleLike): boolean {
  return unsafeRoleReason(role) === null;
}

/** The minimal member shape {@link memberCouldGrantRole} needs (unit-testable). */
export interface GranterLike {
  id: string;
  guild: { ownerId: string };
  permissions: { has(permission: bigint): boolean };
  roles: { highest: { position: number } };
}

/**
 * Could this person give the role by hand in Discord (Manage Roles, and the
 * role sits below their own highest role)? When a staff member makes the bot
 * act for them, such as approving an application, a staff role is fine to
 * hand out: it's no more than they could do themselves.
 */
export function memberCouldGrantRole(member: GranterLike, role: { position: number }): boolean {
  if (member.id === member.guild.ownerId) return true;
  if (!member.permissions.has(PermissionFlagsBits.ManageRoles)) return false;
  return member.roles.highest.position > role.position;
}
