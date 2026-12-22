'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Flag,
  Gem,
  Gift,
  Heart,
  PackageOpen,
  PartyPopper,
  Plus,
  Repeat,
  Star,
  Target,
  type LucideIcon,
} from 'lucide-react';
import {
  STREAM_ALERTS_MAX,
  STREAM_ALERT_EVENTS,
  STREAM_ALERT_EVENT_LABELS,
  type StreamAlert,
  type StreamAlertEventName,
  type StreamAlertTrigger,
} from '@refx/shared';
import { Switch } from '../../ui/switch';
import {
  goalPastNote,
  goalProgressLabel,
  triggerSummary,
  type AlertKind,
} from './stream-alerts-form';

/** The list of alerts beside the designer, and the picker that adds one. */

export interface AlertListActions {
  onEdit: (id: string) => void;
  onPatch: (id: string, change: Partial<StreamAlert>) => void;
  onDuplicate: (id: string) => void;
  onRemove: (id: string) => void;
  onMove: (id: string, by: -1 | 1) => void;
  onStatus: () => void;
}

type Mark = { icon: LucideIcon; tone: 'lily' | 'plum' | 'blush' | 'gold' | 'rose' };

const MARKS: Record<'goal' | 'twitch-goal' | StreamAlertEventName, Mark> = {
  goal: { icon: Target, tone: 'lily' },
  'twitch-goal': { icon: Flag, tone: 'plum' },
  follow: { icon: Heart, tone: 'blush' },
  sub: { icon: Star, tone: 'gold' },
  resub: { icon: Repeat, tone: 'gold' },
  giftsub: { icon: Gift, tone: 'blush' },
  giftbomb: { icon: PackageOpen, tone: 'blush' },
  bits: { icon: Gem, tone: 'plum' },
  raid: { icon: PartyPopper, tone: 'rose' },
};
const markOf = (trigger: StreamAlertTrigger): Mark =>
  MARKS[trigger.type === 'event' ? trigger.event : trigger.type];

/** One alert: its picture, name, what sets it off (or how far it is), and its switch. */
export function AlertRow({
  alert,
  count,
  selected,
  problem,
  actions,
}: {
  alert: StreamAlert;
  /** A dashboard goal's count now, when known. */
  count: number | null;
  /** This alert is the one on the stage. */
  selected: boolean;
  /** This alert is what stops the page saving. */
  problem: boolean;
  actions: AlertListActions;
}) {
  const { icon: Icon, tone } = markOf(alert.trigger);
  const progress = goalProgressLabel(alert.trigger, count);
  const name = alert.name.trim() || 'New alert';
  return (
    <div className="pick-row" data-flip-id={alert.id} data-live={alert.enabled}>
      <button
        type="button"
        className="pick-go"
        aria-pressed={selected}
        onClick={() => actions.onEdit(alert.id)}
      >
        <span className="tile" data-tone={alert.enabled ? tone : undefined}>
          <Icon className="i" size={20} aria-hidden />
        </span>
        <span className="pick-say">
          <b>
            <span className="cut">{name}</span>
            {problem && <span className="n-badge is-warn">Fix</span>}
          </b>
          <small className="cut">{triggerSummary(alert.trigger)}</small>
          {progress && (
            <small className="num pick-n">
              {progress}
              {goalPastNote(alert.trigger, count) && ', already past'}
            </small>
          )}
        </span>
      </button>
      <Switch
        checked={alert.enabled}
        onChange={(enabled) => actions.onPatch(alert.id, { enabled })}
        label={`Turn ${name} on or off`}
      />
    </div>
  );
}

/** A titled group of alerts. */
export function AlertGroup({
  title,
  aside,
  alerts,
  counts,
  selected,
  problemIds,
  actions,
  children,
}: {
  title: string;
  /** Beside the title. */
  aside?: ReactNode;
  alerts: readonly StreamAlert[];
  counts: Record<string, number>;
  selected: string | null;
  /** Alerts with something to fix before saving. */
  problemIds: ReadonlySet<string>;
  actions: AlertListActions;
  /** Notes under the rows. */
  children?: ReactNode;
}) {
  return (
    <section className="pick" aria-label={title}>
      <div className="pick-h">
        <h2 className="n-h3">{title}</h2>
        {aside}
      </div>
      {alerts.map((alert) => (
        <AlertRow
          key={alert.id}
          alert={alert}
          count={counts[alert.id] ?? null}
          selected={selected === alert.id}
          problem={problemIds.has(alert.id)}
          actions={actions}
        />
      ))}
      {children}
    </section>
  );
}

/** "Add an alert": opens into everything an alert can be for. */
export function AddAlert({
  full,
  empty,
  onAdd,
}: {
  full: boolean;
  /** There are no alerts yet, so this is the page's main button. */
  empty: boolean;
  onAdd: (kind: AlertKind, event?: StreamAlertEventName) => void;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  useEffect(() => {
    // Opening goes to the first choice, "Never mind" back to the button.
    if (moved.current) box.current?.querySelector<HTMLElement>('button')?.focus();
    moved.current = false;
  }, [open]);
  const flip = (next: boolean) => {
    moved.current = true;
    setOpen(next);
  };
  const choice = (key: keyof typeof MARKS, label: string, make: () => void) => {
    const { icon: Icon } = MARKS[key];
    return (
      <button
        key={key}
        type="button"
        className="n-pick"
        onClick={() => {
          setOpen(false);
          make();
        }}
      >
        <Icon className="i" size={16} aria-hidden />
        {label}
      </button>
    );
  };
  return (
    <div ref={box} className="pick-add">
      {open && !full ? (
        <div
          className="n-sunk kinds"
          data-in="drop"
          role="group"
          aria-label="Add an alert"
          onKeyDown={(e) => {
            if (e.key === 'Escape') flip(false);
          }}
        >
          <div className="n-field">
            <span className="n-label">A goal</span>
            <div className="n-picks">
              {choice('goal', 'Set here', () => onAdd('goal'))}
              {choice('twitch-goal', 'Set on Twitch', () => onAdd('twitch-goal'))}
            </div>
          </div>
          <div className="n-field">
            <span className="n-label">Something that happens</span>
            <div className="n-picks">
              {STREAM_ALERT_EVENTS.map((event) =>
                choice(event, STREAM_ALERT_EVENT_LABELS[event], () => onAdd('event', event)),
              )}
            </div>
          </div>
          <button type="button" className="n-btn n-btn-ghost n-btn-sm" onClick={() => flip(false)}>
            Never mind
          </button>
        </div>
      ) : (
        <button
          type="button"
          className={empty ? 'n-btn n-btn-go' : 'n-btn'}
          disabled={full}
          onClick={() => flip(true)}
        >
          <Plus className="i" size={17} aria-hidden />
          Add an alert
        </button>
      )}
      {full && <span className="n-hint">{STREAM_ALERTS_MAX} alerts at most.</span>}
    </div>
  );
}
