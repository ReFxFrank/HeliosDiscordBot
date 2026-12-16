import { describe, expect, it } from 'vitest';
import {
  actorCanAssign,
  assignableRoleError,
  channelError,
  dangerousPermissionNames,
  mentionRoleError,
  type GuildRoleInfo,
} from './guild-target-rules';

const GUILD = '900000000000000000';
const ADMINISTRATOR = (1n << 3n).toString();
const BAN_MEMBERS = (1n << 2n).toString();
// What Discord gives a role made in the client (includes Mention @everyone).
const DISCORD_DEFAULT = '2248473465835073';

const roles: GuildRoleInfo[] = [
  { id: GUILD, name: '@everyone', position: 0, managed: false, permissions: DISCORD_DEFAULT },
  { id: 'live', name: 'Live now', position: 2, managed: false, permissions: DISCORD_DEFAULT },
  { id: 'mod', name: 'Mod', position: 5, managed: false, permissions: BAN_MEMBERS },
  { id: 'admin', name: 'Admin', position: 8, managed: false, permissions: ADMINISTRATOR },
  { id: 'bot', name: 'Some Bot', position: 9, managed: true, permissions: '0' },
  { id: 'senior', name: 'Senior', position: 6, managed: false, permissions: '0' },
];

describe('dangerousPermissionNames', () => {
  it('names staff permissions and ignores Discord’s defaults', () => {
    expect(dangerousPermissionNames(DISCORD_DEFAULT)).toEqual([]);
    expect(dangerousPermissionNames(ADMINISTRATOR)).toEqual(['Administrator']);
    expect(dangerousPermissionNames('not a number')).toEqual([]);
  });
});

describe('channelError / mentionRoleError', () => {
  it('accepts only ids that belong to this server', () => {
    expect(channelError('c1', [{ id: 'c1' }])).toBeNull();
    expect(channelError('elsewhere', [{ id: 'c1' }])).toMatch(/isn’t in this server/);
    expect(mentionRoleError('live', roles)).toBeNull();
    expect(mentionRoleError('foreign', roles)).toMatch(/isn’t in this server/);
  });
});

describe('assignableRoleError', () => {
  const base = { guildId: GUILD, roles, actor: null, label: 'live role' };

  it('accepts an ordinary role of this server', () => {
    expect(assignableRoleError({ ...base, roleId: 'live' })).toBeNull();
  });

  it('refuses other servers’ roles, @everyone, managed and staff roles', () => {
    expect(assignableRoleError({ ...base, roleId: 'foreign' })).toMatch(/isn’t a role in this/);
    expect(assignableRoleError({ ...base, roleId: GUILD })).toMatch(/isn’t a role in this/);
    expect(assignableRoleError({ ...base, roleId: 'bot' })).toMatch(/managed by an integration/);
    expect(assignableRoleError({ ...base, roleId: 'admin' })).toMatch(/has Administrator/);
    expect(assignableRoleError({ ...base, roleId: 'mod' })).toMatch(/has Ban Members/);
  });

  it('refuses a newly picked role at or above the saver’s own highest role', () => {
    const actor = { userId: 'u', ownerId: 'owner', roleIds: ['live'] };
    expect(assignableRoleError({ ...base, roleId: 'senior', actor })).toMatch(
      /at or above your highest role/,
    );
    expect(assignableRoleError({ ...base, roleId: 'live', actor })).toMatch(
      /at or above your highest role/,
    );
  });
});

describe('actorCanAssign', () => {
  const senior = roles.find((r) => r.id === 'senior')!;

  it('lets the owner and Administrators pick any role', () => {
    expect(actorCanAssign({ userId: 'o', ownerId: 'o', roleIds: [] }, senior, roles, GUILD)).toBe(
      true,
    );
    expect(
      actorCanAssign({ userId: 'a', ownerId: 'o', roleIds: ['admin'] }, senior, roles, GUILD),
    ).toBe(true);
  });

  it('needs a higher role than the one being picked otherwise', () => {
    expect(
      actorCanAssign({ userId: 'm', ownerId: 'o', roleIds: ['mod'] }, senior, roles, GUILD),
    ).toBe(false);
    expect(
      actorCanAssign({ userId: 'm', ownerId: 'o', roleIds: ['mod'] }, roles[1]!, roles, GUILD),
    ).toBe(true);
  });
});
