'use client';

import { ArrowDown, ArrowUp, Copy, Pencil, Trash2 } from 'lucide-react';
import { STREAM_ALERT_EVENT_LABELS, type StreamAlert } from '@refx/shared';
import { Switch } from '../../ui/switch';
import { Badge } from '../../ui/badge';
import { buttonClass } from '../../ui/button';
import { AlertTestButton, ResetGoalButton } from './test-buttons';
import { StartCountingButton } from './trigger-fields';
import {
  eventVariantLabel,
  goalPastNote,
  goalProgressLabel,
  groupEventAlerts,
  triggerSummary,
} from './stream-alerts-form';

/** The lists of alerts on the Goal alerts and Event alerts tabs. */

export interface AlertListActions {
  onEdit: (id: string) => void;
  onPatch: (id: string, change: Partial<StreamAlert>) => void;
  onDuplicate: (id: string) => void;
  onRemove: (id: string) => void;
  onMove: (id: string, by: -1 | 1) => void;
  onStatus: () => void;
}

/** One alert: name, what sets it off, progress, a switch and its buttons. */
export function AlertRow({
  guildId,
  alert,
  count,
  first,
  last,
  full,
  problem,
  actions,
}: {
  guildId: string;
  alert: StreamAlert;
  /** A dashboard goal's count now, when known. */
  count: number | null;
  first: boolean;
  last: boolean;
  full: boolean;
  /** This alert is what stops the page saving. */
  problem: boolean;
  actions: AlertListActions;
}) {
  const trigger = alert.trigger;
  const progress = goalProgressLabel(trigger, count);
  const past = goalPastNote(trigger, count);
  const name = alert.name.trim() || 'New alert';
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-[var(--color-line)] px-3 py-2.5">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => actions.onEdit(alert.id)}
          className="flex min-w-0 flex-1 flex-col items-start text-left"
        >
          <span className="flex min-w-0 items-center gap-2">
            <span
              className={`truncate text-sm font-medium ${alert.enabled ? 'text-[var(--color-fg)]' : 'text-[var(--color-fg-subtle)]'}`}
            >
              {name}
            </span>
            {problem && <Badge tone="danger">Fix</Badge>}
            {progress && (
              <Badge tone="accent" className="font-mono">
                {progress}
              </Badge>
            )}
          </span>
          <span className="truncate text-xs text-[var(--color-fg-muted)]">
            {triggerSummary(trigger)}
          </span>
        </button>
        <Switch
          checked={alert.enabled}
          onChange={(enabled) => actions.onPatch(alert.id, { enabled })}
          label={`Turn ${name} on or off`}
        />
      </div>
      {past && <p className="text-xs text-[var(--color-warning)]">{past}</p>}
      <div className="flex flex-wrap items-center gap-1.5">
        <AlertTestButton guildId={guildId} alert={alert} label="Test" compact />
        <button
          type="button"
          className={buttonClass('secondary', 'sm')}
          onClick={() => actions.onEdit(alert.id)}
        >
          <Pencil className="h-3.5 w-3.5" aria-hidden /> Edit
        </button>
        <button
          type="button"
          className={buttonClass('ghost', 'sm')}
          disabled={full}
          onClick={() => actions.onDuplicate(alert.id)}
        >
          <Copy className="h-3.5 w-3.5" aria-hidden /> Duplicate
        </button>
        <button
          type="button"
          className={buttonClass('ghost', 'sm')}
          disabled={first}
          onClick={() => actions.onMove(alert.id, -1)}
          aria-label={`Move ${name} up`}
        >
          <ArrowUp className="h-3.5 w-3.5" aria-hidden />
        </button>
        <button
          type="button"
          className={buttonClass('ghost', 'sm')}
          disabled={last}
          onClick={() => actions.onMove(alert.id, 1)}
          aria-label={`Move ${name} down`}
        >
          <ArrowDown className="h-3.5 w-3.5" aria-hidden />
        </button>
        {trigger.type === 'goal' && trigger.scope === 'since' && (
          <StartCountingButton
            since={trigger.since}
            onStart={(since) => actions.onPatch(alert.id, { trigger: { ...trigger, since } })}
          />
        )}
        {trigger.type === 'goal' && trigger.scope === 'since' && (
          <ResetGoalButton guildId={guildId} alert={alert} onDone={actions.onStatus} />
        )}
        <button
          type="button"
          className="ml-auto rounded-md p-1.5 text-[var(--color-fg-subtle)] hover:text-[var(--color-danger)]"
          onClick={() => {
            if (window.confirm(`Delete “${name}”? It’s gone once you save.`))
              actions.onRemove(alert.id);
          }}
          aria-label={`Delete ${name}`}
        >
          <Trash2 className="h-4 w-4" aria-hidden />
        </button>
      </div>
    </div>
  );
}

/** A plain list of alerts (goals, or Twitch goals). */
export function AlertList({
  guildId,
  alerts,
  counts,
  full,
  problemIds,
  actions,
}: {
  guildId: string;
  alerts: readonly StreamAlert[];
  counts: Record<string, number>;
  full: boolean;
  /** Alerts with something to fix before saving. */
  problemIds: ReadonlySet<string>;
  actions: AlertListActions;
}) {
  return (
    <div className="flex flex-col gap-2">
      {alerts.map((alert, index) => (
        <AlertRow
          key={alert.id}
          guildId={guildId}
          alert={alert}
          count={counts[alert.id] ?? null}
          first={index === 0}
          last={index === alerts.length - 1}
          full={full}
          problem={problemIds.has(alert.id)}
          actions={actions}
        />
      ))}
    </div>
  );
}

/**
 * Event alerts grouped by event, each group with chips for its versions
 * ("Bits ≥ 500"): the one with the highest number the amount reaches plays.
 */
export function EventAlertGroups({
  guildId,
  alerts,
  full,
  problemIds,
  actions,
}: {
  guildId: string;
  alerts: readonly StreamAlert[];
  full: boolean;
  /** Alerts with something to fix before saving. */
  problemIds: ReadonlySet<string>;
  actions: AlertListActions;
}) {
  return (
    <div className="flex flex-col gap-4">
      {groupEventAlerts(alerts).map((group) => (
        <div key={group.event} className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="text-sm font-semibold text-[var(--color-fg)]">
              {STREAM_ALERT_EVENT_LABELS[group.event]}
            </h4>
            {group.alerts.length > 1 &&
              group.alerts.map((alert) =>
                alert.trigger.type === 'event' ? (
                  <button
                    key={alert.id}
                    type="button"
                    onClick={() => actions.onEdit(alert.id)}
                    className="rounded-md border border-[var(--color-line)] bg-[var(--color-surface-raised)] px-1.5 py-0.5 text-xs text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]"
                  >
                    {eventVariantLabel(alert.trigger)}
                  </button>
                ) : null,
              )}
          </div>
          <AlertList
            guildId={guildId}
            alerts={group.alerts}
            counts={{}}
            full={full}
            problemIds={problemIds}
            actions={actions}
          />
        </div>
      ))}
    </div>
  );
}
