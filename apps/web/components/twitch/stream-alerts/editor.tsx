'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { TriangleAlert } from 'lucide-react';
import {
  twitchChatConfigProblems,
  type StreamAlert,
  type StreamAlertEventName,
  type TwitchChatConfig,
} from '@refx/shared';
import { SaveDock } from '../../ui/form';
import { newId, useSection } from '../ui';
import { useDashboardPath } from '../../dashboard-links';
import { pond } from '../../pond/pond';
import { streamAlertsStatus } from '../../../lib/stream-alert-actions';
import { AlertDesigner } from './alert-designer';
import { AddAlert, AlertGroup, type AlertListActions } from './alert-list';
import { StreamAlertStyles } from './alert-view';
import { OverlayCard, OverlayHead, OverlayTools } from './overlay-card';
import { RaidPartyEditor } from './raid-party-editor';
import { TwitchGoalsPanel, type GoalsScope } from './twitch-goals-panel';
import {
  alertGroup,
  alertProblem,
  alertsFull,
  blankAlert,
  duplicateAlert,
  goalSourceOf,
  groupEventAlerts,
  moveAlertInGroup,
  prepareStreamAlerts,
  readStreamAlertsStatus,
  streamAlertsProblem,
  type AlertKind,
  type GoalSource,
  type StreamAlertsStatusView,
} from './stream-alerts-form';
import './stream-alerts.css';

/**
 * The Stream Alerts page: its head and overlay tools, then two tabs. Alerts
 * is the list beside the designer; Raid party has its own desk. One save bar
 * saves the whole `streamAlerts` section.
 */

type Tab = 'alerts' | 'party';

const SOURCES: { id: GoalSource; label: string }[] = [
  { id: 'twitch', label: 'On Twitch' },
  { id: 'here', label: 'Here' },
  { id: 'both', label: 'Both' },
];

