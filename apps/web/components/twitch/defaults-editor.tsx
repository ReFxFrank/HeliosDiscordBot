'use client';

import Link from 'next/link';
import {
  TWITCH_DEFAULTS,
  twitchDefaultAvailable,
  type TwitchChatConfig,
  type TwitchDefaultKey,
} from '@refx/shared';
import { Switch } from '../ui/switch';
import { Badge, NumberInput, PermissionSelect, useSection } from './ui';
import { useDashboardPath } from '../dashboard-links';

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
}: {
  guildId: string;
  config: TwitchChatConfig;
  broadcasterConnected: boolean;
}) {
  const dash = useDashboardPath();
  const { value, update, bar } = useSection(guildId, 'defaults', config.defaults);
  const patch = (
    key: TwitchDefaultKey,
    change: Partial<TwitchChatConfig['defaults'][TwitchDefaultKey]>,
  ) => update((prev) => ({ ...prev, [key]: { ...prev[key], ...change } }));

  return (
    <div className="flex flex-col gap-5">
      {GROUPS.map((group) => (
        <div key={group} className="flex flex-col gap-2">
          <h3 className="flex items-center gap-2 text-xs font-medium text-[var(--color-fg-subtle)]">
            {group}
            {group === 'Points' && !config.points.enabled && <Badge tone="warn">points off</Badge>}
            {group === 'TTS' && !twitchDefaultAvailable({ group }, config) && (
              <Badge tone="warn">TTS off</Badge>
            )}
            {group === 'Bonk' && !config.bonk.enabled && <Badge tone="warn">Bonk off</Badge>}
          </h3>
          {group === 'Points' && (
            <p className="-mt-1 text-xs text-[var(--color-fg-muted)]">
              These only answer while loyalty points are turned on, on the{' '}
              <Link
                href={dash(guildId, '/twitch/points')}
                className="text-[var(--color-fg-secondary)] hover:underline"
              >
                Points page
              </Link>
              , which also has the bet limits, payouts and game cooldowns. The !ribbit check-in
              is the exception: it answers while check-ins are on there, even with points off.
            </p>
          )}
          {group === 'TTS' && (
            <p className="-mt-1 text-xs text-[var(--color-fg-muted)]">
              Only answers while text to speech and its !tts command are turned on, on the{' '}
              <Link
                href={dash(guildId, '/twitch/tts')}
                className="text-[var(--color-fg-secondary)] hover:underline"
              >
                Text to Speech page
              </Link>
              , which also has the cost, limits and filters.
            </p>
          )}
          {group === 'Bonk' && (
            <p className="-mt-1 text-xs text-[var(--color-fg-muted)]">
              Only answer while Bonk and that command are turned on, on the{' '}
              <Link
                href={dash(guildId, '/twitch/bonk')}
                className="text-[var(--color-fg-secondary)] hover:underline"
              >
                Bonk page
              </Link>
              , which also has the costs, cooldowns and items.
            </p>
          )}
          {TWITCH_DEFAULTS.filter((doc) => doc.group === group).map((doc) => {
            const setting = value[doc.key];
            return (
              <div
                key={doc.key}
                className="grid items-center gap-3 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface-sunken)] px-3 py-2.5 md:grid-cols-[1fr_170px_110px_auto]"
              >
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-1.5 font-mono text-sm text-[var(--color-fg)]">
                    !{doc.name}
                    {'usage' in doc && <span className="text-xs text-[var(--color-fg-muted)]">{doc.usage}</span>}
                    {'aliases' in doc && <Badge>also !{doc.aliases.join(', !')}</Badge>}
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
                <label className="flex items-center gap-1.5 text-xs text-[var(--color-fg-muted)]">
                  <NumberInput
                    value={setting.cooldown}
                    min={0}
                    max={3600}
                    onChange={(cooldown) => patch(doc.key, { cooldown })}
                  />
                  s
                </label>
                <Switch
                  checked={setting.enabled}
                  onChange={(enabled) => patch(doc.key, { enabled })}
                  label={`!${doc.name}`}
                />
              </div>
            );
          })}
        </div>
      ))}
      {bar}
    </div>
  );
}
