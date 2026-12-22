'use client';

import { CalendarClock } from 'lucide-react';
import {
  STREAM_ALERT_EVENTS,
  STREAM_ALERT_EVENT_AMOUNTS,
  STREAM_ALERT_EVENT_LABELS,
  STREAM_ALERT_METRICS,
  STREAM_ALERT_TARGET_MAX,
  STREAM_GOAL_MODES,
  STREAM_GOAL_SCOPES,
  STREAM_GOAL_SUB_UNITS,
  type StreamAlertEventTrigger,
  type StreamAlertGoalTrigger,
  type StreamAlertMetric,
  type StreamAlertTrigger,
  type StreamAlertTwitchGoalTrigger,
  type StreamGoalMode,
  type StreamGoalScope,
  type StreamGoalSubUnit,
} from '@refx/shared';
import { Field } from '../../ui/form';
import { buttonClass } from '../../ui/button';
import { NumberBox, PickField, SegField, SelectBox, SwitchRow } from './design-fields';
import {
  TWITCH_GOAL_CHOICES,
  goalPastNote,
  goalProgressLabel,
  toggleGoalTypes,
} from './stream-alerts-form';

/** What sets an alert off: a goal here, a Twitch goal, or one event. */

const METRIC_LABELS: Record<StreamAlertMetric, string> = {
  followers: 'Followers',
  subs: 'Subs',
  bits: 'Bits',
};

const SCOPE_LABELS: Record<StreamGoalScope, string> = {
  stream: 'This stream',
  total: 'All time (from Twitch)',
  since: 'Since a date',
};

const MODE_LABELS: Record<StreamGoalMode, string> = {
  once: 'Once, at the target',
  every: 'Every time it goes up by the target',
};

const SUB_UNIT_LABELS: Record<StreamGoalSubUnit, string> = {
  count: 'One per sub',
  points: 'Sub points',
};

/** "17 Dec 2026, 18:04" in the viewer's own time. */
function sinceLabel(iso: string | null): string {
  if (!iso) return 'Not started yet.';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Not started yet.';
  return `Counting since ${date.toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })}.`;
}

/** "Start counting now" for a Since goal (asks first when it already counts). */
export function StartCountingButton({
  since,
  onStart,
}: {
  since: string | null;
  onStart: (iso: string) => void;
}) {
  return (
    <button
      type="button"
      className={buttonClass('secondary', 'sm')}
      onClick={() => {
        if (since && !window.confirm('Start counting again from 0, from now?')) return;
        onStart(new Date().toISOString());
      }}
    >
      <CalendarClock className="h-3.5 w-3.5" aria-hidden /> Start counting now
    </button>
  );
}

/** How far a goal is, as a bar: towards its target, or towards the next time it plays. */
function GoalProgress({ trigger, count }: { trigger: StreamAlertGoalTrigger; count: number }) {
  const label = goalProgressLabel(trigger, count);
  if (!label || !(trigger.target > 0)) return null;
  const part =
    trigger.mode === 'every' ? (count % trigger.target) / trigger.target : count / trigger.target;
  return (
    <div className="prog">
      <p>
        <b className="num">{label}</b>
        <span className="n-hint">
          {METRIC_LABELS[trigger.metric].toLowerCase()}
          {trigger.mode === 'every' ? ' until it plays next' : ' so far'}
        </span>
      </p>
      <span className="bar" aria-hidden>
        <i style={{ scale: `${Math.min(1, Math.max(0, part))} 1` }} />
      </span>
    </div>
  );
}

