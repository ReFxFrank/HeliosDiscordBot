'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  FROG_COMMANDS,
  FROG_DEFAULT_ODDS,
  FROG_RARITIES,
  FROG_RARITY_LABELS,
  TWITCH_POINTS_MAX,
  type FrogCommand,
  type TwitchChatConfig,
} from '@refx/shared';
import {
  FROGS_REFRESH_MS,
  type FrogChangeItem,
  type FrogOverlayStatus,
} from '../../lib/twitch-frogs';
import { useDashboardPath } from '../dashboard-links';
import { Badge } from '../ui/badge';
import { buttonClass } from '../ui/button';
import { Field, SaveDock, inputClass } from '../ui/form';
import { Switch } from '../ui/switch';
import { PageTabs, tabPanel } from './community-tabs';
import { FrogsGive } from './frogs-give';
import { FrogsRecent } from './frogs-recent';
import { FrogsStream, OverlayBadge } from './frogs-stream';
import {
  frogBoxIssues,
  frogNameIssues,
  frogOddsEach,
  frogOddsState,
  frogSaveProblem,
  prepareFrogBox,
  type FrogBox,
  type FrogsTab,
} from './frogs-form';
import { durationLabel } from './rewards-form';
import { AliasInput, NumberInput, PermissionSelect, ToggleRow, useSection } from './ui';
import './frogs.css';

const COMMAND_TEXT: Record<
  FrogCommand,
  { label: string; hint: (name: string) => string; placeholder: string }
> = {
  open: {
    label: 'Open a box',
    hint: (name) =>
      `!${name} odds says the odds. Mods also have !${name} clear, !${name} give and !${name} remove.`,
    placeholder: 'box mysterybox',
  },
  collection: {
    label: 'Show all my frogs',
    hint: () => 'Shows the viewer’s collection on stream for a few seconds.',
    placeholder: 'myfrogs',
  },
  show: {
    label: 'Show one frog',
    hint: (name) => `With the frog’s number, like !${name} 7.`,
    placeholder: 'frog',
  },
};

function Issues({ list }: { list: readonly string[] | undefined }) {
  if (!list?.length) return null;
  return (
    <ul className="flex flex-col gap-1 text-sm text-[var(--color-danger)]">
      {list.map((text) => (
        <li key={text}>{text}</li>
      ))}
    </ul>
  );
}

/**
 * The Frogs page: the frog blind box's settings (commands, price, odds), its
 * overlay, and what viewers opened, with a way to give or take a frog.
 */
