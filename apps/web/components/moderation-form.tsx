'use client';

import { useState, useTransition } from 'react';
import { Plus, Trash2, TriangleAlert } from 'lucide-react';
import {
  BRAND,
  ESCALATION_ACTIONS,
  type EscalationAction,
  type ModerationConfig,
} from '@refx/shared';
import type { ChannelOption, RoleOption } from '../lib/discord-guild';
import { saveModerationConfig } from '../lib/config-actions';
import { Switch } from './ui/switch';
import { buttonClass } from './ui/button';
import { ChannelSelect, RoleSelect } from './ui/entity-select';
import './discord/modules.css';
import { Field, SaveBar, inputClass, type SaveStatus } from './ui/form';
import { useUnsaved } from './ui/unsaved';

const ACTION_LABELS: Record<EscalationAction, string> = {
  timeout: 'Time out',
  kick: 'Kick',
  ban: 'Ban',
};

/** Friendly presets for the "delete message history on ban" window (seconds). */
const DELETE_PRESETS: { value: number; label: string }[] = [
  { value: 0, label: "Don't delete any" },
  { value: 3_600, label: 'Previous 1 hour' },
  { value: 21_600, label: 'Previous 6 hours' },
  { value: 43_200, label: 'Previous 12 hours' },
  { value: 86_400, label: 'Previous 24 hours' },
  { value: 259_200, label: 'Previous 3 days' },
  { value: 604_800, label: 'Previous 7 days' },
];

/** Walks one member up the warnings, using the rules as they are on screen. */
function TryIt({ rungs }: { rungs: ModerationConfig['escalation'] }) {
  const [warns, setWarns] = useState(0);
  const top = Math.min(20, Math.max(3, ...rungs.map((r) => r.threshold)));
  // The bot acts on the rule whose number matches exactly, so this does too.
  const rung = rungs.find((r) => r.threshold === warns);
  const what =
    warns === 0
      ? 'Give a warning to see what happens.'
      : rung
        ? rung.action === 'timeout'
          ? `Warning ${warns}: timed out for ${rung.durationMinutes} minutes.`
          : `Warning ${warns}: ${rung.action === 'ban' ? 'banned' : 'kicked'}.`
        : `Warning ${warns}: just the warning.`;
  return (
    <div className="flex flex-col gap-3">
      <div className="dx-actions">
        <span className="mr-auto text-sm font-medium">Try it</span>
        <button
          type="button"
          onClick={() => setWarns(0)}
          className={buttonClass('secondary', 'sm')}
        >
          Start over
        </button>
        <button
          type="button"
          onClick={() => setWarns((n) => n + 1)}
          disabled={warns >= top}
          className={buttonClass('secondary', 'sm')}
        >
          <TriangleAlert aria-hidden className="h-3.5 w-3.5" /> Give a warning
        </button>
      </div>
      <div className="dx-warns" aria-hidden="true">
        {Array.from({ length: top }, (_, i) => i + 1).map((n) => (
          <span key={n} data-on={n <= warns} data-step={rungs.some((r) => r.threshold === n)}>
            {n}
          </span>
        ))}
      </div>
      <p role="status" className="dx-hint">
        {what}
      </p>
    </div>
  );
}

