'use client';

import { useState, useTransition, type ReactNode } from 'react';
import { Trash2 } from 'lucide-react';
import { addBlacklist, removeBlacklist, setGlobalModule } from '../lib/admin-actions';
import { GlassCard } from './ui/glass-card';
import { Switch } from './ui/switch';
import { Badge } from './ui/badge';
import { buttonClass } from './ui/button';
import { EmptyState } from './ui/empty-state';
import { Field, SaveBar, inputClass, monoInputClass, type SaveStatus } from './ui/form';
import './discord/admin.css';

export interface FeatureItem {
  module: string;
  name: string;
  group: string;
}

export interface BlacklistEntry {
  id: string;
  type: 'GUILD' | 'USER';
  targetId: string;
  reason: string | null;
  createdAt: string;
}

export function AdminPanel({
  blacklist,
  features,
  disabledModules,
  children,
}: {
  blacklist: BlacklistEntry[];
  features: FeatureItem[];
  disabledModules: string[];
  /** The audit log, set beside the blacklist. */
  children?: ReactNode;
}) {
  const [pending, startTransition] = useTransition();

  // --- Global feature flags ---
  const [disabled, setDisabled] = useState<Set<string>>(() => new Set(disabledModules));

  function toggleModule(module: string, enable: boolean): void {
    setDisabled((prev) => {
      const next = new Set(prev);
      if (enable) next.delete(module);
      else next.add(module);
      return next;
    });
    startTransition(async () => {
      const result = await setGlobalModule(module, enable);
      if (!result.ok) {
        // Revert the optimistic toggle on failure.
        setDisabled((prev) => {
          const next = new Set(prev);
          if (enable) next.add(module);
          else next.delete(module);
          return next;
        });
      }
    });
  }

  // --- Blacklist add ---
  const [blType, setBlType] = useState<'GUILD' | 'USER'>('USER');
  const [blTargetId, setBlTargetId] = useState('');
  const [blReason, setBlReason] = useState('');
  const [blStatus, setBlStatus] = useState<SaveStatus>('idle');

  function submitBlacklist(): void {
    const targetId = blTargetId.trim();
    if (!targetId) {
      setBlStatus('error');
      return;
    }
    startTransition(async () => {
      const result = await addBlacklist(blType, targetId, blReason.trim() || null);
      if (result.ok) {
        setBlTargetId('');
        setBlReason('');
        setBlStatus('saved');
      } else {
        setBlStatus('error');
      }
    });
  }

  function remove(type: 'GUILD' | 'USER', targetId: string): void {
    startTransition(async () => {
      await removeBlacklist(type, targetId);
    });
  }

  const running = features.filter((f) => !disabled.has(f.module)).length;
  const groups = [...new Set(features.map((f) => f.group))];

  return (
    <div className="flex flex-col gap-6">
      <GlassCard className="overflow-hidden">
        <section aria-labelledby="admin-modules">
          <div className="n-card-h">
            <div>
              <h2 id="admin-modules" className="n-h2">
                Modules, everywhere
              </h2>
              <p className="n-hint">
                Turn a module off to disable it for <strong>every</strong> server at once: commands
                and background behaviour both stop. Takes effect within ~30s.
              </p>
            </div>
            <Badge tone={running === features.length ? 'success' : 'warning'}>
              {running} of {features.length} running
            </Badge>
          </div>
          {/* One sluice per module: water runs through the ones that are on. */}
          <div className="dam" aria-hidden="true">
            {features.map((f) => (
              <i key={f.module} data-on={!disabled.has(f.module)} />
            ))}
          </div>
          <div className="groups">
            {groups.map((group) => (
              <div key={group} className="group">
                <h3 className="n-hint">{group}</h3>
                {features
                  .filter((f) => f.group === group)
                  .map((feature) => {
                    const on = !disabled.has(feature.module);
                    return (
                      <div key={feature.module} className="feature" data-on={on}>
                        <span>{feature.name}</span>
                        {!on && <Badge tone="warning">Off everywhere</Badge>}
                        <Switch
                          checked={on}
                          onChange={(next) => toggleModule(feature.module, next)}
                          label={`Toggle ${feature.name}`}
                        />
                      </div>
                    );
                  })}
              </div>
            ))}
          </div>
        </section>
      </GlassCard>

      <div className="pair">
        <GlassCard className="overflow-hidden">
          <section aria-labelledby="admin-blocked">
            <div className="n-card-h">
              <div>
                <h2 id="admin-blocked" className="n-h2">
                  Blacklist
                </h2>
                <p className="n-hint">
                  Blacklisted guilds and users are refused by the bot on every command.
                </p>
              </div>
            </div>

            <div className="flex flex-col gap-4 p-5">
              <div className="n-seg self-start" role="group" aria-label="Type">
                {(['USER', 'GUILD'] as const).map((type) => (
                  <button
                    key={type}
                    type="button"
                    aria-pressed={blType === type}
                    onClick={() => {
                      setBlType(type);
                      setBlStatus('idle');
                    }}
                  >
                    {type === 'USER' ? 'A person' : 'A server'}
                  </button>
                ))}
              </div>
              <Field label="Target ID" hint="The user or guild snowflake to block.">
                <input
                  className={monoInputClass}
                  value={blTargetId}
                  onChange={(e) => {
                    setBlTargetId(e.target.value);
                    setBlStatus('idle');
                  }}
                  placeholder="123456789012345678"
                />
              </Field>
              <Field label="Reason" hint="Optional. Shown in this list only.">
                <input
                  className={inputClass}
                  value={blReason}
                  onChange={(e) => {
                    setBlReason(e.target.value);
                    setBlStatus('idle');
                  }}
                  placeholder="Spam / abuse"
                />
              </Field>
              <SaveBar
                pending={pending}
                status={blStatus}
                onSave={submitBlacklist}
                label="Add to blacklist"
                savedMessage="Added."
              />
            </div>

            {blacklist.length === 0 ? (
              <EmptyState compact art="pad" title="Nothing blacklisted" />
            ) : (
              <ul className="blocked">
                {blacklist.map((entry) => (
                  <li key={entry.id}>
                    <Badge>{entry.type === 'USER' ? 'Person' : 'Server'}</Badge>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-mono">{entry.targetId}</p>
                      {entry.reason && <p className="n-hint truncate">{entry.reason}</p>}
                    </div>
                    <button
                      type="button"
                      onClick={() => remove(entry.type, entry.targetId)}
                      disabled={pending}
                      title="Remove"
                      aria-label={`Remove ${entry.targetId}`}
                      className={buttonClass('ghost', 'sm')}
                    >
                      <Trash2 aria-hidden className="h-4 w-4" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </GlassCard>
        {children}
      </div>
    </div>
  );
}

/** Small stat tile used in the admin overview row. */
export function StatCard({ label, value }: { label: string; value: number }) {
  return (
    <GlassCard className="flex flex-col gap-1 p-5">
      <span className="text-xs font-medium text-[var(--color-fg-muted)]">{label}</span>
      <span className="text-2xl font-semibold text-[var(--color-fg)]">
        {value.toLocaleString()}
      </span>
    </GlassCard>
  );
}