function GoalFields({
  trigger,
  count,
  onChange,
}: {
  trigger: StreamAlertGoalTrigger;
  count: number | null;
  onChange: (next: StreamAlertGoalTrigger) => void;
}) {
  const set = (change: Partial<StreamAlertGoalTrigger>) => onChange({ ...trigger, ...change });
  const past = goalPastNote(trigger, count);
  const scopes = STREAM_GOAL_SCOPES.filter(
    (scope) => !(trigger.metric === 'bits' && scope === 'total'),
  );
  return (
    <div className="part">
      {count !== null && Number.isFinite(count) && <GoalProgress trigger={trigger} count={count} />}
      {past && <p className="past">{past}</p>}
      <div className="two">
        <SegField
          label="Counts"
          value={trigger.metric}
          options={STREAM_ALERT_METRICS}
          labels={METRIC_LABELS}
          onChange={(metric) =>
            set({
              metric,
              ...(metric === 'bits' && trigger.scope === 'total' ? { scope: 'stream' } : {}),
            })
          }
        />
        <Field
          label="Counting"
          hint={
            trigger.metric === 'bits'
              ? 'Twitch has no all-time bits total, so bits count per stream or since a date.'
              : undefined
          }
        >
          <SelectBox
            value={trigger.scope}
            options={scopes}
            labels={SCOPE_LABELS}
            onChange={(scope) => set({ scope })}
          />
        </Field>
      </div>
      {trigger.scope === 'since' && (
        <div className="n-sunk since">
          <span>{sinceLabel(trigger.since)}</span>
          <StartCountingButton since={trigger.since} onStart={(since) => set({ since })} />
        </div>
      )}
      <div className="two">
        <Field label="Plays">
          <SelectBox
            value={trigger.mode}
            options={STREAM_GOAL_MODES}
            labels={MODE_LABELS}
            onChange={(mode) => set({ mode })}
          />
        </Field>
        <Field
          label="Target"
          hint={trigger.mode === 'every' ? 'For example 50: plays at 50, 100, 150…' : undefined}
        >
          <NumberBox
            value={trigger.target}
            min={1}
            max={STREAM_ALERT_TARGET_MAX}
            onChange={(target) => set({ target })}
          />
        </Field>
      </div>
      {trigger.metric === 'subs' && (
        <div className="two">
          <SegField
            label="Each sub counts as"
            value={trigger.subUnit}
            options={STREAM_GOAL_SUB_UNITS}
            labels={SUB_UNIT_LABELS}
            hint={trigger.subUnit === 'points' ? 'Tier 2 counts 2, Tier 3 counts 6.' : undefined}
            onChange={(subUnit) => set({ subUnit })}
          />
          <div className="rows">
            <SwitchRow
              title="Count resubs"
              checked={trigger.countResubs}
              onChange={(countResubs) => set({ countResubs })}
            />
            <SwitchRow
              title="Count gift subs"
              hint="One for each sub given."
              checked={trigger.giftsCount}
              onChange={(giftsCount) => set({ giftsCount })}
            />
          </div>
        </div>
      )}
      <p className="n-hint">
        {trigger.scope === 'total'
          ? trigger.metric === 'subs'
            ? 'All time comes from Twitch every few minutes, so it’s exact. Subs are counted the way Twitch counts them, which includes your own.'
            : 'All time comes from Twitch every few minutes, so it’s exact.'
          : 'Counted by the bot while it’s running. Anything while it’s offline is missed; Twitch goals don’t have that problem.'}
      </p>
    </div>
  );
}

function TwitchGoalFields({
  trigger,
  onChange,
}: {
  trigger: StreamAlertTwitchGoalTrigger;
  onChange: (next: StreamAlertTwitchGoalTrigger) => void;
}) {
  return (
    <div className="part">
      <p>Plays when one of these goals on your Twitch Creator Dashboard is reached.</p>
      <div className="ticks">
        {TWITCH_GOAL_CHOICES.map((choice) => {
          const checked = choice.types.every((type) => trigger.goalTypes.includes(type));
          return (
            <label key={choice.label} className="n-pick" data-on={checked || undefined}>
              <input
                type="checkbox"
                className="h-4 w-4 accent-[var(--color-accent)]"
                checked={checked}
                onChange={() =>
                  onChange({
                    ...trigger,
                    goalTypes: toggleGoalTypes(trigger.goalTypes, choice.types),
                  })
                }
              />
              {choice.label}
            </label>
          );
        })}
      </div>
      {trigger.goalTypes.length === 0 && <p className="past">Pick at least one kind of goal.</p>}
    </div>
  );
}

function EventFields({
  trigger,
  onChange,
}: {
  trigger: StreamAlertEventTrigger;
  onChange: (next: StreamAlertEventTrigger) => void;
}) {
  const unit = STREAM_ALERT_EVENT_AMOUNTS[trigger.event];
  return (
    <div className="part">
      <PickField
        label="Event"
        value={trigger.event}
        options={STREAM_ALERT_EVENTS}
        labels={STREAM_ALERT_EVENT_LABELS}
        onChange={(event) =>
          onChange({
            ...trigger,
            event,
            min: STREAM_ALERT_EVENT_AMOUNTS[event] ? trigger.min : 0,
          })
        }
      />
      <div className="two">
        {unit && (
          <Field
            label={`At least (${unit})`}
            hint="0 = any. Make a bigger version with a higher number."
          >
            <NumberBox
              value={trigger.min}
              min={0}
              max={STREAM_ALERT_TARGET_MAX}
              onChange={(min) => onChange({ ...trigger, min })}
            />
          </Field>
        )}
      </div>
      <p className="n-hint">
        {trigger.event === 'bits'
          ? 'Cheers come from chat, so a message caught by your filters plays without it. Power-ups play this alert with no message.'
          : trigger.event === 'raid'
            ? 'When the raid party plays for a raid, this alert is skipped for that raid.'
            : 'When several alerts fit, the one with the highest number it reaches plays.'}
      </p>
    </div>
  );
}

/** The trigger form for whichever kind of alert this is. */
export function TriggerFields({
  trigger,
  count = null,
  onChange,
}: {
  trigger: StreamAlertTrigger;
  /** A dashboard goal's count now, when known. */
  count?: number | null;
  onChange: (next: StreamAlertTrigger) => void;
}) {
  if (trigger.type === 'goal')
    return <GoalFields trigger={trigger} count={count} onChange={onChange} />;
  if (trigger.type === 'twitch-goal')
    return <TwitchGoalFields trigger={trigger} onChange={onChange} />;
  return <EventFields trigger={trigger} onChange={onChange} />;
}
