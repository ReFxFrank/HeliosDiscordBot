'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import {
  STREAM_ALERTS_MAX,
  STREAM_ALERT_EVENTS,
  STREAM_ALERT_EVENT_LABELS,
  twitchChatConfigProblems,
  type StreamAlert,
  type StreamAlertEventName,
  type TwitchChatConfig,
} from '@refx/shared';
import { Card } from '../../ui/glass-card';
import { inputClass } from '../../ui/form';
import { buttonClass } from '../../ui/button';
import { EmptyState } from '../../ui/empty-state';
import { newId, useSection } from '../ui';
import { useDashboardPath } from '../../dashboard-links';
import { streamAlertsStatus } from '../../../lib/stream-alert-actions';
import { AlertDesigner } from './alert-designer';
import { AlertList, EventAlertGroups, type AlertListActions } from './alert-list';
import { StreamAlertStyles } from './alert-view';
import { OverlayCard } from './overlay-card';
import { RaidPartyEditor } from './raid-party-editor';
import { TwitchGoalsPanel, type GoalsScope } from './twitch-goals-panel';
import {
  alertProblem,
  alertsFull,
  blankAlert,
  duplicateAlert,
  goalSourceOf,
  moveAlertInGroup,
  prepareStreamAlerts,
  readStreamAlertsStatus,
  streamAlertsProblem,
  type AlertKind,
  type GoalSource,
  type StreamAlertsStatusView,
} from './stream-alerts-form';

/**
 * The Stream Alerts page's settings: the overlay card, then three tabs (goal
 * alerts, event alerts, raid party), the alert designer drawer and one save
 * bar for the whole `streamAlerts` section.
 */

type Tab = 'goals' | 'events' | 'party';

const TABS: { id: Tab; label: string }[] = [
  { id: 'goals', label: 'Goal alerts' },
  { id: 'events', label: 'Event alerts' },
  { id: 'party', label: 'Raid party' },
];

const SOURCES: { id: GoalSource; label: string }[] = [
  { id: 'twitch', label: 'On Twitch' },
  { id: 'here', label: 'Here' },
  { id: 'both', label: 'Both' },
];

/** How often the page asks whether OBS is open, a party is on and how the goals stand. */
const STATUS_POLL_MS = 15_000;

