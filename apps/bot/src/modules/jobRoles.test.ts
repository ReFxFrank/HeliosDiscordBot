import { describe, expect, it, vi } from 'vitest';
import { PermissionFlagsBits, PermissionsBitField, type GuildMember } from 'discord.js';
import { jobRolesConfigSchema } from '@refx/shared';
import { applyJobRoles } from './jobRoles';

const VERIFIED = '100000000000000001';
const UNLINKED = '100000000000000002';
const ADMIN = '100000000000000003';
const MODS = '100000000000000004';

const role = (id: string, position: number, permissions = 0n) => ({
  id,
  position,
  managed: false,
  permissions: new PermissionsBitField(permissions),
});

function fakeMember(held: string[]) {
  const roles = new Map(
    [
      role(VERIFIED, 2),
      role(UNLINKED, 2),
      role(ADMIN, 3, PermissionFlagsBits.Administrator),
      role(MODS, 3, PermissionFlagsBits.BanMembers),
    ].map((r) => [r.id, r]),
  );
  const me = {
    roles: {
      highest: {
        comparePositionTo: (other: { position: number }) => 10 - other.position,
      },
    },
  };
  const add = vi.fn(async () => undefined);
  const remove = vi.fn(async () => undefined);
  const member = {
    user: { bot: false, tag: 'someone' },
    guild: { roles: { cache: roles }, members: { me }, channels: { cache: new Map() } },
    roles: { cache: new Map(held.map((id) => [id, roles.get(id)])), add, remove },
  } as unknown as GuildMember;
  return { member, add, remove };
}

describe('applyJobRoles', () => {
  it('gives ordinary mapped roles as before', async () => {
    const config = jobRolesConfigSchema.parse({ unlinkedRoleId: UNLINKED });
    const { member, add } = fakeMember([]);
    expect(await applyJobRoles(member, config, null, 'test')).toEqual({ added: 1, removed: 0 });
    expect(add).toHaveBeenCalledWith([UNLINKED], expect.any(String));
  });

  it('never gives a staff role, even when it is mapped', async () => {
    // A Manage Server user mapped "unlinked" to the Admin role.
    const config = jobRolesConfigSchema.parse({ unlinkedRoleId: ADMIN });
    const { member, add } = fakeMember([]);
    expect(await applyJobRoles(member, config, null, 'test')).toEqual({ added: 0, removed: 0 });
    expect(add).not.toHaveBeenCalled();
  });

  it('still removes a mapped staff role when the player loses that job', async () => {
    // A sergeant rank role with Ban Members: demotion in game must still take it away.
    const config = jobRolesConfigSchema.parse({
      verifiedRoleId: VERIFIED,
      departments: [{ job: 'police', roleId: MODS }],
    });
    // Linked, no longer in the police job, but still holds the mapped staff role.
    const { member, remove, add } = fakeMember([MODS]);
    const result = await applyJobRoles(member, config, { linked: true, jobs: [] }, 'test');
    expect(result).toEqual({ added: 1, removed: 1 });
    expect(remove).toHaveBeenCalledWith([MODS], expect.any(String));
    expect(add).toHaveBeenCalledWith([VERIFIED], expect.any(String));
  });

  it('does not give a mapped staff role to a player who joins that job', async () => {
    const config = jobRolesConfigSchema.parse({
      departments: [{ job: 'police', roleId: MODS }],
    });
    const { member, add } = fakeMember([]);
    const result = await applyJobRoles(
      member,
      config,
      { linked: true, jobs: [{ job: 'police', workplace: '', grade: 'cadet', level: 0 }] },
      'test',
    );
    expect(result.added).toBe(0);
    expect(add).not.toHaveBeenCalledWith(expect.arrayContaining([MODS]), expect.any(String));
  });
});
