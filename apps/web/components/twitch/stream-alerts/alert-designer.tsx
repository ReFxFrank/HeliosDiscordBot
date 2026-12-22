'use client';

import { useId, useState } from 'react';
import { ArrowDown, ArrowUp, Copy, Pencil, Trash2 } from 'lucide-react';
import { STREAM_ALERT_NAME_MAX, type StreamAlert } from '@refx/shared';
import { DesignFields, type DesignPart } from './design-fields';
import { AlertPreview, SampleValues, mergeVars } from './preview-canvas';
import { AlertTestButton, ResetGoalButton } from './test-buttons';
import { TriggerFields } from './trigger-fields';
import type { AlertListActions } from './alert-list';
import {
  alertNameHint,
  alertProblem,
  nameForTrigger,
  sampleVars,
  varsForTrigger,
} from './stream-alerts-form';

type Part = 'when' | DesignPart;

const PARTS: { id: Part; label: string }[] = [
  { id: 'when', label: 'When' },
  { id: 'look', label: 'Look' },
  { id: 'words', label: 'Words' },
  { id: 'motion', label: 'Motion' },
  { id: 'sound', label: 'Sound' },
];

/**
 * The alert designer: the stream in small, with the alert on it, and under it
 * everything about that alert, a tab for each part. The stage stays in sight
 * while the settings scroll. Edits go straight into the page's settings, so
 * the page's one save bar saves them with everything else.
 */
export function AlertDesigner({
  guildId,
  alert,
  count,
  masterVolume,
  first,
  last,
  full,
  actions,
  onChange,
}: {
  guildId: string;
  alert: StreamAlert;
  /** A dashboard goal's count now, when known. */
  count: number | null;
  masterVolume: number;
  /** Where the alert is among its own kind, for the move buttons. */
  first: boolean;
  last: boolean;
  /** No room for another alert. */
  full: boolean;
  actions: AlertListActions;
  /** Changes this alert as it is by then: an upload can finish after later edits. */
  onChange: (edit: (now: StreamAlert) => StreamAlert) => void;
}) {
  const panel = useId();
  const [part, setPart] = useState<Part>('look');
  // Sample values are kept per alert, so going back and forth loses nothing.
  const [typedAll, setTypedAll] = useState<Record<string, Record<string, string>>>({});
  const [cue, setCue] = useState(0);
  const typed = typedAll[alert.id] ?? {};
  const set = (change: Partial<StreamAlert>) => onChange((now) => ({ ...now, ...change }));
  const problem = alertProblem(alert);
  const name = alert.name.trim() || 'New alert';
  const { trigger } = alert;

  return (
    <div className="bench">
      <div className="who">
        <div className="who-is">
          <label className="who-name">
            <input
              className="who-in"
              aria-label="Alert name"
              value={alert.name}
              maxLength={STREAM_ALERT_NAME_MAX}
              placeholder="A name for this alert"
              onChange={(e) => set({ name: e.target.value })}
            />
            <Pencil className="i" size={14} aria-hidden />
          </label>
          <span className="n-hint">{alertNameHint(trigger)}</span>
        </div>
        <div className="who-do">
          <button
            type="button"
            className="n-btn n-btn-ghost n-btn-sm n-btn-icon"
            disabled={first}
            onClick={() => actions.onMove(alert.id, -1)}
            aria-label={`Move ${name} up`}
            title="Move up"
          >
            <ArrowUp className="i" size={17} aria-hidden />
          </button>
          <button
            type="button"
            className="n-btn n-btn-ghost n-btn-sm n-btn-icon"
            disabled={last}
            onClick={() => actions.onMove(alert.id, 1)}
            aria-label={`Move ${name} down`}
            title="Move down"
          >
            <ArrowDown className="i" size={17} aria-hidden />
          </button>
          <button
            type="button"
            className="n-btn n-btn-ghost n-btn-sm n-btn-icon"
            disabled={full}
            onClick={() => actions.onDuplicate(alert.id)}
            aria-label={`Duplicate ${name}`}
            title="Duplicate"
          >
            <Copy className="i" size={16} aria-hidden />
          </button>
          <button
            type="button"
            className="n-btn n-btn-ghost n-btn-sm n-btn-icon"
            onClick={() => {
              if (window.confirm(`Delete “${name}”? It’s gone once you save.`))
                actions.onRemove(alert.id);
            }}
            aria-label={`Delete ${name}`}
            title="Delete"
          >
            <Trash2 className="i" size={16} aria-hidden />
          </button>
        </div>
        {problem && (
          <p className="past who-fix" role="status">
            {problem}
          </p>
        )}
      </div>

      <AlertPreview
        key={alert.id}
        design={alert.design}
        trigger={trigger}
        name={alert.name}
        masterVolume={masterVolume}
        typed={typed}
        cue={cue}
        onPosition={(change) =>
          onChange((now) => ({
            ...now,
            design: { ...now.design, position: { ...now.design.position, ...change } },
          }))
        }
      >
        <AlertTestButton
          guildId={guildId}
          alert={alert}
          vars={mergeVars(sampleVars(trigger, alert.name), typed)}
        />
      </AlertPreview>

      <div className="bench-r">
        <div className="n-tabs parts-tabs" role="tablist" aria-label={`Settings of ${name}`}>
          <span className="marker" data-marker="on" aria-hidden />
          {PARTS.map((entry) => (
            <button
              key={entry.id}
              type="button"
              className="n-tab"
              role="tab"
              id={`${panel}-${entry.id}`}
              aria-selected={part === entry.id}
              aria-controls={panel}
              onClick={() => setPart(entry.id)}
            >
              {entry.label}
            </button>
          ))}
        </div>
        <div
          key={`${alert.id}-${part}`}
          id={panel}
          role="tabpanel"
          aria-labelledby={`${panel}-${part}`}
          className="parts"
        >
          {part === 'when' ? (
            <div className="part">
              <TriggerFields
                trigger={trigger}
                count={count}
                onChange={(next) =>
                  set({ trigger: next, name: nameForTrigger(alert.name, trigger, next) })
                }
              />
              {trigger.type === 'goal' && trigger.scope === 'since' && (
                <div className="line-end">
                  <ResetGoalButton guildId={guildId} alert={alert} onDone={actions.onStatus} />
                </div>
              )}
            </div>
          ) : (
            <DesignFields
              guildId={guildId}
              design={alert.design}
              part={part}
              vars={varsForTrigger(trigger)}
              masterVolume={masterVolume}
              samples={
                <SampleValues
                  trigger={trigger}
                  name={alert.name}
                  typed={typed}
                  onTyped={(next) => setTypedAll((prev) => ({ ...prev, [alert.id]: next }))}
                />
              }
              onChange={(edit) => onChange((now) => ({ ...now, design: edit(now.design) }))}
              onShow={() => setCue((n) => n + 1)}
            />
          )}
        </div>
      </div>
    </div>
  );
}
