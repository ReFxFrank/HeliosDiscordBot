'use client';

import Link from 'next/link';
import {
  TWITCH_DEFAULTS,
  twitchDefaultAvailable,
  twitchDefaultNames,
  twitchNameTaken,
  type TwitchChatConfig,
  type TwitchDefaultKey,
} from '@refx/shared';
import { Switch } from '../ui/switch';
import { Badge, NumberInput, PermissionSelect, useSection } from './ui';
import { useDashboardPath } from '../dashboard-links';
import { SaveDock } from '../ui/form';
import './defaults.css';

const GROUPS = [
  'Information',
  'Users',
  'Fun',
  'Points',
  'Songs',
  'TTS',
  'Bonk',
  'Management',
] as const;

export function DefaultsEditor({
  guildId,
  config,
  broadcasterConnected,
  minecraft,
}: {
  guildId: string;
  config: TwitchChatConfig;
  broadcasterConnected: boolean;
  /** Whether !minecraft answers here (only in the homepage channel); left out otherwise. */
  minecraft: boolean;
}) {
  const dash = useDashboardPath();
  const { value, update, bar } = useSection(guildId, 'defaults', config.defaults);
  const patch = (
    key: TwitchDefaultKey,
    change: Partial<TwitchChatConfig['defaults'][TwitchDefaultKey]>,
  ) => update((prev) => ({ ...prev, [key]: { ...prev[key], ...change } }));

  return (
    <div className="pg-defaults">
      {GROUPS.map((group) => (
        <section key={group} className="n-card">
          <h2 className="n-card-h n-h3">
            {group}
            {group === 'Points' && !config.points.enabled && <Badge tone="warn">points off</Badge>}
            {group === 'TTS' && !twitchDefaultAvailable({ group }, config) && (
              <Badge tone="warn">TTS off</Badge>
            )}
            {group === 'Bonk' && !config.bonk.enabled && <Badge tone="warn">Bonk off</Badge>}
          </h2>
          {group === 'Points' && (
            <p className="note n-hint">
              These only answer while loyalty points are turned on, on the{' '}
              <Link href={dash(guildId, '/twitch/points')} className="underline underline-offset-2">
                Points page
              </Link>
              , which also has the bet limits, payouts and game cooldowns. The !
              {config.checkIn.command} check-in is the exception: it answers while check-ins are on
              there, even with points off, and its name is changed there too.
            </p>
          )}
          {group === 'TTS' && (
            <p className="note n-hint">
              Only answers while text to speech and its !tts command are turned on, on the{' '}
              <Link href={dash(guildId, '/twitch/tts')} className="underline underline-offset-2">
                Text to Speech page
              </Link>
              , which also has the cost, limits and filters.
            </p>
          )}
          {group === 'Bonk' && (
            <p className="note n-hint">
              Only answer while Bonk and that command are turned on, on the{' '}
              <Link href={dash(guildId, '/twitch/bonk')} className="underline underline-offset-2">
                Bonk page
              </Link>
              , which also has the costs, cooldowns and items.
            </p>
          )}
          {TWITCH_DEFAULTS.filter(
            (doc) => doc.group === group && (doc.key !== 'minecraft' || minecraft),
          ).map((doc) => {
            const setting = value[doc.key];
            const [name, ...aliases] = twitchDefaultNames(doc, config);
            return (
              <div key={doc.key} className={`row ${setting.enabled ? '' : 'is-off'}`}>
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-1.5 font-mono text-sm text-[var(--color-fg)]">
                    !{name}
                    {'usage' in doc && (
                      <span className="text-xs text-[var(--color-fg-muted)]">{doc.usage}</span>
                    )}
                    {aliases.length > 0 && <Badge>also !{aliases.join(', !')}</Badge>}
                    {doc.group === 'Bonk' &&
                      config.bonk.enabled &&
                      !twitchDefaultAvailable(doc, config) && (
                        <Badge tone="warn">off on the Bonk page</Badge>
                      )}
                    {doc.key === 'checkin' && !twitchDefaultAvailable(doc, config) && (
                      <Badge tone="warn">check-ins off on the Points page</Badge>
                    )}
                    {doc.key === 'rewards' && !twitchDefaultAvailable(doc, config) && (
                      <Badge tone="warn">no rewards on the Rewards page</Badge>
                    )}
                    {'yields' in doc && twitchNameTaken(config, name) && (
                      <Badge tone="warn">your own !{name} answers instead</Badge>
                    )}
                    {'broadcaster' in doc && (
                      <Badge tone={broadcasterConnected ? 'purple' : 'warn'}>
                        {broadcasterConnected ? 'broadcaster connected' : 'needs broadcaster'}
                      </Badge>
                    )}
                  </p>
                  <p className="text-xs text-[var(--color-fg-muted)]">{doc.desc}</p>
                </div>
                <PermissionSelect
                  value={setting.permission}
                  onChange={(permission) => patch(doc.key, { permission })}
                />
                <label className="n-unit cool">
                  <span className="sr">Cooldown for !{name}, seconds</span>
                  <NumberInput
                    value={setting.cooldown}
                    min={0}
                    max={3600}
                    onChange={(cooldown) => patch(doc.key, { cooldown })}
                  />
                  <span aria-hidden>s</span>
                </label>
                <Switch
                  checked={setting.enabled}
                  onChange={(enabled) => patch(doc.key, { enabled })}
                  label={`!${name}`}
                />
              </div>
            );
          })}
        </section>
      ))}
      <SaveDock>{bar}</SaveDock>
    </div>
  );
}
