'use client';

import { useId, useState } from 'react';
import { Dices, Square } from 'lucide-react';
import {
  MC_EVENT_MINUTES_MAX,
  MC_OPEN_STATUSES,
  type McAction,
  type McEventInfo,
  type McHistoryItem,
  type McSnapshot,
} from '../../lib/minecraft-control';
import {
  groupEvents,
  minutesText,
  nextEventText,
  runningText,
} from '../../lib/minecraft-control-text';
import { buttonClass } from '../ui/button';
import { EmptyState } from '../ui/empty-state';
import { Switch } from '../ui/switch';
import type { Ask } from './dialogs';
import { ADMINS_ONLY, usePress, type Send } from './press';

/** What was typed as a length: 0 (as long as usual) when empty, null when it's no use. */
function readMinutes(text: string): number | null {
  const typed = text.trim();
  if (!/^\d{0,3}$/.test(typed)) return null;
  const minutes = Number(typed);
  return minutes <= MC_EVENT_MINUTES_MAX ? minutes : null;
}

/** The server events: what runs now, when the next one comes, and a button for each. */
export function Events({
  last,
  snapshot,
  history,
  now,
  admin,
  can,
  send,
  onAsk,
  onError,
}: {
  /** The last report there was, for which events there are. */
  last: McSnapshot;
  /** The same when it's fresh, or null: then nobody knows what runs now. */
  snapshot: McSnapshot | null;
  history: McHistoryItem[] | null;
  now: number;
  admin: boolean;
  can: (action: McAction) => boolean;
  send: Send;
  onAsk: (ask: Ask) => void;
  onError: (text: string) => void;
}) {
  const press = usePress(send, onError);
  const [typed, setTyped] = useState('');
  const minutesId = useId();
  const { events } = last;
  // Running without events: the game has none (or an older helper doesn't know them).
  if (!events && last.server.state === 'running') return null;

  const minutes = readMinutes(typed);
  const live = snapshot !== null;
  const off = !admin || !live || press.busy;
  const title = admin ? undefined : ADMINS_ONLY;
  const passed = snapshot ? now - snapshot.at : 0;
  const running = live ? (events?.running ?? []) : [];
  const switching = (history ?? []).some(
    (item) =>
      item.action === 'event_auto' && (MC_OPEN_STATUSES as readonly string[]).includes(item.status),
  );

  const start = (event: McEventInfo) => {
    if (minutes === null) return;
    if (event.kind === 'fight') {
      onAsk({ id: crypto.randomUUID(), kind: 'fight', event, minutes });
      return;
    }
    press.run(`start ${event.id} ${minutes}`, (id) => ({
      action: 'event_start',
      id,
      event: event.id,
      minutes,
    }));
  };
  const stop = (event: string) =>
    press.run(`stop ${event}`, (id) => ({ action: 'event_stop', id, event }));

  return (
    <section className="n-card" aria-labelledby="mc-events">
      <div className="n-card-h">
        <h2 id="mc-events" className="n-h2">
          Events
        </h2>
        {events && can('event_auto') && (
          <div className="mc-auto" title={title}>
            <span className="n-hint" aria-hidden>
              Start by themselves
            </span>
            <Switch
              label="Events start by themselves"
              checked={events.auto}
              disabled={off || switching}
              onChange={(on) => press.run(`auto ${on}`, (id) => ({ action: 'event_auto', id, on }))}
            />
          </div>
        )}
      </div>
      {!events ? (
        <EmptyState compact art="none" title="Events are back when the server runs" />
      ) : (
        <>
          {live && (
            <div className="mc-now">
              {running.map((event) => (
                <div key={event.id} className="mc-now-one">
                  <span className="n-dot" data-on={event.on} aria-hidden />
                  <p>
                    <b>{event.name || event.id}</b>
                    <span className="num">{runningText(event, passed)}</span>
                  </p>
                  {can('event_stop') && (
                    <button
                      type="button"
                      className={buttonClass('secondary', 'sm')}
                      disabled={off}
                      title={title}
                      aria-label={`Stop ${event.name || event.id}`}
                      onClick={() => stop(event.id)}
                    >
                      Stop
                    </button>
                  )}
                </div>
              ))}
              <div className="mc-now-next">
                <p className="n-hint">
                  {running.length === 0 && 'No event is running. '}
                  {nextEventText(events, passed)}
                </p>
                {running.length > 0 && can('event_stop') && (
                  <button
                    type="button"
                    className={buttonClass('danger', 'sm')}
                    disabled={off}
                    title={title}
                    onClick={() => stop('all')}
                  >
                    <Square size={14} aria-hidden />
                    Stop all
                  </button>
                )}
              </div>
            </div>
          )}

          {can('event_start') && (
            <div className="mc-events">
              {!admin && <p className="n-hint">{ADMINS_ONLY}</p>}
              <div className="mc-events-top">
                <div className="n-field">
                  <label htmlFor={minutesId}>Minutes (optional)</label>
                  <input
                    id={minutesId}
                    className="n-input num"
                    inputMode="numeric"
                    autoComplete="off"
                    value={typed}
                    placeholder="As long as usual"
                    disabled={!admin}
                    aria-invalid={minutes === null || undefined}
                    aria-describedby={minutes === null ? `${minutesId}-why` : undefined}
                    onChange={(event) => setTyped(event.target.value)}
                  />
                </div>
                <button
                  type="button"
                  className={buttonClass('primary')}
                  disabled={off || minutes === null}
                  title={title ?? 'The game picks one that fits right now'}
                  onClick={() =>
                    press.run(`start random ${minutes}`, (id) => ({
                      action: 'event_start',
                      id,
                      event: 'random',
                      minutes: minutes ?? 0,
                    }))
                  }
                >
                  <Dices size={17} aria-hidden />
                  Surprise
                </button>
              </div>
              {minutes === null && (
                <p id={`${minutesId}-why`} className="err">
                  A whole number up to {MC_EVENT_MINUTES_MAX}, or nothing.
                </p>
              )}
              {groupEvents(events.list).map((group) => (
                <div key={group.title} role="group" aria-label={group.title}>
                  <h3 className="n-label">{group.title}</h3>
                  <div className="mc-event-grid">
                    {group.events.map((event) => {
                      const now = running.find((one) => one.id === event.id);
                      return (
                        <button
                          key={event.id}
                          type="button"
                          className="mc-event"
                          disabled={off || now !== undefined || minutes === null}
                          title={title}
                          onClick={() => start(event)}
                        >
                          <b>{event.name || event.id}</b>
                          <small className="num">
                            {now
                              ? now.on
                                ? 'Running'
                                : 'Starting soon'
                              : minutesText(minutes || event.minutes)}
                          </small>
                          {event.about && <span>{event.about}</span>}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}
