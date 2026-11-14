import { describe, expect, it } from 'vitest';
import {
  autoMatchDepartment,
  desiredJobRoles,
  jobRolesConfigSchema,
  jobSyncBodySchema,
  managedJobRoles,
} from './jobRoles';

const id = (n: number) => `1000000000000000${String(n).padStart(2, '0')}`;

const config = jobRolesConfigSchema.parse({
  verifiedRoleId: id(1),
  unlinkedRoleId: id(2),
  departments: [
    {
      job: 'police',
      workplace: 'lspd',
      roleId: id(10),
      ranks: { chief: id(11), sergeant: id(12), pofficer: id(13) },
    },
    { job: 'ems', workplace: 'safd', roleId: id(20), ranks: { paramedic: id(21) } },
  ],
});

describe('desiredJobRoles', () => {
  it('gives only the no-account role when not linked', () => {
    expect([...desiredJobRoles(config, null)]).toEqual([id(2)]);
    expect([...desiredJobRoles(config, { linked: false, jobs: [] })]).toEqual([id(2)]);
  });

  it('gives Verified to a linked account without a department job', () => {
    expect([
      ...desiredJobRoles(config, {
        linked: true,
        jobs: [{ job: 'mechanic', workplace: '', grade: 'boss', level: 5 }],
      }),
    ]).toEqual([id(1)]);
  });

  it('gives the department and exact highest rank across characters', () => {
    const roles = desiredJobRoles(config, {
      linked: true,
      jobs: [
        { job: 'police', workplace: 'lspd', grade: 'pofficer', level: 2 },
        { job: 'police', workplace: 'lspd', grade: 'sergeant', level: 50 },
        { job: 'ems', workplace: 'safd', grade: 'paramedic', level: 10 },
        { job: 'police', workplace: 'sasp', grade: 'trooper', level: 5 },
      ],
    });
    expect([...roles].sort()).toEqual([id(1), id(10), id(12), id(20), id(21)].sort());
  });

  it('lists every role it manages and nothing else', () => {
    expect([...managedJobRoles(config)].sort()).toEqual(
      [id(1), id(2), id(10), id(11), id(12), id(13), id(20), id(21)].sort(),
    );
  });
});

describe('autoMatchDepartment', () => {
  it('matches the prefix and “Prefix｜Rank” role names', () => {
    const roles = [
      { id: id(1), name: 'LSPD' },
      { id: id(2), name: 'LSPD｜Chief' },
      { id: id(3), name: 'LSPD | Sergeant' },
      { id: id(4), name: 'BCSO｜Sergeant' },
      { id: id(5), name: 'Infirmary｜Head Doctor' },
    ];
    const lspd = autoMatchDepartment(
      {
        job: 'police',
        jobName: 'Police',
        workplace: 'lspd',
        workplaceName: 'Los Santos Police Department',
        grades: [
          { id: 'chief', name: 'Chief', level: 99 },
          { id: 'sergeant', name: 'Sergeant', level: 50 },
          { id: 'cadet', name: 'Cadet', level: 1 },
        ],
      },
      roles,
    );
    expect(lspd).toEqual({
      job: 'police',
      workplace: 'lspd',
      roleId: id(1),
      ranks: { chief: id(2), sergeant: id(3) },
    });
    const infirmary = autoMatchDepartment(
      {
        job: 'ems',
        jobName: 'EMS',
        workplace: 'prison',
        workplaceName: 'Prison',
        grades: [{ id: 'hdoc', name: 'Head Doctor', level: 5 }],
      },
      roles,
    );
    expect(infirmary.ranks).toEqual({ hdoc: id(5) });
  });
});

describe('jobSyncBodySchema', () => {
  it('accepts one user or a batch', () => {
    const user = { discordId: id(9), linked: true, jobs: [], at: 1 };
    expect(jobSyncBodySchema.parse(user)).toHaveLength(1);
    expect(jobSyncBodySchema.parse({ users: [user, { ...user, discordId: id(8) }] })).toHaveLength(
      2,
    );
    expect(jobSyncBodySchema.safeParse({ discordId: 'nope', linked: true, at: 1 }).success).toBe(
      false,
    );
  });
});
