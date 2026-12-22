'use client';

import { useState, useTransition } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import {
  STAT_COUNTER_LABELS,
  STAT_COUNTER_TYPES,
  type StatCounter,
  type StatCounterType,
  type StatsCountersConfig,
} from '@refx/shared';
import type { ChannelOption } from '../lib/discord-guild';
import { saveStatsCountersConfig } from '../lib/config-actions';
import { ChannelSelect } from './ui/entity-select';
import { buttonClass } from './ui/button';
import { Field, SaveBar, inputClass, type SaveStatus } from './ui/form';
import { useUnsaved } from './ui/unsaved';

const blank: StatCounter = { channelId: '', type: 'members', template: '{count} members' };

export function StatsCountersForm({
  guildId,
  initial,
  channels,
}: {
  guildId: string;
  initial: StatsCountersConfig;
  channels: ChannelOption[];
}) {
  const [config, setConfig] = useState<StatsCountersConfig>(initial);
  const [unsaved, markSaved] = useUnsaved(config);
  const [status, setStatus] = useState<SaveStatus>('idle');
  const [pending, startTransition] = useTransition();

  function patch(index: number, p: Partial<StatCounter>): void {
    setConfig((prev) => ({
      ...prev,
      counters: prev.counters.map((c, i) => (i === index ? { ...c, ...p } : c)),
    }));
    setStatus('idle');
  }

  function add(): void {
    setConfig((prev) => ({ ...prev, counters: [...prev.counters, { ...blank }] }));
    setStatus('idle');
  }

  function remove(index: number): void {
    setConfig((prev) => ({ ...prev, counters: prev.counters.filter((_, i) => i !== index) }));
    setStatus('idle');
  }

  function save(): void {
    startTransition(async () => {
      const cleaned = {
        ...config,
        counters: config.counters.filter((c) => c.channelId.trim()),
      };
      const result = await saveStatsCountersConfig(guildId, cleaned);
      if (result.ok) markSaved(config);
      setStatus(result.ok ? 'saved' : 'error');
    });
  }

  return (
    <div className="flex flex-col gap-5">
      <p className="text-xs text-[var(--color-fg-muted)]">
        Point each counter at a (usually voice) channel the bot can rename. Use{' '}
        <code className="font-mono">{'{count}'}</code> in the name template.
      </p>

      <div className="flex flex-col gap-3">
        {config.counters.map((counter, index) => (
          <div key={index} className="rounded-lg border border-[var(--color-line)] p-3">
            <div className="grid gap-2 sm:grid-cols-[1fr_140px_auto]">
              <ChannelSelect
                channels={channels}
                placeholder="None"
                selected={counter.channelId ? [counter.channelId] : []}
                onChange={(ids) => patch(index, { channelId: ids[0] ?? '' })}
              />
              <select
                className={inputClass}
                value={counter.type}
                onChange={(e) => patch(index, { type: e.target.value as StatCounterType })}
              >
                {STAT_COUNTER_TYPES.map((t) => (
                  <option key={t} value={t} className="bg-[var(--color-base-elevated)]">
                    {STAT_COUNTER_LABELS[t]}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => remove(index)}
                title="Remove"
                className="rounded-md border border-[var(--color-line)] p-1.5 text-[var(--color-fg-muted)] hover:text-[var(--color-danger)]"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
            <input
              className={`${inputClass} mt-2`}
              placeholder="{count} members"
              maxLength={100}
              value={counter.template}
              onChange={(e) => patch(index, { template: e.target.value })}
            />
          </div>
        ))}
        <button
          type="button"
          onClick={add}
          disabled={config.counters.length >= 10}
          className={buttonClass('secondary', 'sm', 'w-fit')}
        >
          <Plus className="h-3.5 w-3.5" /> Add counter
        </button>
      </div>

      <Field label="Refresh interval (minutes)" hint="5–1440. Discord rate-limits channel renames.">
        <input
          type="number"
          min={5}
          max={1440}
          className={inputClass}
          value={config.intervalMinutes}
          onChange={(e) =>
            setConfig((prev) => ({
              ...prev,
              intervalMinutes: Math.min(1440, Math.max(5, Number(e.target.value) || 10)),
            }))
          }
        />
      </Field>

      <SaveBar
        pending={pending}
        status={status}
        unsaved={unsaved}
        onSave={save}
        savedMessage="Saved — refreshing."
      />
    </div>
  );
}
