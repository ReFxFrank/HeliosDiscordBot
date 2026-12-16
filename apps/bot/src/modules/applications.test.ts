import { PermissionFlagsBits } from 'discord.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// One in-memory submission standing in for the database row.
const db = vi.hoisted(() => ({
  row: null as null | {
    id: string;
    guildId: string;
    userId: string;
    status: string;
    form: { name: string; approveRoleId: string | null };
    reviewerId?: string | null;
    channelId?: string | null;
    messageId?: string | null;
  },
  updates: 0,
}));

vi.mock('@refx/database', () => ({
  prisma: {
    guildModuleConfig: {
      findUnique: vi.fn(async () => ({ config: { modLogChannelId: '400000000000000001' } })),
    },
    applicationSubmission: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) =>
        db.row && db.row.id === where.id ? { ...db.row } : null,
      ),
      updateMany: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { id: string; guildId: string; status: string };
          data: { status: string; reviewerId: string };
        }) => {
          const row = db.row;
          if (
            !row ||
            row.id !== where.id ||
            row.guildId !== where.guildId ||
            row.status !== where.status
          ) {
            return { count: 0 };
          }
          row.status = data.status;
          row.reviewerId = data.reviewerId;
          db.updates += 1;
          return { count: 1 };
        },
      ),
    },
  },
}));

import { decideApplication } from './applications';

// Side effects read the row back; with no guild/channel they only try the DM.
const send = vi.fn(async () => undefined);
const deps = {
  client: {
    guilds: { cache: new Map() },
    users: { fetch: vi.fn(async () => ({ send })) },
  },
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
} as unknown as Parameters<typeof decideApplication>[1];

const base = { submissionId: 's1', reviewerId: 'staff', note: null };

describe('decideApplication', () => {
  beforeEach(() => {
    db.row = {
      id: 's1',
      guildId: 'g1',
      userId: 'applicant',
      status: 'PENDING',
      form: { name: 'Staff', approveRoleId: null },
    };
    db.updates = 0;
    send.mockClear();
  });

  it('records a decision and tells the applicant once', async () => {
    const result = await decideApplication({ ...base, guildId: 'g1', status: 'APPROVED' }, deps);
    expect(result).toEqual({ ok: true, formName: 'Staff', applicantId: 'applicant' });
    expect(db.row?.status).toBe('APPROVED');
    expect(send).toHaveBeenCalledOnce();
  });

  it('lets only one of two simultaneous reviewers win', async () => {
    const [a, b] = await Promise.all([
      decideApplication({ ...base, guildId: 'g1', status: 'APPROVED' }, deps),
      decideApplication({ ...base, guildId: 'g1', status: 'DENIED' }, deps),
    ]);
    const wins = [a, b].filter((r) => 'ok' in r);
    expect(wins).toHaveLength(1);
    expect(db.updates).toBe(1);
    expect(send).toHaveBeenCalledOnce();
    const loser = [a, b].find((r) => 'error' in r) as { error: string };
    expect(loser.error).toMatch(/already (approved|denied)/);
  });

  it('won’t decide an application from another server', async () => {
    const result = await decideApplication({ ...base, guildId: 'g2', status: 'APPROVED' }, deps);
    expect(result).toEqual({ error: 'That application no longer exists.' });
    expect(db.row?.status).toBe('PENDING');
    expect(send).not.toHaveBeenCalled();
  });

  it('refuses one that was already decided', async () => {
    db.row!.status = 'DENIED';
    const result = await decideApplication({ ...base, guildId: 'g1', status: 'APPROVED' }, deps);
    expect(result).toEqual({ error: 'This application was already denied.' });
  });
});

describe('a staff approve-role held back for safety', () => {
  const STAFF_ROLE = '500000000000000001';
  const MOD_LOG = '400000000000000001';
  const REVIEW = '400000000000000002';

  function guildWith(reviewer: { manageRoles: boolean; top: number }) {
    const modLogSend = vi.fn(async () => undefined);
    const reviewEdit = vi.fn(async () => undefined);
    const addRole = vi.fn(async () => undefined);
    const guild = {
      id: 'g1',
      ownerId: 'owner',
      roles: {
        cache: new Map([
          [
            STAFF_ROLE,
            {
              id: STAFF_ROLE,
              position: 5,
              managed: false,
              // Kick Members: a staff power (lib/roleSafety).
              permissions: { has: (flag: bigint) => flag === PermissionFlagsBits.KickMembers },
            },
          ],
        ]),
      },
      members: {
        me: {
          permissions: { has: () => true },
          roles: { highest: { position: 10 } },
        },
        cache: new Map([
          [
            'staff',
            {
              id: 'staff',
              guild: { ownerId: 'owner' },
              permissions: {
                has: (flag: bigint) =>
                  reviewer.manageRoles && flag === PermissionFlagsBits.ManageRoles,
              },
              roles: { highest: { position: reviewer.top } },
            },
          ],
        ]),
        fetch: vi.fn(async () => ({ roles: { add: addRole } })),
      },
      channels: {
        cache: new Map<string, unknown>([
          [MOD_LOG, { id: MOD_LOG, guildId: 'g1', isTextBased: () => true, send: modLogSend }],
          [
            REVIEW,
            {
              id: REVIEW,
              guildId: 'g1',
              isTextBased: () => true,
              isDMBased: () => false,
              messages: { fetch: vi.fn(async () => ({ edit: reviewEdit })) },
            },
          ],
        ]),
      },
    };
    const guildDeps = {
      client: {
        guilds: { cache: new Map([['g1', guild]]) },
        users: { fetch: vi.fn(async () => ({ send, tag: 'applicant#0' })) },
      },
      logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
    } as unknown as Parameters<typeof decideApplication>[1];
    return { guildDeps, modLogSend, reviewEdit, addRole };
  }

  beforeEach(() => {
    db.row = {
      id: 's1',
      guildId: 'g1',
      userId: 'applicant',
      status: 'PENDING',
      form: { name: 'Staff', approveRoleId: STAFF_ROLE },
      channelId: REVIEW,
      messageId: 'm1',
    };
    send.mockClear();
  });

  it('tells the reviewer, the review message and the mod log', async () => {
    const { guildDeps, modLogSend, reviewEdit, addRole } = guildWith({
      manageRoles: false,
      top: 1,
    });
    const result = await decideApplication(
      { ...base, guildId: 'g1', status: 'APPROVED' },
      guildDeps,
    );
    expect(addRole).not.toHaveBeenCalled();
    expect(result).toMatchObject({ ok: true, roleNotice: expect.stringContaining(STAFF_ROLE) });
    expect((result as { roleNotice: string }).roleNotice).toContain('Kick Members');
    expect(modLogSend).toHaveBeenCalledOnce();
    expect(modLogSend).toHaveBeenCalledWith(
      expect.objectContaining({ allowedMentions: { parse: [] } }),
    );
    const edited = JSON.stringify(reviewEdit.mock.calls[0]);
    expect(edited).toContain('Role not given');
  });

  it('gives the role, with no notice, when the reviewer could give it by hand', async () => {
    const { guildDeps, modLogSend, addRole } = guildWith({ manageRoles: true, top: 9 });
    const result = await decideApplication(
      { ...base, guildId: 'g1', status: 'APPROVED' },
      guildDeps,
    );
    expect(addRole).toHaveBeenCalledWith(STAFF_ROLE, 'Application approved');
    expect(result).toEqual({ ok: true, formName: 'Staff', applicantId: 'applicant' });
    expect(modLogSend).not.toHaveBeenCalled();
  });
});
