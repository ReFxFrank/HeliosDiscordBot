import { describe, expect, it } from 'vitest';
import { PermissionFlagsBits, PermissionsBitField } from 'discord.js';
import { DANGEROUS_ROLE_PERMISSIONS as WEB_LIST } from '../../../web/lib/guild-target-rules';
import {
  DANGEROUS_ROLE_PERMISSIONS,
  dangerousPermissionNames,
  isSafeAssignableRole,
  memberCouldGrantRole,
  unsafeRoleReason,
} from './roleSafety';

const role = (permissions: bigint, managed = false) => ({
  managed,
  permissions: new PermissionsBitField(permissions),
});

// What Discord gives a role made in the client (includes Mention @everyone).
const DISCORD_DEFAULT = 2248473465835073n;

describe('role safety', () => {
  it('allows ordinary roles, including Discord’s default permission set', () => {
    expect(isSafeAssignableRole(role(0n))).toBe(true);
    expect(isSafeAssignableRole(role(DISCORD_DEFAULT))).toBe(true);
    expect(isSafeAssignableRole(role(PermissionFlagsBits.MentionEveryone))).toBe(true);
    // Helper / event-host roles: Manage Messages alone is fine to hand out.
    expect(isSafeAssignableRole(role(PermissionFlagsBits.ManageMessages))).toBe(true);
  });

  it('refuses staff permissions and names them', () => {
    expect(unsafeRoleReason(role(PermissionFlagsBits.Administrator))).toBe('it has Administrator');
    expect(
      dangerousPermissionNames(
        role(DISCORD_DEFAULT | PermissionFlagsBits.BanMembers | PermissionFlagsBits.ManageRoles),
      ),
    ).toEqual(['Manage Roles', 'Ban Members']);
    for (const [flag] of DANGEROUS_ROLE_PERMISSIONS) {
      expect(isSafeAssignableRole(role(flag))).toBe(false);
    }
  });

  it('refuses managed (integration) roles', () => {
    expect(unsafeRoleReason(role(0n, true))).toMatch(/integration/);
  });

  it('matches the dashboard’s copy of the list exactly', () => {
    expect(WEB_LIST.map(([flag, name]) => [flag, name])).toEqual(
      DANGEROUS_ROLE_PERMISSIONS.map(([flag, name]) => [flag, name]),
    );
  });
});

describe('memberCouldGrantRole', () => {
  const granter = (opts: { owner?: boolean; manageRoles?: boolean; highest: number }) => ({
    id: 'u1',
    guild: { ownerId: opts.owner ? 'u1' : 'someone-else' },
    permissions: new PermissionsBitField(opts.manageRoles ? PermissionFlagsBits.ManageRoles : 0n),
    roles: { highest: { position: opts.highest } },
  });

  it('lets someone with Manage Roles give a role below their own top role', () => {
    expect(memberCouldGrantRole(granter({ manageRoles: true, highest: 5 }), { position: 4 })).toBe(
      true,
    );
  });

  it('refuses a role at or above their top role, or without Manage Roles', () => {
    expect(memberCouldGrantRole(granter({ manageRoles: true, highest: 5 }), { position: 5 })).toBe(
      false,
    );
    expect(memberCouldGrantRole(granter({ highest: 9 }), { position: 1 })).toBe(false);
  });

  it('always lets the server owner', () => {
    expect(memberCouldGrantRole(granter({ owner: true, highest: 0 }), { position: 9 })).toBe(true);
  });
});