export function FrogsEditor({
  guildId,
  config,
  moduleEnabled,
  overlayUrl = null,
  status,
  recent,
}: {
  guildId: string;
  config: TwitchChatConfig;
  moduleEnabled: boolean;
  /** The frog box overlay's secret OBS address (null in previews). */
  overlayUrl?: string | null;
  /** Null when Redis didn't answer. */
  status: FrogOverlayStatus | null;
  recent: FrogChangeItem[];
}) {
  const dash = useDashboardPath();
  const router = useRouter();
  const [tab, setTab] = useState<FrogsTab>(
    // Nothing to look at yet: start with setting it up.
    config.frogBox.enabled || recent.length > 0 ? 'recent' : 'settings',
  );
  const { value, update, bar } = useSection(
    guildId,
    'frogBox',
    config.frogBox,
    (next) => {
      const problem = frogSaveProblem(config, next);
      // Show the box it names: it may be on another tab.
      if (problem) setTab(problem.tab);
      return problem?.text ?? null;
    },
    prepareFrogBox,
  );
  const change = (next: Partial<FrogBox>) => update((prev) => ({ ...prev, ...next }));

  // Keep the openings and the overlay's status current while the page is open.
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') router.refresh();
    }, FROGS_REFRESH_MS);
    return () => clearInterval(timer);
  }, [router]);

  const issues = useMemo(() => frogBoxIssues(config, prepareFrogBox(value)), [config, value]);
  const names = frogNameIssues(issues);
  const odds = frogOddsState(value.odds);
  const currency = config.points.name.trim() || 'points';
  const pointsOff = !config.points.enabled && value.cost > 0;

  // Recent has nothing to save, unless something was changed on another tab.
  // Once there, the bar stays: it still has to say "Saved".
  const [changed, setChanged] = useState(false);
  if (!changed && JSON.stringify(value) !== JSON.stringify(config.frogBox)) setChanged(true);

  return (
    <div className="pg-frogs">
      {!moduleEnabled && (
        <p className="fr-warn">
          The Twitch chat bot is turned off on the Overview page, so nobody can open a box.
        </p>
      )}
      {pointsOff && (
        <p className="fr-warn">
          Loyalty points are off and a box costs {value.cost.toLocaleString('en-US')} {currency}, so
          nobody can open one. Turn them on on the{' '}
          <Link href={dash(guildId, '/twitch/points')} className="underline">
            Points page
          </Link>
          , or set the price to 0.
        </p>
      )}

      <div className="fr-top">
        <div className="fr-on">
          <Switch
            checked={value.enabled}
            onChange={(enabled) => change({ enabled })}
            label="Frog box"
          />
          {value.enabled ? 'The frog box is on' : 'The frog box is off'}
        </div>
        <OverlayBadge status={status} />
      </div>
      {names.length > 0 && (
        <div role="alert" className="fr-bad">
          <p className="font-medium">
            It can’t be saved like this:{' '}
            {names.length > 1 ? 'some command names are taken' : 'a command name is taken'}.
          </p>
          <Issues list={names} />
          {tab !== 'settings' && (
            <button
              type="button"
              onClick={() => setTab('settings')}
              className={buttonClass('secondary', 'sm', 'self-start')}
            >
              Change the commands
            </button>
          )}
        </div>
      )}

      <PageTabs
        label="Frogs"
        idBase="frogs"
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'recent', label: 'Openings' },
          {
            id: 'settings',
            label: 'Settings',
            badge:
              names.length > 0 || !odds.ok || issues.odds || issues.other ? (
                <Badge tone="danger">Fix</Badge>
              ) : undefined,
          },
          { id: 'stream', label: 'On stream' },
        ]}
      />

      <div {...tabPanel('frogs', 'recent', tab)}>
        <div className="n-split">
          <div>
            <FrogsRecent items={recent} currency={currency} />
          </div>
          <div>
            <FrogsGive guildId={guildId} />
          </div>
        </div>
      </div>

      <div {...tabPanel('frogs', 'settings', tab)}>
        <section className="n-card" aria-label="Commands">
          <div className="n-card-h">
            <h2 className="n-h2">Commands</h2>
            <span className="n-hint">Without the !</span>
          </div>
          <div className="fr-body">
            {FROG_COMMANDS.map((key) => {
              const text = COMMAND_TEXT[key];
              const entry = value[key];
              return (
                <div key={key} className="fr-command">
                  <Field label={text.label} hint={text.hint(entry.command || 'command')}>
                    <input
                      className={`${inputClass} font-mono`}
                      value={entry.command}
                      maxLength={31}
                      aria-invalid={issues[key] ? true : undefined}
                      onChange={(e) =>
                        change({ [key]: { ...entry, command: e.target.value.replace(/\s+/g, '') } })
                      }
                    />
                  </Field>
                  <Field label="Other names" hint="Up to 5, separated by spaces.">
                    <AliasInput
                      value={entry.aliases}
                      placeholder={text.placeholder}
                      onChange={(aliases) => change({ [key]: { ...entry, aliases } })}
                    />
                  </Field>
                  <Issues list={issues[key]} />
                </div>
              );
            })}
          </div>
        </section>

        <section className="n-card" aria-label="Price and limits">
          <div className="n-card-h">
            <h2 className="n-h2">Price and limits</h2>
            <span className="n-hint">The same for everyone, mods and VIPs too</span>
          </div>
          <div className="fr-body">
            <div className="fr-fields">
              <Field label={`Price (${currency})`} hint="For one box. 0 = free.">
                <NumberInput
                  value={value.cost}
                  min={0}
                  max={TWITCH_POINTS_MAX}
                  onChange={(cost) => change({ cost })}
                />
              </Field>
              <Field label="Who may open boxes">
                <PermissionSelect
                  value={value.permission}
                  onChange={(permission) => change({ permission })}
                />
              </Field>
              <Field
                label="Wait between boxes (seconds)"
                hint={`Per viewer. ${value.cooldown >= 60 ? `That’s ${durationLabel(value.cooldown)}.` : '0 = none.'}`}
              >
                <NumberInput
                  value={value.cooldown}
                  min={0}
                  max={86_400}
                  onChange={(cooldown) => change({ cooldown })}
                />
              </Field>
              <Field label="Boxes per stream" hint="Per viewer. 0 = no limit.">
                <NumberInput
                  value={value.perStream}
                  min={0}
                  max={100}
                  onChange={(perStream) => change({ perStream })}
                />
              </Field>
              <Field
                label="Wait between cards (seconds)"
                hint={`Per viewer, for !${value.collection.command || 'frogs'} and !${value.show.command || 'showfrog'} together.`}
              >
                <NumberInput
                  value={value.cardCooldown}
                  min={0}
                  max={3_600}
                  onChange={(cardCooldown) => change({ cardCooldown })}
                />
              </Field>
            </div>
            <ToggleRow
              title="Only while live"
              description="Boxes can’t be opened while the stream is offline."
              checked={value.liveOnly}
              onChange={(liveOnly) => change({ liveOnly })}
            />
          </div>
        </section>

        <section className="n-card" aria-label="Odds">
          <div className="n-card-h">
            <h2 className="n-h2">Odds</h2>
            <button
              type="button"
              onClick={() => change({ odds: { ...FROG_DEFAULT_ODDS } })}
              className={buttonClass('ghost', 'sm')}
            >
              Back to 60 / 27 / 10 / 3
            </button>
          </div>
          <div className="fr-body">
            <div className="fr-odds">
              {FROG_RARITIES.map((rarity) => {
                const percent = value.odds[rarity];
                return (
                  <Field
                    key={rarity}
                    label={`${FROG_RARITY_LABELS[rarity]} (%)`}
                    hint={frogOddsEach(rarity, percent)}
                  >
                    <input
                      type="number"
                      className={inputClass}
                      value={Number.isFinite(percent) ? percent : ''}
                      min={0}
                      max={100}
                      step={0.1}
                      onChange={(e) =>
                        update((prev) => ({
                          ...prev,
                          odds: {
                            ...prev.odds,
                            [rarity]: e.target.value === '' ? Number.NaN : Number(e.target.value),
                          },
                        }))
                      }
                    />
                  </Field>
                );
              })}
            </div>
            <p
              role="status"
              className={`text-sm font-medium ${odds.ok ? 'text-[var(--color-success)]' : 'text-[var(--color-danger)]'}`}
            >
              {odds.text}
            </p>
            {odds.ok && <Issues list={issues.odds} />}
            <p className="n-hint">
              Anyone can see these: chat says them, and they’re on the frogs page of your site.
            </p>
          </div>
        </section>
      </div>

      <div {...tabPanel('frogs', 'stream', tab)}>
        <FrogsStream
          guildId={guildId}
          overlayUrl={overlayUrl}
          status={status}
          value={value}
          onChange={change}
        />
      </div>

      {(tab !== 'recent' || changed) && <SaveDock>{bar}</SaveDock>}
    </div>
  );
}