function Segmented<T extends string>({
  value,
  options,
  label,
  onChange,
}: {
  value: T;
  options: readonly { id: T; label: string }[];
  label: string;
  onChange: (next: T) => void;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="inline-flex w-fit rounded-lg border border-[var(--color-line)] bg-[var(--color-surface-sunken)] p-0.5"
    >
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          role="radio"
          aria-checked={value === option.id}
          onClick={() => onChange(option.id)}
          className={`rounded-md px-3 py-1 text-sm ${
            value === option.id
              ? 'bg-[var(--color-surface-raised)] text-[var(--color-fg)] inset-ring inset-ring-[var(--color-line)]'
              : 'text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]'
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function StreamAlertsEditor({
  guildId,
  config,
  moduleEnabled,
  overlayUrl = null,
  goalsScope,
  initialStatus = null,
}: {
  guildId: string;
  config: TwitchChatConfig;
  moduleEnabled: boolean;
  /** The overlay's secret OBS address (null in previews). */
  overlayUrl?: string | null;
  goalsScope: GoalsScope;
  /** The status action's first answer, read on the server (null when it failed). */
  initialStatus?: unknown;
}) {
  const dash = useDashboardPath();
  const { value, update, bar } = useSection(
    guildId,
    'streamAlerts',
    config.streamAlerts,
    (next) =>
      streamAlertsProblem(next) ??
      twitchChatConfigProblems({ ...config, streamAlerts: next })[0] ??
      null,
    prepareStreamAlerts,
  );
  const [tab, setTab] = useState<Tab>('goals');
  const [source, setSource] = useState<GoalSource>(() => goalSourceOf(config.streamAlerts.alerts));
  const [editing, setEditing] = useState<string | null>(null);
  const [newEvent, setNewEvent] = useState<StreamAlertEventName>('follow');
  const [status, setStatus] = useState<StreamAlertsStatusView>(() =>
    readStreamAlertsStatus(initialStatus),
  );

  const refresh = useCallback(() => {
    streamAlertsStatus(guildId)
      .then((answer) => setStatus(readStreamAlertsStatus(answer)))
      .catch(() => undefined);
  }, [guildId]);
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') refresh();
    }, STATUS_POLL_MS);
    // Coming back from OBS (a raid may have started a party): ask at once.
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', refresh);
    };
  }, [refresh]);

  const full = alertsFull(value);
  const problemIds = useMemo(
    () =>
      new Set(
        value.alerts.filter((alert) => alertProblem(alert) !== null).map((alert) => alert.id),
      ),
    [value.alerts],
  );
  const goals = value.alerts.filter((alert) => alert.trigger.type === 'goal');
  const twitchGoals = value.alerts.filter((alert) => alert.trigger.type === 'twitch-goal');
  const events = value.alerts.filter((alert) => alert.trigger.type === 'event');
  const editingAlert = value.alerts.find((alert) => alert.id === editing) ?? null;

  const setAlerts = (change: (alerts: StreamAlert[]) => StreamAlert[]) =>
    update((prev) => ({ ...prev, alerts: change(prev.alerts) }));
  const add = (kind: AlertKind, event?: StreamAlertEventName) => {
    if (full) return;
    const alert = blankAlert(kind, newId('alert'), event);
    setAlerts((alerts) => [...alerts, alert]);
    setEditing(alert.id);
  };
  const actions: AlertListActions = {
    onEdit: setEditing,
    onPatch: (id, change) =>
      setAlerts((alerts) =>
        alerts.map((alert) => (alert.id === id ? { ...alert, ...change } : alert)),
      ),
    onDuplicate: (id) => {
      if (full) return;
      setAlerts((alerts) => {
        const index = alerts.findIndex((alert) => alert.id === id);
        const original = alerts[index];
        if (!original) return alerts;
        const next = [...alerts];
        next.splice(index + 1, 0, duplicateAlert(original, newId('alert')));
        return next;
      });
    },
    onRemove: (id) => {
      setAlerts((alerts) => alerts.filter((alert) => alert.id !== id));
      if (editing === id) setEditing(null);
    },
    onMove: (id, by) => setAlerts((alerts) => moveAlertInGroup(alerts, id, by)),
    onStatus: refresh,
  };
  const addButton = (label: string, onClick: () => void) => (
    <button type="button" disabled={full} onClick={onClick} className={buttonClass('secondary')}>
      <Plus className="h-4 w-4" aria-hidden /> {label}
    </button>
  );
  const fullNote = full && (
    <span className="text-xs text-[var(--color-fg-muted)]">
      {STREAM_ALERTS_MAX} alerts at most.
    </span>
  );

  return (
    <div className="flex flex-col gap-4">
      <StreamAlertStyles />
      {!moduleEnabled && (
        <p className="rounded-lg border border-[var(--color-warning)]/30 bg-[var(--color-warning)]/10 px-3 py-2 text-sm text-[var(--color-warning)]">
          The Twitch chat bot is turned off on the Overview page, so nothing plays on stream. Tests
          still work.
        </p>
      )}

      <OverlayCard
        guildId={guildId}
        overlayUrl={overlayUrl}
        value={value}
        overlayOpen={status.overlayOpen}
        onChange={(change) => update((prev) => ({ ...prev, ...change }))}
      />

      <div
        role="tablist"
        aria-label="Stream alerts"
        className="flex flex-wrap gap-1 border-b border-[var(--color-line)]"
      >
        {TABS.map((entry) => {
          const count =
            entry.id === 'goals'
              ? goals.length + twitchGoals.length
              : entry.id === 'events'
                ? events.length
                : null;
          return (
            <button
              key={entry.id}
              type="button"
              role="tab"
              aria-selected={tab === entry.id}
              onClick={() => setTab(entry.id)}
              className={`-mb-px border-b-2 px-3 py-2 text-sm ${
                tab === entry.id
                  ? 'border-[var(--color-accent)] text-[var(--color-fg)]'
                  : 'border-transparent text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]'
              }`}
            >
              {entry.label}
              {count !== null && count > 0 && (
                <span className="ml-1.5 text-xs text-[var(--color-fg-subtle)]">{count}</span>
              )}
              {entry.id === 'party' && value.raidParty.enabled && (
                <span className="ml-1.5 text-xs text-[var(--color-accent)]">On</span>
              )}
            </button>
          );
        })}
      </div>

      {tab === 'goals' && (
        <div className="flex flex-col gap-4" role="tabpanel">
          <Card className="flex flex-col gap-3 p-5">
            <div>
              <h3 className="text-sm font-semibold text-[var(--color-fg)]">
                Where are your goals set?
              </h3>
              <p className="text-xs text-[var(--color-fg-muted)]">
                On Twitch: goals from your Creator Dashboard, exact even while the bot is down, and
                they need one reconnect. Here: goals you set on this page, like every 50 followers
                or 100 subs since a date. You can use both.
              </p>
            </div>
            <Segmented
              value={source}
              options={SOURCES}
              label="Where your goals are set"
              onChange={setSource}
            />
          </Card>

          {source !== 'here' && (
            <Card className="flex flex-col gap-3 p-5">
              <TwitchGoalsPanel goalsScope={goalsScope} overviewHref={dash(guildId, '/twitch')}>
                {twitchGoals.length > 0 ? (
                  <AlertList
                    guildId={guildId}
                    alerts={twitchGoals}
                    counts={{}}
                    full={full}
                    problemIds={problemIds}
                    actions={actions}
                  />
                ) : (
                  <EmptyState
                    compact
                    art="pad"
                    title="No Twitch goal alert yet"
                    description="Add one to play an alert when a goal on Twitch is reached."
                  />
                )}
                <div className="flex flex-wrap items-center gap-2">
                  {addButton('Add a Twitch goal alert', () => add('twitch-goal'))}
                  {fullNote}
                </div>
              </TwitchGoalsPanel>
            </Card>
          )}

          {source !== 'twitch' && (
            <Card className="flex flex-col gap-3 p-5">
              <div>
                <h3 className="text-sm font-semibold text-[var(--color-fg)]">Goals here</h3>
                <p className="text-xs text-[var(--color-fg-muted)]">
                  Followers, subs or bits, this stream, all time or since a date, once or every
                  time. The bot counts as things happen.
                </p>
              </div>
              {goals.length > 0 ? (
                <AlertList
                  guildId={guildId}
                  alerts={goals}
                  counts={status.counts}
                  full={full}
                  problemIds={problemIds}
                  actions={actions}
                />
              ) : (
                <EmptyState
                  compact
                  title="No goals yet"
                  description="Add one, like an alert at 100 followers or every 10 subs."
                />
              )}
              <div className="flex flex-wrap items-center gap-2">
                {addButton('Add a goal', () => add('goal'))}
                {fullNote}
              </div>
            </Card>
          )}

          {source === 'here' && twitchGoals.length > 0 && (
            <p className="text-xs text-[var(--color-fg-muted)]">
              You also have {twitchGoals.length} Twitch goal{' '}
              {twitchGoals.length === 1 ? 'alert' : 'alerts'}. They still play; pick On Twitch or
              Both to see them.
            </p>
          )}
          {source === 'twitch' && goals.length > 0 && (
            <p className="text-xs text-[var(--color-fg-muted)]">
              You also have {goals.length} {goals.length === 1 ? 'goal' : 'goals'} set here. They
              still play; pick Here or Both to see them.
            </p>
          )}
        </div>
      )}

      {tab === 'events' && (
        <Card className="flex flex-col gap-4 p-5">
          <div role="tabpanel" className="flex flex-col gap-4">
            <div>
              <h3 className="text-sm font-semibold text-[var(--color-fg)]">Event alerts</h3>
              <p className="text-xs text-[var(--color-fg-muted)]">
                An alert for every follow, sub, gift, cheer or raid. None play until you add one.
                Add a second one with a higher number for bigger cheers, gift bombs or raids. At
                most 20 play in 30 seconds; goal alerts and the raid party always play.
              </p>
            </div>
            {events.length > 0 ? (
              <EventAlertGroups
                guildId={guildId}
                alerts={events}
                full={full}
                problemIds={problemIds}
                actions={actions}
              />
            ) : (
              <EmptyState
                compact
                title="No event alerts"
                description="Pick an event below and add an alert for it."
              />
            )}
            <div className="flex flex-wrap items-center gap-2">
              <select
                className={`${inputClass} w-auto`}
                aria-label="Event"
                value={newEvent}
                onChange={(e) => setNewEvent(e.target.value as StreamAlertEventName)}
              >
                {STREAM_ALERT_EVENTS.map((event) => (
                  <option key={event} value={event}>
                    {STREAM_ALERT_EVENT_LABELS[event]}
                  </option>
                ))}
              </select>
              {addButton('Add an alert', () => add('event', newEvent))}
              {fullNote}
            </div>
          </div>
        </Card>
      )}

      {tab === 'party' && (
        <div role="tabpanel">
          <RaidPartyEditor
            guildId={guildId}
            party={value.raidParty}
            masterVolume={
              Number.isFinite(value.general.masterVolume) ? value.general.masterVolume : 80
            }
            partyRunning={status.partyRunning}
            onChange={(change) =>
              update((prev) => ({ ...prev, raidParty: change(prev.raidParty) }))
            }
            onStatus={refresh}
          />
        </div>
      )}

      {editingAlert && (
        <AlertDesigner
          guildId={guildId}
          alert={editingAlert}
          count={status.counts[editingAlert.id] ?? null}
          masterVolume={
            Number.isFinite(value.general.masterVolume) ? value.general.masterVolume : 80
          }
          saveBar={bar}
          onChange={(next) =>
            setAlerts((alerts) => alerts.map((alert) => (alert.id === next.id ? next : alert)))
          }
          onClose={() => setEditing(null)}
        />
      )}

      <Card className="sticky bottom-4 z-10 p-4">{bar}</Card>
    </div>
  );
}
