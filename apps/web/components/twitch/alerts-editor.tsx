'use client';

import { useRef, useState, useTransition } from 'react';
import { KeyRound } from 'lucide-react';
import {
  TWITCH_AD_WARNING_MAX_SECONDS,
  TWITCH_AD_WARNING_MIN_SECONDS,
  TWITCH_ALERTS,
  type TwitchAlertKey,
  type TwitchChatConfig,
} from '@refx/shared';
import { saveTwitchSection } from '../../lib/twitch-chat-actions';
import { pond } from '../pond/pond';
import { Field, SaveBar, SaveDock, type SaveStatus } from '../ui/form';
import { useUnsaved } from '../ui/unsaved';
import { Switch } from '../ui/switch';
import { NumberInput, TemplateInput } from './ui';
import './chat-alerts.css';

type AlertDoc = (typeof TWITCH_ALERTS)[number];
const needsBroadcaster = (doc: AlertDoc) => 'broadcaster' in doc && doc.broadcaster;

/** A message as chat will see it: what fills in when it is posted stands out. */
function Said({ text }: { text: string }) {
  return (
    <>
      {text
        .split(/(\$\([^)]*\))/)
        .map((piece, i) =>
          /^\$\([^)]*\)$/.test(piece) ? <em key={i}>{piece.slice(2, -1)}</em> : piece,
        )}
    </>
  );
}

/**
 * What the bot says in chat: the messages that are on, how they read, and the
 * ones that are off, a switch away. Alerts and their options save together
 * (two sections, one Save).
 */