/** How often the page asks whether OBS is open, a party is on and how the goals stand. */
const STATUS_POLL_MS = 15_000;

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
    (next) => {
      const problem =
        streamAlertsProblem(next) ??
        twitchChatConfigProblems({ ...config, streamAlerts: next })[0] ??
        null;
      // Open what it is about: it may be on the other tab, or a goal that is filtered out.
      const bad =
        problem &&
        next.alerts.find(
          (alert) =>
            alertProblem(alert) === problem || problem.startsWith(`Stream alert “${alert.name}”:`),
        );
      if (bad) {
        setTab('alerts');
        setEditing(bad.id);
        if (
          bad.trigger.type === (source === 'here' ? 'twitch-goal' : 'goal') &&
          source !== 'both'
        ) {
          setSource('both');
        }
      } else if (problem?.startsWith('Raid party')) setTab('party');
      return problem;
    },
    prepareStreamAlerts,
  );
  const [tab, setTab] = useState<Tab>('alerts');
  const [source, setSource] = useState<GoalSource>(() => goalSourceOf(config.streamAlerts.alerts));
  const [editing, setEditing] = useState<string | null>(null);
  const list = useRef<HTMLElement>(null);
  const maker = useRef<HTMLElement>(null);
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
  const eventRows = groupEventAlerts(events).flatMap((group) => group.alerts);
  const goalRows = [
    ...(source === 'here' ? [] : twitchGoals),
    ...(source === 'twitch' ? [] : goals),
  ];
  // The one on the stage: the one picked, or the first of the list.
  const inSight = [...goalRows, ...eventRows];
  const editingAlert = inSight.find((alert) => alert.id === editing) ?? inSight[0] ?? null;
  // Keep hold of it: when alerts move or change kind, another one becomes the first.
  if (editingAlert && editingAlert.id !== editing) setEditing(editingAlert.id);
  const kin = editingAlert
    ? value.alerts.filter((alert) => alertGroup(alert) === alertGroup(editingAlert))
    : [];
  const masterVolume = Number.isFinite(value.general.masterVolume)
    ? value.general.masterVolume
    : 80;

  /** On a narrow window the designer is under the list: bring it into view. */
  const showDesigner = (focusName = false) =>
    requestAnimationFrame(() => {
      const el = maker.current;
      if (!el || !list.current) return;
      if (el.getBoundingClientRect().top > list.current.getBoundingClientRect().top + 40) {
        el.scrollIntoView({ block: 'start', behavior: pond.still() ? 'auto' : 'smooth' });
      }
      if (focusName) {
        const name = el.querySelector<HTMLInputElement>('.who-in');
        name?.focus({ preventScroll: true });
        name?.select();
      }
    });
  const pick = (id: string) => {
    setEditing(id);
    showDesigner();
  };

  const setAlerts = (change: (alerts: StreamAlert[]) => StreamAlert[]) =>
    update((prev) => ({ ...prev, alerts: change(prev.alerts) }));
  const add = (kind: AlertKind, event?: StreamAlertEventName) => {
    if (full) return;
    const alert = blankAlert(kind, newId('alert'), event);
    setAlerts((alerts) => [...alerts, alert]);
    // A goal kept in the other place has to be in the list to be worked on.
    if ((kind === 'twitch-goal' && source === 'here') || (kind === 'goal' && source === 'twitch')) {
      setSource('both');
    }
    setEditing(alert.id);
    showDesigner(true);
  };
  const actions: AlertListActions = {
    onEdit: pick,
    onPatch: (id, change) =>
      setAlerts((alerts) =>
        alerts.map((alert) => (alert.id === id ? { ...alert, ...change } : alert)),
      ),
    onDuplicate: (id) => {
      if (full) return;
      const copyId = newId('alert');
      setEditing(copyId);
      setAlerts((alerts) => {
        const index = alerts.findIndex((alert) => alert.id === id);
        const original = alerts[index];
        if (!original) return alerts;
        const next = [...alerts];
        next.splice(index + 1, 0, duplicateAlert(original, copyId));
        return next;
      });
    },
    onRemove: (id) => {
      const at = inSight.findIndex((alert) => alert.id === id);
      setAlerts((alerts) => alerts.filter((alert) => alert.id !== id));
      setEditing(inSight[at + 1]?.id ?? inSight[at - 1]?.id ?? null);
      // The button that was pressed is gone: go to the next alert, or to "Add an alert".
      requestAnimationFrame(() =>
        list.current
          ?.querySelector<HTMLElement>('.pick-go[aria-pressed="true"], .pick-add button')
          ?.focus(),
      );
    },
    onMove: (id, by) =>
      pond.resort(list.current, '.pick-row', () =>
        setAlerts((alerts) => moveAlertInGroup(alerts, id, by)),
      ),
    onStatus: refresh,
  };
  const change = (next: Partial<Pick<typeof value, 'enabled' | 'general'>>) =>
    update((prev) => ({ ...prev, ...next }));

  const group = { counts: status.counts, selected: editingAlert?.id ?? null, problemIds, actions };
  const none = value.alerts.length === 0;

  return (
    <div className="pg-alerts">
      <StreamAlertStyles />
      <OverlayHead
        overlayUrl={overlayUrl}
        enabled={value.enabled}
        overlayOpen={status.overlayOpen}
        onChange={change}
      />
      {!moduleEnabled && (
        <p className="n-sunk heads">
          <TriangleAlert className="i" size={18} aria-hidden />
          The Twitch chat bot is turned off on the Overview page, so nothing plays on stream. Tests
          still work.
        </p>
      )}

      <div className="row-tabs">
        <div className="n-tabs" role="tablist" aria-label="Stream alerts">
          <span className="marker" data-marker="on" aria-hidden />
          <button
            type="button"
            className="n-tab"
            role="tab"
            id="tab-alerts"
            aria-selected={tab === 'alerts'}
            onClick={() => setTab('alerts')}
          >
            Alerts
            {!none && <span className="n-badge">{value.alerts.length}</span>}
          </button>
          <button
            type="button"
            className="n-tab"
            role="tab"
            id="tab-party"
            aria-selected={tab === 'party'}
            onClick={() => setTab('party')}
          >
            Raid party
            {value.raidParty.enabled && <span className="n-badge is-good">On</span>}
          </button>
        </div>
        <OverlayTools guildId={guildId} general={value.general} onChange={change} />
      </div>

      {tab === 'alerts' && (
        <div
          className="studio"
          role="tabpanel"
          aria-labelledby="tab-alerts"
          data-empty={editingAlert ? undefined : true}
        >
          <section ref={list} className="n-card a-list" aria-label="Your alerts">
            {none ? (
              <div className="n-empty">
                <b>No alerts yet</b>
                <span>
                  Nothing pops up on stream until you add one, like an alert at 100 followers or for
                  every raid.
                </span>
              </div>
            ) : (
              <>
                <AlertGroup
                  {...group}
                  title="Goals"
                  alerts={goalRows}
                  aside={
                    <div className="n-seg" role="group" aria-label="Where your goals are set">
                      <span className="marker" data-marker="on" aria-hidden />
                      {SOURCES.map((entry) => (
                        <button
                          key={entry.id}
                          type="button"
                          aria-pressed={source === entry.id}
                          onClick={() => setSource(entry.id)}
                        >
                          {entry.label}
                        </button>
                      ))}
                    </div>
                  }
                >
                  {goalRows.length === 0 && (
                    <p className="n-hint pick-note">
                      No goals yet. An alert can play at 100 followers, or every 10 subs.
                    </p>
                  )}
                  {source !== 'here' && (
                    <TwitchGoalsPanel
                      goalsScope={goalsScope}
                      overviewHref={dash(guildId, '/twitch')}
                    />
                  )}
                  {source === 'here' && twitchGoals.length > 0 && (
                    <p className="n-hint pick-note">
                      You also have {twitchGoals.length} Twitch goal{' '}
                      {twitchGoals.length === 1
                        ? 'alert. It still plays'
                        : 'alerts. They still play'}
                      ; pick On Twitch or Both to see {twitchGoals.length === 1 ? 'it' : 'them'}.
                    </p>
                  )}
                  {source === 'twitch' && goals.length > 0 && (
                    <p className="n-hint pick-note">
                      You also have {goals.length}{' '}
                      {goals.length === 1
                        ? 'goal set here. It still plays'
                        : 'goals set here. They still play'}
                      ; pick Here or Both to see {goals.length === 1 ? 'it' : 'them'}.
                    </p>
                  )}
                </AlertGroup>
                <AlertGroup {...group} title="Events" alerts={eventRows}>
                  <p className="n-hint pick-note">
                    {eventRows.length === 0
                      ? 'None yet. Add one for follows, subs, gifts, cheers or raids.'
                      : 'Add a second one with a higher number for bigger cheers, gift bombs or raids. At most 20 play in 30 seconds; goals and the raid party always play.'}
                  </p>
                </AlertGroup>
              </>
            )}
            <AddAlert full={full} empty={none} onAdd={add} />
          </section>

          {editingAlert && (
            <section ref={maker} className="n-card a-make" aria-label="Alert designer">
              <AlertDesigner
                guildId={guildId}
                alert={editingAlert}
                count={status.counts[editingAlert.id] ?? null}
                masterVolume={masterVolume}
                first={kin[0]?.id === editingAlert.id}
                last={kin[kin.length - 1]?.id === editingAlert.id}
                full={full}
                actions={actions}
                onChange={(edit) =>
                  setAlerts((alerts) =>
                    alerts.map((alert) => (alert.id === editingAlert.id ? edit(alert) : alert)),
                  )
                }
              />
            </section>
          )}

          <OverlayCard
            guildId={guildId}
            overlayUrl={overlayUrl}
            general={value.general}
            onChange={change}
          />
        </div>
      )}

      {tab === 'party' && (
        <div role="tabpanel" aria-labelledby="tab-party" className="party">
          <RaidPartyEditor
            guildId={guildId}
            party={value.raidParty}
            masterVolume={masterVolume}
            partyRunning={status.partyRunning}
            onChange={(next) => update((prev) => ({ ...prev, raidParty: next(prev.raidParty) }))}
            onStatus={refresh}
          />
        </div>
      )}

      <SaveDock>{bar}</SaveDock>
    </div>
  );
}