export function ModerationForm({
  guildId,
  initial,
  roles,
  channels,
}: {
  guildId: string;
  initial: ModerationConfig;
  roles: RoleOption[];
  channels: ChannelOption[];
}) {
  const [config, setConfig] = useState<ModerationConfig>(initial);
  const [unsaved, markSaved] = useUnsaved(config);
  const [status, setStatus] = useState<SaveStatus>('idle');
  const [pending, startTransition] = useTransition();

  function update<K extends keyof ModerationConfig>(key: K, value: ModerationConfig[K]): void {
    setConfig((prev) => ({ ...prev, [key]: value }));
    setStatus('idle');
  }

  function addRung(): void {
    const nextThreshold = config.escalation.reduce((max, r) => Math.max(max, r.threshold), 0) + 1;
    update('escalation', [
      ...config.escalation,
      { threshold: nextThreshold, action: 'timeout', durationMinutes: 60 },
    ]);
  }

  function updateRung(
    index: number,
    partial: Partial<ModerationConfig['escalation'][number]>,
  ): void {
    update(
      'escalation',
      config.escalation.map((rung, i) => (i === index ? { ...rung, ...partial } : rung)),
    );
  }

  function removeRung(index: number): void {
    update(
      'escalation',
      config.escalation.filter((_, i) => i !== index),
    );
  }

  function save(): void {
    startTransition(async () => {
      // Persist the ladder sorted by threshold so rungs read top-to-bottom.
      const payload: ModerationConfig = {
        ...config,
        escalation: [...config.escalation].sort((a, b) => a.threshold - b.threshold),
      };
      const result = await saveModerationConfig(guildId, payload);
      if (result.ok) {
        markSaved(payload);
        // Unless something changed while it saved: that isn't saved yet.
        setConfig((now) => (now === config ? payload : now));
      }
      setStatus(result.ok ? 'saved' : 'error');
    });
  }

  return (
    <div className="dx-page">
      <div className="dx-split">
        <div className="dx-col">
          <section className="n-card" aria-label="Who does what">
            <div className="dx-head">
              <div>
                <h2 className="n-h2">Who does what</h2>
                <p>Administrators are always bot masters.</p>
              </div>
            </div>
            <div className="dx-form">
              <div className="flex flex-col gap-5">
                <Field
                  label="Admin roles"
                  hint={`Full access to ${BRAND.name}'s configuration and moderation.`}
                >
                  <RoleSelect
                    roles={roles}
                    multiple
                    selected={config.adminRoleIds}
                    onChange={(ids) => update('adminRoleIds', ids)}
                  />
                </Field>
                <Field label="Moderator roles" hint="Can warn, mute, kick, and ban.">
                  <RoleSelect
                    roles={roles}
                    multiple
                    selected={config.modRoleIds}
                    onChange={(ids) => update('modRoleIds', ids)}
                  />
                </Field>
              </div>
              <div>
                <Field
                  label="Immune roles"
                  hint="Moderation commands refuse to target these members."
                >
                  <RoleSelect
                    roles={roles}
                    multiple
                    selected={config.immuneRoleIds}
                    onChange={(ids) => update('immuneRoleIds', ids)}
                  />
                </Field>
              </div>
            </div>
          </section>
          <section className="n-card" aria-label="Logging, bans and messages">
            <div className="dx-head">
              <div>
                <h2 className="n-h2">Logging, bans and messages</h2>
                <p>Where cases are posted and what happens to the member.</p>
              </div>
            </div>
            <div className="dx-form">
              <div className="dx-two">
                <Field
                  label="Mod-log channel"
                  hint="Every case (warn, mute, kick, ban…) is posted here."
                >
                  <ChannelSelect
                    channels={channels}
                    only="text"
                    placeholder="None"
                    selected={config.modLogChannelId ? [config.modLogChannelId] : []}
                    onChange={(ids) => update('modLogChannelId', ids[0] ?? null)}
                  />
                </Field>
                <Field label="Mute role" hint="Legacy mute role (native timeouts are preferred).">
                  <RoleSelect
                    roles={roles}
                    placeholder="None"
                    selected={config.muteRoleId ? [config.muteRoleId] : []}
                    onChange={(ids) => update('muteRoleId', ids[0] ?? null)}
                  />
                </Field>
              </div>
              <div>
                <Field label="Delete message history">
                  <div className="relative">
                    <select
                      className={inputClass}
                      value={config.deleteMessageSeconds}
                      onChange={(e) => update('deleteMessageSeconds', Number(e.target.value))}
                    >
                      {DELETE_PRESETS.map((preset) => (
                        <option key={preset.value} value={preset.value}>
                          {preset.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </Field>
              </div>
              <div className="flex items-center justify-between rounded-lg border border-[var(--color-line)] bg-[var(--color-surface-sunken)] px-3 py-2.5">
                <div>
                  <p className="text-sm text-[var(--color-fg)]">DM members on action</p>
                  <p className="text-xs text-[var(--color-fg-muted)]">
                    Send the reason to the member when actioned.
                  </p>
                </div>
                <Switch
                  checked={config.dmOnAction}
                  onChange={(next) => update('dmOnAction', next)}
                  label="DM members on action"
                />
              </div>
            </div>
          </section>
        </div>
        <div className="dx-col">
          <section className="n-card" aria-label="When warnings add up">
            <div className="dx-head">
              <div>
                <h2 className="n-h2">When warnings add up</h2>
                <p>Punish members when their active warn count reaches a number.</p>
              </div>
            </div>
            <div className="dx-form">
              <div className="flex flex-col gap-3">
                {config.escalation.length === 0 && (
                  <p className="text-sm text-[var(--color-fg-muted)]">
                    No escalation rules yet. Add one to auto-punish repeat offenders.
                  </p>
                )}
                {config.escalation.map((rung, index) => (
                  <div
                    key={index}
                    className="flex flex-wrap items-end gap-3 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface-sunken)] p-3"
                  >
                    <label className="flex flex-col gap-1.5">
                      <span className="text-xs font-medium text-[var(--color-fg-muted)]">
                        At warn #
                      </span>
                      <input
                        type="number"
                        min={1}
                        max={100}
                        className={`${inputClass} !w-24`}
                        value={rung.threshold}
                        onChange={(e) =>
                          updateRung(index, {
                            threshold: Math.min(100, Math.max(1, Number(e.target.value) || 1)),
                          })
                        }
                      />
                    </label>
                    <label className="flex flex-col gap-1.5">
                      <span className="text-xs font-medium text-[var(--color-fg-muted)]">
                        Action
                      </span>
                      <div className="relative">
                        <select
                          className={`${inputClass} !w-32`}
                          value={rung.action}
                          onChange={(e) =>
                            updateRung(index, { action: e.target.value as EscalationAction })
                          }
                        >
                          {ESCALATION_ACTIONS.map((action) => (
                            <option key={action} value={action}>
                              {ACTION_LABELS[action]}
                            </option>
                          ))}
                        </select>
                      </div>
                    </label>
                    {rung.action === 'timeout' && (
                      <label className="flex flex-col gap-1.5">
                        <span className="text-xs font-medium text-[var(--color-fg-muted)]">
                          Minutes
                        </span>
                        <input
                          type="number"
                          min={1}
                          max={40_320}
                          className={`${inputClass} !w-28`}
                          value={rung.durationMinutes}
                          onChange={(e) =>
                            updateRung(index, {
                              durationMinutes: Math.min(
                                40_320,
                                Math.max(1, Number(e.target.value) || 60),
                              ),
                            })
                          }
                        />
                      </label>
                    )}
                    <button
                      type="button"
                      onClick={() => removeRung(index)}
                      className={buttonClass(
                        'secondary',
                        'sm',
                        'ml-auto hover:border-[var(--color-danger)]/40 hover:text-[var(--color-danger)]',
                      )}
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Remove
                    </button>
                  </div>
                ))}
                {config.escalation.length < 20 && (
                  <button
                    type="button"
                    onClick={addRung}
                    className={buttonClass('secondary', 'md', 'w-fit')}
                  >
                    <Plus className="h-4 w-4" /> Add escalation rule
                  </button>
                )}
              </div>
              <TryIt rungs={config.escalation} />
            </div>
          </section>
        </div>
      </div>

      <SaveBar pending={pending} status={status} unsaved={unsaved} onSave={save} />
    </div>
  );
}