export function AlertsEditor({
  guildId,
  config,
  broadcasterConnected,
}: {
  guildId: string;
  config: TwitchChatConfig;
  broadcasterConnected: boolean;
}) {
  const [alerts, setAlerts] = useState(config.alerts);
  const [options, setOptions] = useState(config.alertOptions);
  const [status, setStatus] = useState<SaveStatus>('idle');
  const [error, setError] = useState<string | null>(null);
  const [unsaved, markSaved] = useUnsaved({ alerts, options });
  const [pending, startTransition] = useTransition();
  const root = useRef<HTMLDivElement>(null);
  /** The message being worked on: its variables are out, and its line in the chat is lit. */
  const [open, setOpen] = useState<TwitchAlertKey | null>(null);

  /** Counts the changes, so a save knows whether more came while it ran. */
  const edits = useRef(0);

  const touch = () => {
    edits.current += 1;
    setStatus('idle');
    setError(null);
  };
  const patch = (
    key: TwitchAlertKey,
    change: Partial<TwitchChatConfig['alerts'][TwitchAlertKey]>,
  ) => {
    setAlerts((prev) => ({ ...prev, [key]: { ...prev[key], ...change } }));
    touch();
  };

  const save = () => {
    const edit = edits.current;
    startTransition(async () => {
      try {
        const first = await saveTwitchSection(guildId, 'alerts', alerts);
        const second = first.ok ? await saveTwitchSection(guildId, 'alertOptions', options) : first;
        setError(second.ok ? null : (second.error ?? 'Could not save.'));
        if (second.ok) markSaved({ alerts, options });
        // Something changed meanwhile isn't saved yet.
        setStatus(second.ok ? (edits.current === edit ? 'saved' : 'idle') : 'error');
      } catch {
        setError('Couldn’t reach the dashboard. Try again in a moment.');
        setStatus('error');
      }
    });
  };

  /** Turning a message on or off moves it to the other list, and the focus goes with it. */
  const flip = (key: TwitchAlertKey, enabled: boolean) => {
    pond.resort(root.current, '[data-flip-id]', () => {
      patch(key, { enabled });
      if (enabled) setOpen(key);
    });
    requestAnimationFrame(() =>
      root.current
        ?.querySelector<HTMLElement>(`[data-flip-id="${key}"] [role="switch"]`)
        ?.focus({ preventScroll: true }),
    );
  };

  const on = TWITCH_ALERTS.filter((doc) => alerts[doc.key].enabled);
  const off = TWITCH_ALERTS.filter((doc) => !alerts[doc.key].enabled);
  const caster = (doc: AlertDoc) =>
    needsBroadcaster(doc) && (
      <span className={broadcasterConnected ? 'n-badge' : 'n-badge is-warn'}>
        <KeyRound className="i" size={13} aria-hidden />
        {broadcasterConnected ? 'Broadcaster connected' : 'Needs the broadcaster'}
      </span>
    );

  return (
    <div ref={root} className="pg-chat-alerts">
      <div className="chatty">
        <section className="n-card" aria-label="Messages that are on">
          {on.length === 0 && (
            <div className="n-empty">
              <b>The bot says nothing in chat</b>
              <span>Turn a message on below.</span>
            </div>
          )}
          {on.map((doc) => (
            <div
              key={doc.key}
              className="say-row"
              data-flip-id={doc.key}
              data-open={open === doc.key || undefined}
              onFocusCapture={(e) => {
                if (e.target instanceof HTMLTextAreaElement) setOpen(doc.key);
              }}
            >
              <div className="say-h">
                <span className="say-t">
                  <b>{doc.title}</b>
                  {caster(doc)}
                </span>
                <Switch checked onChange={(enabled) => flip(doc.key, enabled)} label={doc.title} />
              </div>
              <div className="say-in" role="group" aria-label={`What the bot says: ${doc.title}`}>
                <TemplateInput
                  rows={1}
                  value={alerts[doc.key].message}
                  placeholder="Write what the bot should say"
                  extraVariables={doc.vars}
                  onChange={(message) => patch(doc.key, { message })}
                />
              </div>
              {doc.key === 'adWarning' && (
                <div className="say-more">
                  <Field
                    label="Post it this long before the ads (seconds)"
                    hint={`Between ${TWITCH_AD_WARNING_MIN_SECONDS} and ${TWITCH_AD_WARNING_MAX_SECONDS}. $(timeleft) reads it as “1 minute”, “45 seconds”…`}
                  >
                    <NumberInput
                      value={options.adWarningSeconds}
                      min={TWITCH_AD_WARNING_MIN_SECONDS}
                      max={TWITCH_AD_WARNING_MAX_SECONDS}
                      onChange={(adWarningSeconds) => {
                        setOptions((o) => ({ ...o, adWarningSeconds }));
                        touch();
                      }}
                    />
                  </Field>
                  <p className="n-hint">
                    Works for Twitch’s automatic, scheduled ad breaks (Ads Manager). Ads started by
                    hand can’t be seen coming; the “Ad breaks” alert covers them when they begin.
                  </p>
                </div>
              )}
              {doc.key === 'adBreakEnd' && (
                <p className="n-hint">
                  Posted when the break’s time is up, for every ad break (scheduled or started by
                  hand). Twitch doesn’t announce the end, so it’s timed from the start and its
                  length.
                </p>
              )}
            </div>
          ))}
        </section>

        <div className="say-side">
          <section className="n-card" aria-label="How it reads">
            <div className="n-card-h">
              <h2 className="n-h2">How it reads</h2>
              <span className="n-hint">
                <em>Green</em> fills in by itself
              </span>
            </div>
            <div className="talk">
              {on.length === 0 && <p className="why">Nothing yet.</p>}
              {on.map((doc) => (
                <p key={doc.key} className="line-said" data-on={open === doc.key || undefined}>
                  <span className="why">{doc.title}</span>
                  <b>Your bot</b>:{' '}
                  {alerts[doc.key].message.trim() ? (
                    <Said text={alerts[doc.key].message} />
                  ) : (
                    <span className="why">nothing written yet</span>
                  )}
                </p>
              ))}
            </div>
          </section>

          <section className="n-card limits" aria-label="Limits">
            <Field label="Smallest cheer thanked (bits)">
              <NumberInput
                value={options.minBits}
                min={1}
                max={1_000_000}
                onChange={(minBits) => {
                  setOptions((o) => ({ ...o, minBits }));
                  touch();
                }}
              />
            </Field>
            <Field label="Smallest raid announced (viewers)">
              <NumberInput
                value={options.minRaidViewers}
                min={0}
                max={1_000_000}
                onChange={(minRaidViewers) => {
                  setOptions((o) => ({ ...o, minRaidViewers }));
                  touch();
                }}
              />
            </Field>
            <div className="say-h">
              <span>
                <b>Shout out raiders</b>
                <span className="n-hint">Runs !so for whoever raids.</span>
              </span>
              <Switch
                checked={options.autoShoutoutRaids}
                onChange={(autoShoutoutRaids) => {
                  setOptions((o) => ({ ...o, autoShoutoutRaids }));
                  touch();
                }}
                label="Shout out raiders"
              />
            </div>
          </section>
        </div>
      </div>

      {off.length > 0 && (
        <section className="n-card" aria-label="Messages that are off">
          <div className="n-card-h">
            <h2 className="n-h2">Off right now</h2>
            <span className="n-hint">
              <KeyRound
                className="i caster"
                size={14}
                aria-hidden
                data-bad={!broadcasterConnected}
              />{' '}
              {broadcasterConnected
                ? 'uses the broadcaster, who is connected'
                : 'needs the broadcaster, who can connect on Overview'}
            </span>
          </div>
          <div className="quiet">
            {off.map((doc) => (
              <div key={doc.key} className="n-sunk" data-flip-id={doc.key}>
                <span className="quiet-t">
                  <b className="cut">{doc.title}</b>
                  {needsBroadcaster(doc) && (
                    <span className="caster" data-bad={!broadcasterConnected}>
                      <KeyRound className="i" size={14} aria-hidden />
                      <span className="sr">
                        {broadcasterConnected ? 'Broadcaster connected' : 'Needs the broadcaster'}
                      </span>
                    </span>
                  )}
                </span>
                <Switch
                  checked={false}
                  onChange={(enabled) => flip(doc.key, enabled)}
                  label={doc.title}
                />
              </div>
            ))}
          </div>
        </section>
      )}

      <SaveDock>
        <div
          className="flex flex-col gap-2 pt-1"
          data-rest={!unsaved && status === 'idle' && !pending ? '' : undefined}
        >
          {error && <p className="text-sm text-[var(--color-danger)]">{error}</p>}
          <SaveBar pending={pending} status={status} unsaved={unsaved} onSave={save} />
        </div>
      </SaveDock>
    </div>
  );
}
