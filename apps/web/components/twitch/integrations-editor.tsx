'use client';

import type { TwitchChatConfig } from '@refx/shared';
import { GlassCard } from '../ui/glass-card';
import { Field, inputClass, monoInputClass } from '../ui/form';
import { Art } from '../pond/art';
import { Badge, useSection } from './ui';
import './integrations.css';

const RIOT_REGIONS = [
  'na1',
  'euw1',
  'eun1',
  'kr',
  'jp1',
  'br1',
  'la1',
  'la2',
  'oc1',
  'tr1',
  'ru',
  'ph2',
  'sg2',
  'th2',
  'tw2',
  'vn2',
  'me1',
] as const;
const VALORANT_REGIONS = ['na', 'eu', 'ap', 'kr', 'latam', 'br'] as const;

export function IntegrationsEditor({
  guildId,
  config,
  keys,
}: {
  guildId: string;
  config: TwitchChatConfig;
  keys: { lastfm: boolean; riot: boolean; henrik: boolean };
}) {
  const { value, update, bar } = useSection(guildId, 'integrations', config.integrations);
  const set = (change: Partial<TwitchChatConfig['integrations']>) =>
    update((prev) => ({ ...prev, ...change }));
  const keyBadge = (ready: boolean, env: string) =>
    ready ? (
      <Badge tone="purple">key set</Badge>
    ) : (
      <Badge tone="warn">needs {env} on the server</Badge>
    );

  /** One lily pad per account, from what is typed in and which keys the server has. */
  const pad = (field: string, name: string, filled: string, key = true) => ({
    field,
    name,
    state: !key ? 'key' : filled.trim() ? 'set' : 'empty',
  });
  const pads = [
    pad('youtube', 'YouTube', value.youtubeChannelId),
    pad('tiktok', 'TikTok', value.tiktokUser),
    pad('mastodon', 'Mastodon', value.mastodon),
    pad('lastfm', 'Last.fm', value.lastfmUser, keys.lastfm),
    pad('riot', 'League and TFT', value.riotId, keys.riot),
    pad('valorant', 'Valorant', value.riotId, keys.henrik),
  ];

  return (
    <div className="pg-integrations">
      <section className="pond" data-in="rise" aria-label="Accounts at a glance">
        <span className="frog" aria-hidden="true">
          <Art n="frog" />
          <Art n="pad" />
        </span>
        <ul>
          {pads.map((pad) => (
            <li key={pad.field}>
              <button
                type="button"
                data-state={pad.state}
                onClick={() => document.getElementById(`int-${pad.field}`)?.focus()}
              >
                <b>{pad.name}</b>
                <small>
                  {pad.state === 'set'
                    ? 'Filled in'
                    : pad.state === 'key'
                      ? 'Needs a key'
                      : 'Not set'}
                </small>
              </button>
            </li>
          ))}
        </ul>
      </section>

      <GlassCard className="flex flex-col gap-4 p-5">
        <h3 className="text-sm font-semibold text-[var(--color-fg)]">Socials</h3>
        <p className="-mt-3 text-xs text-[var(--color-fg-muted)]">
          For $(youtube), $(tiktok) and $(mastodon): the latest post with its link.
        </p>
        <div className="grid gap-4 md:grid-cols-3">
          <Field label="YouTube channel id" hint="Starts with UC…">
            <input
              id="int-youtube"
              className={monoInputClass}
              value={value.youtubeChannelId}
              onChange={(e) => set({ youtubeChannelId: e.target.value.trim() })}
            />
          </Field>
          <Field label="TikTok username">
            <input
              id="int-tiktok"
              className={monoInputClass}
              value={value.tiktokUser}
              placeholder="thesleepyfroggo"
              onChange={(e) => set({ tiktokUser: e.target.value })}
            />
          </Field>
          <Field label="Mastodon account" hint="name@instance.social">
            <input
              id="int-mastodon"
              className={monoInputClass}
              value={value.mastodon}
              onChange={(e) => set({ mastodon: e.target.value })}
            />
          </Field>
        </div>
      </GlassCard>

      <GlassCard className="flex flex-col gap-4 p-5">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-[var(--color-fg)]">
          Last.fm {keyBadge(keys.lastfm, 'LASTFM_API_KEY')}
        </h3>
        <div className="max-w-sm">
          <Field label="Last.fm username" hint="For $(lastfm): what’s playing now.">
            <input
              id="int-lastfm"
              className={monoInputClass}
              value={value.lastfmUser}
              onChange={(e) => set({ lastfmUser: e.target.value })}
            />
          </Field>
        </div>
      </GlassCard>

      <GlassCard className="flex flex-col gap-4 p-5">
        <h3 className="flex flex-wrap items-center gap-2 text-sm font-semibold text-[var(--color-fg)]">
          Riot Games {keyBadge(keys.riot, 'RIOT_API_KEY')}{' '}
          <span className="text-xs font-normal text-[var(--color-fg-muted)]">Valorant:</span>{' '}
          {keyBadge(keys.henrik, 'HENRIKDEV_API_KEY')}
        </h3>
        <p className="-mt-3 text-xs text-[var(--color-fg-muted)]">
          For $(leagueoflegends), $(teamfighttactics) and $(valorant) ranks.
        </p>
        <div className="grid gap-4 md:grid-cols-3">
          <Field label="Riot ID" hint="Name#TAG">
            <input
              id="int-riot"
              className={monoInputClass}
              value={value.riotId}
              placeholder="Froggo#NA1"
              onChange={(e) => set({ riotId: e.target.value })}
            />
          </Field>
          <Field label="League / TFT server">
            <select
              className={inputClass}
              value={value.riotRegion}
              onChange={(e) => set({ riotRegion: e.target.value as (typeof RIOT_REGIONS)[number] })}
            >
              {RIOT_REGIONS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Valorant region">
            <select
              id="int-valorant"
              className={inputClass}
              value={value.valorantRegion}
              onChange={(e) =>
                set({ valorantRegion: e.target.value as (typeof VALORANT_REGIONS)[number] })
              }
            >
              {VALORANT_REGIONS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </Field>
        </div>
      </GlassCard>
      {bar}
    </div>
  );
}
