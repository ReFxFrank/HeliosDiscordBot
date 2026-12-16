'use client';

import { useTransition, useState } from 'react';
import {
  TWITCH_AD_WARNING_MAX_SECONDS,
  TWITCH_AD_WARNING_MIN_SECONDS,
  TWITCH_ALERTS,
  type TwitchAlertKey,
  type TwitchChatConfig,
} from '@refx/shared';
import { saveTwitchSection } from '../../lib/twitch-chat-actions';
import { Field, SaveBar, type SaveStatus } from '../ui/form';
import { Switch } from '../ui/switch';
import { Badge, NumberInput, TemplateInput, ToggleRow } from './ui';

/** Alerts and their options save together (two sections, one Save). */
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
  const [pending, startTransition] = useTransition();

  const touch = () => {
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

  const save = () =>
    startTransition(async () => {
      const first = await saveTwitchSection(guildId, 'alerts', alerts);
      const second = first.ok ? await saveTwitchSection(guildId, 'alertOptions', options) : first;
      setError(second.ok ? null : (second.error ?? 'Could not save.'));
      setStatus(second.ok ? 'saved' : 'error');
    });

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface-sunken)] p-4 md:grid-cols-3">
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
        <ToggleRow
          title="Shout out raiders"
          description="Runs !so for whoever raids."
          checked={options.autoShoutoutRaids}
          onChange={(autoShoutoutRaids) => {
            setOptions((o) => ({ ...o, autoShoutoutRaids }));
            touch();
          }}
        />
      </div>

      {TWITCH_ALERTS.map((doc) => {
        const alert = alerts[doc.key];
        const needs = 'broadcaster' in doc && doc.broadcaster;
        return (
          <div key={doc.key} className="rounded-lg border border-[var(--color-line)]">
            <div className="flex items-center justify-between gap-4 px-3 py-2.5">
              <p className="flex items-center gap-2 text-sm text-[var(--color-fg)]">
                {doc.title}
                {needs && (
                  <Badge tone={broadcasterConnected ? 'purple' : 'warn'}>
                    {broadcasterConnected ? 'broadcaster connected' : 'needs broadcaster'}
                  </Badge>
                )}
              </p>
              <Switch
                checked={alert.enabled}
                onChange={(enabled) => patch(doc.key, { enabled })}
                label={doc.title}
              />
            </div>
            {alert.enabled && (
              <div className="flex flex-col gap-3 border-t border-[var(--color-line)] p-4">
                <TemplateInput
                  rows={2}
                  value={alert.message}
                  extraVariables={doc.vars}
                  onChange={(message) => patch(doc.key, { message })}
                />
                {doc.key === 'adWarning' && (
                  <div className="flex flex-col gap-1.5 sm:max-w-xs">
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
                    <p className="text-xs text-[var(--color-fg-muted)]">
                      Works for Twitch’s automatic, scheduled ad breaks (Ads Manager). Ads started
                      by hand can’t be seen coming; the “Ad breaks” alert covers them when they
                      begin.
                    </p>
                  </div>
                )}
                {doc.key === 'adBreakEnd' && (
                  <p className="text-xs text-[var(--color-fg-muted)]">
                    Posted when the break’s time is up, for every ad break (scheduled or started by
                    hand). Twitch doesn’t announce the end, so it’s timed from the start and its
                    length.
                  </p>
                )}
              </div>
            )}
          </div>
        );
      })}
      <div className="flex flex-col gap-2 pt-1">
        {error && <p className="text-sm text-[var(--color-danger)]">{error}</p>}
        <SaveBar pending={pending} status={status} onSave={save} />
      </div>
    </div>
  );
}
