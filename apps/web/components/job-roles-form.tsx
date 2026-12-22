'use client';

import { useCallback, useEffect, useMemo, useState, useTransition } from 'react';
import { Wand2 } from 'lucide-react';
import {
  autoMatchDepartment,
  departmentKey,
  departmentPrefix,
  jobRolesConfigSchema,
  type JobCatalogDepartment,
  type JobRoleDepartment,
  type JobRolesConfig,
} from '@refx/shared';
import type { ChannelOption, RoleOption } from '../lib/discord-guild';
import { checkJobRolesSetup, resyncJobRoles, saveJobRolesConfig } from '../lib/config-actions';
import { ChannelSelect, RoleSelect } from './ui/entity-select';
import { GlassCard } from './ui/glass-card';
import { SettingsSection } from './ui/settings-section';
import { Field, SaveBar, type SaveStatus } from './ui/form';
import { useUnsaved } from './ui/unsaved';
import { buttonClass } from './ui/button';
import { EmptyState } from './ui/empty-state';

export function JobRolesForm({
  guildId,
  initial,
  enabled,
  catalog,
  catalogUpdatedAt,
  syncedUsers,
  roles,
  channels,
}: {
  guildId: string;
  initial: JobRolesConfig;
  enabled: boolean;
  catalog: JobCatalogDepartment[];
  catalogUpdatedAt: string | null;
  syncedUsers: number;
  roles: RoleOption[];
  channels: ChannelOption[];
}) {
  const [config, setConfig] = useState<JobRolesConfig>(initial);
  const [unsaved, markSaved] = useUnsaved(config);
  const [status, setStatus] = useState<SaveStatus>('idle');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [setup, setSetup] = useState<{ checking: boolean; problems: string[]; error?: string }>({
    checking: true,
    problems: [],
  });

  const runCheck = useCallback(() => {
    setSetup((prev) => ({ ...prev, checking: true }));
    void checkJobRolesSetup(guildId)
      .then((result) =>
        setSetup({ checking: false, problems: result.problems, error: result.error }),
      )
      .catch(() =>
        setSetup({ checking: false, problems: [], error: 'The setup couldn’t be checked.' }),
      );
  }, [guildId]);

  useEffect(() => runCheck(), [runCheck]);

  const byKey = useMemo(
    () => new Map(config.departments.map((d) => [departmentKey(d.job, d.workplace), d])),
    [config.departments],
  );

  // Departments from the game, plus any saved mapping the game no longer lists.
  const departments = useMemo(() => {
    const listed = catalog.map((d) => ({ department: d, known: true }));
    const extra = config.departments
      .filter((d) => !catalog.some((c) => c.job === d.job && c.workplace === d.workplace))
      .map((d) => ({
        department: {
          job: d.job,
          jobName: d.job,
          workplace: d.workplace,
          workplaceName: d.workplace,
          grades: [],
        },
        known: false,
      }));
    return [...listed, ...extra];
  }, [catalog, config.departments]);

  function touch(next: JobRolesConfig): void {
    setConfig(next);
    setStatus('idle');
    setError(null);
  }

  function setDepartment(job: string, workplace: string, change: Partial<JobRoleDepartment>): void {
    const key = departmentKey(job, workplace);
    const current = byKey.get(key) ?? { job, workplace, roleId: null, ranks: {} };
    const next = { ...current, ...change };
    const empty = !next.roleId && Object.keys(next.ranks).length === 0;
    // In its old place, so putting a role back leaves nothing to save.
    const kept = config.departments.flatMap((d) =>
      departmentKey(d.job, d.workplace) !== key ? [d] : empty ? [] : [next],
    );
    touch({ ...config, departments: empty || byKey.has(key) ? kept : [...kept, next] });
  }

  function autoMatch(): void {
    const matched = catalog
      .map((department) => autoMatchDepartment(department, roles))
      .filter((d) => d.roleId || Object.keys(d.ranks).length > 0);
    const keep = config.departments.filter(
      (d) => !matched.some((m) => m.job === d.job && m.workplace === d.workplace),
    );
    const verified =
      config.verifiedRoleId ?? roles.find((r) => r.name.toLowerCase() === 'verified')?.id ?? null;
    touch({ ...config, verifiedRoleId: verified, departments: [...keep, ...matched] });
    const ranks = matched.reduce((n, d) => n + Object.keys(d.ranks).length, 0);
    setNotice(
      `Matched ${matched.length} department${matched.length === 1 ? '' : 's'} and ${ranks} rank roles by name. Check them, then save.`,
    );
  }

  function save(): void {
    const parsed = jobRolesConfigSchema.safeParse(config);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Check the settings.');
      setStatus('error');
      return;
    }
    startTransition(async () => {
      const result = await saveJobRolesConfig(guildId, parsed.data);
      setError(result.ok ? null : (result.error ?? 'Could not save.'));
      if (result.ok) markSaved(config);
      setStatus(result.ok ? 'saved' : 'error');
      if (result.ok) runCheck();
    });
  }

  function resync(): void {
    setNotice('Resyncing everyone… this can take a minute on a big server.');
    startTransition(async () => {
      const result = await resyncJobRoles(guildId);
      setNotice(result.ok ? (result.message ?? 'Done.') : (result.error ?? 'Resync failed.'));
    });
  }

  return (
    <div className="flex flex-col gap-4">
      {!enabled && (
        <GlassCard className="border-[var(--color-warning)]/30 p-4 text-sm text-[var(--color-fg-secondary)]">
          The module is off, so nobody’s roles change yet. Map the roles below, save, then turn it
          on from the Overview page.
        </GlassCard>
      )}

      <GlassCard className="flex flex-wrap items-center gap-x-6 gap-y-2 p-4 text-sm text-[var(--color-fg-secondary)]">
        <span>
          Game job list:{' '}
          {catalogUpdatedAt ? (
            <b className="text-[var(--color-fg)]">{catalog.length} departments</b>
          ) : (
            <b className="text-[var(--color-warning)]">not received yet</b>
          )}
          {catalogUpdatedAt && (
            <span className="text-[var(--color-fg-muted)]">
              {' '}
              · updated {new Date(catalogUpdatedAt).toLocaleString()}
            </span>
          )}
        </span>
        <span>
          Players synced: <b className="text-[var(--color-fg)]">{syncedUsers}</b>
        </span>
        <div className="ml-auto flex gap-2">
          <button
            type="button"
            disabled={pending || catalog.length === 0}
            onClick={autoMatch}
            className={buttonClass('secondary', 'md')}
          >
            <Wand2 className="h-4 w-4" /> Auto-match by name
          </button>
          <button
            type="button"
            disabled={pending || !enabled}
            onClick={resync}
            className={buttonClass('secondary', 'md')}
          >
            Resync everyone
          </button>
        </div>
      </GlassCard>
      {notice && <p className="text-sm text-[var(--color-fg-secondary)]">{notice}</p>}

      <GlassCard
        className={`flex flex-col gap-2 p-4 text-sm ${setup.problems.length > 0 || setup.error ? 'border-[var(--color-warning)]/40' : ''}`}
      >
        <div className="flex items-center justify-between gap-3">
          <p className="font-medium text-[var(--color-fg)]">Setup check</p>
          <button
            type="button"
            disabled={setup.checking}
            onClick={runCheck}
            className="text-xs text-[var(--color-fg-muted)] hover:text-[var(--color-fg)] disabled:opacity-50"
          >
            {setup.checking ? 'Checking…' : 'Check again'}
          </button>
        </div>
        {setup.error && <p className="text-[var(--color-warning)]">{setup.error}</p>}
        {!setup.checking && !setup.error && setup.problems.length === 0 && (
          <p className="text-[var(--color-success)]">
            All good: the bot can manage every mapped role and post in the log channel.
          </p>
        )}
        {setup.problems.length > 0 && (
          <ul className="flex list-disc flex-col gap-1 pl-5 text-[var(--color-fg-secondary)]">
            {setup.problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        )}
      </GlassCard>

      <SettingsSection
        title="General"
        description="Roles for everyone, and where changes are logged."
      >
        <div className="grid gap-4 md:grid-cols-3">
          <Field label="Verified role" hint="Anyone whose Discord is linked to a game account.">
            <RoleSelect
              roles={roles}
              placeholder="None"
              selected={config.verifiedRoleId ? [config.verifiedRoleId] : []}
              onChange={(ids) => touch({ ...config, verifiedRoleId: ids[0] ?? null })}
            />
          </Field>
          <Field
            label="No game account role"
            hint="People whose Discord isn’t linked (e.g. Civilian / Unverified)."
          >
            <RoleSelect
              roles={roles}
              placeholder="None"
              selected={config.unlinkedRoleId ? [config.unlinkedRoleId] : []}
              onChange={(ids) => touch({ ...config, unlinkedRoleId: ids[0] ?? null })}
            />
          </Field>
          <Field label="Log channel" hint="Every role change is posted here.">
            <ChannelSelect
              channels={channels}
              only="text"
              placeholder="None"
              selected={config.logChannelId ? [config.logChannelId] : []}
              onChange={(ids) => touch({ ...config, logChannelId: ids[0] ?? null })}
            />
          </Field>
        </div>
        <p className="mt-3 text-xs text-[var(--color-fg-muted)]">
          The bot’s own role must sit above every role here, or it can’t give or take them (it says
          so in the log channel).
        </p>
      </SettingsSection>

      {departments.length === 0 && (
        <GlassCard>
          <EmptyState
            art="pad"
            title="No departments yet"
            description="They appear once the city sends its job list (when the sync resource starts)."
          />
        </GlassCard>
      )}

      {departments.map(({ department, known }) => {
        const mapping = byKey.get(departmentKey(department.job, department.workplace));
        const title = department.workplaceName
          ? `${department.workplaceName} (${department.jobName})`
          : department.jobName;
        const grades = [...department.grades].sort((a, b) => b.level - a.level);
        return (
          <SettingsSection
            key={departmentKey(department.job, department.workplace)}
            title={title}
            description={`${department.job}${department.workplace ? ` / ${department.workplace}` : ''} · roles named “${departmentPrefix(department)}｜Rank”${known ? '' : ' · no longer in the game’s list'}`}
            defaultOpen={Boolean(mapping)}
          >
            <div className="flex flex-col gap-3">
              <div className="max-w-md">
                <Field label="Department role" hint="Everyone in this department.">
                  <RoleSelect
                    roles={roles}
                    placeholder="None"
                    selected={mapping?.roleId ? [mapping.roleId] : []}
                    onChange={(ids) =>
                      setDepartment(department.job, department.workplace, {
                        roleId: ids[0] ?? null,
                      })
                    }
                  />
                </Field>
              </div>
              {grades.map((grade) => (
                <div key={grade.id} className="grid items-center gap-3 md:grid-cols-[220px_1fr]">
                  <span className="text-sm text-[var(--color-fg-secondary)]">
                    {grade.name}{' '}
                    <span className="text-xs text-[var(--color-fg-subtle)]">
                      level {grade.level}
                    </span>
                  </span>
                  <RoleSelect
                    roles={roles}
                    placeholder="No role"
                    selected={mapping?.ranks[grade.id] ? [mapping.ranks[grade.id] as string] : []}
                    onChange={(ids) => {
                      const ranks = { ...(mapping?.ranks ?? {}) };
                      if (ids[0]) ranks[grade.id] = ids[0];
                      else delete ranks[grade.id];
                      setDepartment(department.job, department.workplace, { ranks });
                    }}
                  />
                </div>
              ))}
            </div>
          </SettingsSection>
        );
      })}

      <div className="flex flex-col gap-2 pt-1">
        {error && <p className="text-sm text-[var(--color-danger)]">{error}</p>}
        <SaveBar pending={pending} status={status} unsaved={unsaved} onSave={save} />
      </div>
    </div>
  );
}
