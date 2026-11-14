import { z } from 'zod';

/**
 * Game Job Roles (JOB_ROLES module): the FiveM server tells the bot every
 * player's in-game jobs, and the bot gives the matching department and rank
 * roles in department Discords (Emergency Services, Government…). Roles follow
 * the game: hired, promoted, demoted or fired, the roles change to match.
 */

const snowflake = z.string().regex(/^\d{17,20}$/);
const gameId = z.string().trim().min(1).max(64);

// ── What the game sends ─────────────────────────────────────────────────────

export const gameJobSchema = z.object({
  job: gameId,
  /** Workplace id, or '' for jobs without workplaces. */
  workplace: z.string().trim().max(64).default(''),
  grade: gameId,
  level: z.number().int().min(-1_000_000).max(1_000_000).default(0),
});
export type GameJob = z.infer<typeof gameJobSchema>;

/**
 * The full current state for one Discord user (never a diff), so a repeat or
 * out-of-order delivery can't do damage. `at` (ms) orders deliveries.
 */
export const jobSyncUserSchema = z.object({
  discordId: snowflake,
  /** The Discord account is linked to a game account. */
  linked: z.boolean(),
  /** Jobs across all of the account's non-deleted characters. */
  jobs: z.array(gameJobSchema).max(200).default([]),
  at: z.number().int().positive(),
});
export type JobSyncUser = z.infer<typeof jobSyncUserSchema>;

export const jobSyncBodySchema = z.union([
  jobSyncUserSchema.transform((user) => [user]),
  z.object({ users: z.array(jobSyncUserSchema).min(1).max(500) }).transform((b) => b.users),
]);

/** Job definitions from the game, for the dashboard's role mapping. */
export const jobCatalogSchema = z.object({
  departments: z
    .array(
      z.object({
        job: gameId,
        jobName: z.string().trim().max(100),
        workplace: z.string().trim().max(64).default(''),
        workplaceName: z.string().trim().max(100).default(''),
        grades: z
          .array(
            z.object({ id: gameId, name: z.string().trim().max(100), level: z.number().int() }),
          )
          .max(100),
      }),
    )
    .max(500),
});
export type JobCatalog = z.infer<typeof jobCatalogSchema>;
export type JobCatalogDepartment = JobCatalog['departments'][number];

// ── Per-guild settings ──────────────────────────────────────────────────────

export const jobRoleDepartmentSchema = z.object({
  job: gameId,
  workplace: z.string().trim().max(64).default(''),
  /** Given to everyone in this department. */
  roleId: snowflake.nullable().default(null),
  /** Grade id → role, for the exact rank. */
  ranks: z.record(gameId, snowflake).default({}),
});
export type JobRoleDepartment = z.infer<typeof jobRoleDepartmentSchema>;

export const jobRolesConfigSchema = z.object({
  /** Given to anyone whose Discord is linked to a game account. */
  verifiedRoleId: snowflake.nullable().default(null),
  /** Given to people with no linked game account. */
  unlinkedRoleId: snowflake.nullable().default(null),
  /** Where role changes are logged. */
  logChannelId: snowflake.nullable().default(null),
  departments: z.array(jobRoleDepartmentSchema).max(200).default([]),
});
export type JobRolesConfig = z.infer<typeof jobRolesConfigSchema>;

export const departmentKey = (job: string, workplace: string) => `${job}/${workplace}`;

// ── Which roles someone should have ─────────────────────────────────────────

/** Every role the module manages in a guild (it never touches any other role). */
export function managedJobRoles(config: JobRolesConfig): Set<string> {
  const ids = new Set<string>();
  if (config.verifiedRoleId) ids.add(config.verifiedRoleId);
  if (config.unlinkedRoleId) ids.add(config.unlinkedRoleId);
  for (const department of config.departments) {
    if (department.roleId) ids.add(department.roleId);
    for (const roleId of Object.values(department.ranks)) ids.add(roleId);
  }
  return ids;
}

/**
 * The managed roles someone should hold. No linked account: just the
 * unlinked role. Linked: Verified, plus for each mapped department they work
 * in, the department role and the role for their highest grade there.
 */
export function desiredJobRoles(
  config: JobRolesConfig,
  user: Pick<JobSyncUser, 'linked' | 'jobs'> | null,
): Set<string> {
  const roles = new Set<string>();
  if (!user?.linked) {
    if (config.unlinkedRoleId) roles.add(config.unlinkedRoleId);
    return roles;
  }
  if (config.verifiedRoleId) roles.add(config.verifiedRoleId);
  for (const department of config.departments) {
    const best = user.jobs
      .filter((j) => j.job === department.job && j.workplace === department.workplace)
      .sort((a, b) => b.level - a.level)[0];
    if (!best) continue;
    if (department.roleId) roles.add(department.roleId);
    const rank = department.ranks[best.grade];
    if (rank) roles.add(rank);
  }
  return roles;
}

// ── Auto-match by role name (dashboard helper) ──────────────────────────────

/** Role-name prefixes for known workplaces ("LSPD｜Captain"). */
export const JOB_ROLE_PREFIXES: Record<string, string> = {
  lspd: 'LSPD',
  lscso: 'BCSO',
  bcso: 'BCSO',
  sasp: 'SASP',
  safd: 'EMS',
  'ems/prison': 'Infirmary',
  corrections: 'DOC',
  doj: 'DOJ',
  dattorney: "DA's Office",
  publicdefenders: 'Public Defenders',
  mayoroffice: "Mayor's Office",
  governorsoffice: "Governor's Office",
};

const normalize = (value: string) =>
  value.normalize('NFKC').toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, ' ').trim();

/** The name prefix for a department: the known map, else its workplace or job name. */
export function departmentPrefix(department: JobCatalogDepartment): string {
  return (
    JOB_ROLE_PREFIXES[`${department.job}/${department.workplace}`] ??
    JOB_ROLE_PREFIXES[department.workplace] ??
    (department.workplaceName || department.jobName)
  );
}

/**
 * Suggest a department's mapping from role names: the department role is
 * named like the prefix ("LSPD"), rank roles "LSPD｜Captain" (｜, | or -).
 */
export function autoMatchDepartment(
  department: JobCatalogDepartment,
  roles: { id: string; name: string }[],
): JobRoleDepartment {
  const prefix = normalize(departmentPrefix(department));
  const byName = new Map(roles.map((role) => [normalize(role.name), role.id]));
  const ranks: Record<string, string> = {};
  for (const grade of department.grades) {
    const name = normalize(grade.name);
    for (const separator of ['|', ' | ', ' - ', ': ', ' ']) {
      const id = byName.get(`${prefix}${separator}${name}`);
      if (id) {
        ranks[grade.id] = id;
        break;
      }
    }
  }
  return {
    job: department.job,
    workplace: department.workplace,
    roleId: byName.get(prefix) ?? null,
    ranks,
  };
}
