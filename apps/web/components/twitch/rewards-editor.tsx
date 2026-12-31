'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { ArrowDown, ArrowUp, Copy, ExternalLink, Play, Plus } from 'lucide-react';
import {
  TWITCH_POINTS_MAX,
  TWITCH_REWARDS_MAX,
  TWITCH_REWARD_INPUTS,
  TWITCH_REWARD_INPUT_LABELS,
  TWITCH_REWARD_LIMIT_MAX,
  TWITCH_REWARD_MESSAGE_MAX,
  TWITCH_REWARD_VARIABLES,
  TWITCH_REWARD_VIP_DISCOUNT_MAX,
  REWARD_ALERT_COLOR,
  REWARD_ALERT_DEFAULT_COLOR,
  REWARD_ALERT_NO_SOUND,
  REWARD_ALERT_SOUND_MAX_MS,
  rewardIconPath,
  twitchChatConfigProblems,
  type TwitchChatConfig,
  type TwitchRewardInput,
  type TwitchRewardOverlay,
  type TwitchRewardPricing,
} from '@refx/shared';
import { Card } from '../ui/glass-card';
import { Field, inputClass, SaveDock } from '../ui/form';
import { Switch } from '../ui/switch';
import { buttonClass } from '../ui/button';
import { EmptyState } from '../ui/empty-state';
import { Badge } from '../ui/badge';
import { AliasInput, Chip, ItemCard, NumberInput, newId, useSection } from './ui';
import {
  DURATION_UNITS,
  blankReward,
  duplicateReward,
  durationLabel,
  durationUnitFor,
  fromDurationUnit,
  moveReward,
  multiplierLabel,
  prepareRewards,
  rewardIssues,
  rewardPreview,
  rewardPricePreview,
  rewardSummary,
  rewardsProblem,
  toDurationUnit,
  viewerSiteStatus,
  type DurationUnit,
  type Reward,
} from './rewards-form';
import { ViewerSiteCard } from './viewer-site-card';
import { RewardAlertPreview, RewardAlertTestButton, RewardAlertsCard } from './reward-alerts-card';
import { ImageUrlField } from '../ui/image-url-field';
import { MediaUploadField } from '../ui/media-upload-field';
import { playRewardSound, stopRewardSound, unlockRewardChime } from '../../lib/reward-alert-sound';
import type { ViewerSiteAccess } from '../../lib/viewer-site';
import { useDashboardPath } from '../dashboard-links';
import { PageTabs, tabPanel } from './community-tabs';
import './rewards.css';

type RewardsTab = 'waiting' | 'rewards' | 'prices' | 'alert';

/** The tab that has the box a refused save is about. */
function problemTab(problem: string): RewardsTab {
  if (problem.startsWith('VIP discount: ')) return 'prices';
  if (problem.startsWith('On-screen alerts: ')) return 'alert';
  return 'rewards';
}

/** A cooldown typed in seconds, minutes or hours, saved as seconds. */
function DurationInput({
  value,
  onChange,
  label,
}: {
  value: number;
  onChange: (seconds: number) => void;
  label: string;
}) {
  const [unit, setUnit] = useState<DurationUnit>(() => durationUnitFor(value));
  const shown = toDurationUnit(value, unit);
  return (
    <div className="flex gap-2">
      <input
        type="number"
        className={inputClass}
        value={Number.isFinite(shown) ? shown : ''}
        min={0}
        step="any"
        aria-label={label}
        onChange={(e) =>
          onChange(
            e.target.value === '' ? Number.NaN : fromDurationUnit(Number(e.target.value), unit),
          )
        }
      />
      <select
        className={`${inputClass} w-auto shrink-0`}
        value={unit}
        aria-label={`${label} unit`}
        onChange={(e) => setUnit(e.target.value as DurationUnit)}
      >
        {DURATION_UNITS.map((entry) => (
          <option key={entry.unit} value={entry.unit}>
            {entry.label}
          </option>
        ))}
      </select>
    </div>
  );
}

/** A switch with its label, for the small yes/no settings of a reward. */
function SwitchRow({
  title,
  hint,
  checked,
  onChange,
}: {
  title: string;
  hint?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface-sunken)] px-3 py-2">
      <div className="min-w-0">
        <p className="text-sm text-[var(--color-fg)]">{title}</p>
        {hint && <p className="text-xs text-[var(--color-fg-muted)]">{hint}</p>}
      </div>
      <Switch checked={checked} onChange={onChange} label={title} />
    </div>
  );
}

type SoundChoice = 'chime' | 'own' | 'none';

/**
 * What the reward's alert plays: the built-in chime, an uploaded sound or
 * nothing, with its own volume and a ▶ that sounds like the stream will.
 */
function RewardSoundField({
  guildId,
  reward,
  overlay,
  onChange,
}: {
  guildId: string;
  reward: Reward;
  overlay: TwitchRewardOverlay;
  onChange: (change: Partial<Reward>) => void;
}) {
  const silent = reward.sound === REWARD_ALERT_NO_SOUND;
  const uploaded = silent ? '' : reward.sound;
  // "Your own sound" picked but nothing uploaded yet: the chime still plays.
  const [wantsOwn, setWantsOwn] = useState(false);
  // Kept while trying the other choices, so going back doesn't need a new upload.
  const [lastUpload, setLastUpload] = useState(uploaded);
  const choice: SoundChoice = silent ? 'none' : uploaded || wantsOwn ? 'own' : 'chime';
  // A preview stops when the sound changes or the reward is closed.
  useEffect(() => stopRewardSound, [reward.sound]);
  const name = reward.title || 'Reward';
  const volume = Number.isFinite(overlay.volume) ? overlay.volume : 0;

  const choose = (next: SoundChoice) => {
    setWantsOwn(next === 'own');
    onChange({
      sound: next === 'none' ? REWARD_ALERT_NO_SOUND : next === 'own' ? lastUpload : '',
    });
  };

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field
          label="Sound"
          hint={
            choice === 'none'
              ? 'The alert shows without a sound.'
              : `Plays with the alert in OBS, ${REWARD_ALERT_SOUND_MAX_MS / 1000} seconds at most.`
          }
        >
          <div className="flex gap-2">
            <select
              className={inputClass}
              aria-label={`${name} sound`}
              value={choice}
              onChange={(e) => choose(e.target.value as SoundChoice)}
            >
              <option value="chime">Chime</option>
              <option value="own">Your own sound</option>
              <option value="none">No sound</option>
            </select>
            <button
              type="button"
              className={buttonClass('secondary', 'md')}
              disabled={choice === 'none'}
              aria-label={`Play the ${name} sound`}
              onClick={() => {
                unlockRewardChime();
                playRewardSound(reward, volume);
              }}
            >
              <Play className="h-4 w-4" aria-hidden />
            </button>
          </div>
        </Field>
        {choice !== 'none' && (
          <Field
            label="Sound volume (%)"
            hint={
              volume === 0
                ? 'Silent for now: the volume on the On-screen alert tab is 0.'
                : 'Just for this reward. The On-screen alert tab has the volume for all of them.'
            }
          >
            <NumberInput
              value={reward.soundVolume}
              min={0}
              max={100}
              onChange={(soundVolume) => onChange({ soundVolume })}
            />
          </Field>
        )}
      </div>
      {choice === 'own' && (
        <MediaUploadField
          guildId={guildId}
          kind="sound"
          value={uploaded || null}
          onChange={(url) => {
            setLastUpload(url ?? '');
            onChange({ sound: url ?? '' });
          }}
          emptyText="Nothing uploaded yet, so the chime plays."
        />
      )}
      {!overlay.enabled && choice !== 'none' && (
        <p className="text-xs text-[var(--color-warning)]">
          On-screen alerts are off, so nothing shows or plays. Turn them on under On-screen alert.
        </p>
      )}
    </div>
  );
}

/**
 * How the reward looks in the on-screen alert: its colour (a picker and the
 * hex code), icon (an upload, like Bonk's items) and sound, with a live preview.
 */
function RewardAlertLook({
  guildId,
  reward,
  currency,
  overlay,
  onChange,
}: {
  guildId: string;
  reward: Reward;
  currency: string;
  overlay: TwitchRewardOverlay;
  onChange: (change: Partial<Reward>) => void;
}) {
  const colorOk = REWARD_ALERT_COLOR.test(reward.color.trim());
  const iconProblem =
    reward.icon.trim() && rewardIconPath(reward.icon) === null
      ? 'Upload the icon here: links to other sites can’t be shown in OBS.'
      : null;
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface-sunken)] p-3">
      <div>
        <p className="text-sm font-medium text-[var(--color-fg)]">On-screen alert</p>
        <p className="text-xs text-[var(--color-fg-muted)]">
          How this reward looks and sounds in the OBS alert when someone redeems it.
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-[auto_1fr]">
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium text-[var(--color-fg)]">Colour</span>
          <div className="flex gap-2">
            <input
              type="color"
              aria-label={`${reward.title || 'Reward'} colour`}
              className="h-10 w-12 shrink-0 cursor-pointer rounded-lg border border-[var(--color-line)] bg-transparent p-1"
              value={
                colorOk
                  ? reward.color.trim().toLowerCase()
                  : REWARD_ALERT_DEFAULT_COLOR.toLowerCase()
              }
              onChange={(e) => onChange({ color: e.target.value.toUpperCase() })}
            />
            <input
              className={`${inputClass} w-28 font-mono uppercase`}
              aria-label={`${reward.title || 'Reward'} colour code`}
              value={reward.color}
              maxLength={7}
              placeholder={REWARD_ALERT_DEFAULT_COLOR}
              onChange={(e) => {
                const next = e.target.value.trim();
                onChange({ color: next && !next.startsWith('#') ? `#${next}` : next });
              }}
            />
          </div>
          {!colorOk && (
            <span className="text-xs text-[var(--color-warning)]">
              Use # and six digits, like #9147FF.
            </span>
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <span className="text-sm font-medium text-[var(--color-fg)]">Icon</span>
          <ImageUrlField
            guildId={guildId}
            value={reward.icon}
            onChange={(icon) => onChange({ icon })}
            placeholder="Upload an image (empty = the points icon)"
            previewClassName="hidden"
          />
          {iconProblem && (
            <span className="text-xs text-[var(--color-warning)]">{iconProblem}</span>
          )}
        </div>
      </div>
      <RewardSoundField guildId={guildId} reward={reward} overlay={overlay} onChange={onChange} />
      <RewardAlertPreview reward={reward} currency={currency} showInput={overlay.showInput} />
      <RewardAlertTestButton
        guildId={guildId}
        reward={reward}
        currency={currency}
        overlay={overlay}
        label="Test this reward on stream"
      />
    </div>
  );
}

/** The editor for one reward. */
function RewardEditor({
  guildId,
  reward,
  currency,
  overlay,
  pricing,
  issues,
  pointsOff,
  pointsHref,
  siteOn,
  first,
  last,
  full,
  onChange,
  onDuplicate,
  onMove,
}: {
  guildId: string;
  reward: Reward;
  /** The on-screen alerts' settings (as edited), for the preview and the test. */
  overlay: TwitchRewardOverlay;
  /** The viewer site is switched on (as edited). */
  siteOn: boolean;
  currency: string;
  pricing: TwitchRewardPricing;
  issues: string[];
  pointsOff: boolean;
  pointsHref: string;
  first: boolean;
  last: boolean;
  full: boolean;
  onChange: (change: Partial<Reward>) => void;
  onDuplicate: () => void;
  onMove: (by: -1 | 1) => void;
}) {
  const insert = (token: string) =>
    onChange({
      message: `${reward.message}${reward.message && !reward.message.endsWith(' ') ? ' ' : ''}${token}`,
    });
  const seconds = (value: number) =>
    Number.isFinite(value) && value > 0 ? `= ${durationLabel(value)}` : '0 = none.';

  return (
    <div className="flex flex-col gap-4">
      {issues.length > 0 && (
        <ul className="flex flex-col gap-1 rounded-lg border border-[var(--color-danger)]/30 bg-[var(--color-danger)]/10 px-3 py-2 text-sm text-[var(--color-danger)]">
          {issues.map((issue) => (
            <li key={issue}>{issue}</li>
          ))}
        </ul>
      )}

      <div className="grid gap-3 md:grid-cols-3">
        <Field label="Name" hint="Shown in chat. Emoji are fine.">
          <input
            className={inputClass}
            value={reward.title}
            maxLength={45}
            placeholder="Hydrate 🫗"
            onChange={(e) => onChange({ title: e.target.value })}
          />
        </Field>
        <Field label="Command" hint="Without the !">
          <input
            className={`${inputClass} font-mono`}
            value={reward.command}
            maxLength={31}
            placeholder="hydrate"
            onChange={(e) => onChange({ command: e.target.value.replace(/\s+/g, '') })}
          />
        </Field>
        <Field label="Other names" hint="Up to 5, separated by spaces.">
          <AliasInput
            value={reward.aliases}
            placeholder="water sip"
            onChange={(aliases) => onChange({ aliases })}
          />
        </Field>
      </div>

      <Field label="Description" hint="Optional. Shown on the public commands page.">
        <input
          className={inputClass}
          value={reward.description}
          maxLength={200}
          placeholder="Make me drink water"
          onChange={(e) => onChange({ description: e.target.value })}
        />
      </Field>

      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={`Cost (${currency})`} hint="0 = free.">
          <NumberInput
            value={reward.cost}
            min={0}
            max={TWITCH_POINTS_MAX}
            onChange={(cost) => onChange({ cost })}
          />
        </Field>
        <Field label="Viewer text" hint="What they type after the command.">
          <select
            className={inputClass}
            value={reward.input}
            onChange={(e) => onChange({ input: e.target.value as TwitchRewardInput })}
          >
            {TWITCH_REWARD_INPUTS.map((input) => (
              <option key={input} value={input}>
                {TWITCH_REWARD_INPUT_LABELS[input]}
              </option>
            ))}
          </select>
        </Field>
        {reward.input !== 'none' && (
          <Field
            label="What to type"
            hint={`Usage: !${reward.command || 'command'} <${reward.inputHint.trim() || 'text'}>`}
          >
            <input
              className={inputClass}
              value={reward.inputHint}
              maxLength={40}
              placeholder="survivor’s name"
              onChange={(e) => onChange({ inputHint: e.target.value })}
            />
          </Field>
        )}
      </div>
      <p className="-mt-2 text-xs text-[var(--color-fg-muted)]">
        {rewardPricePreview(reward, pricing, currency)}
      </p>
      {pointsOff && reward.cost > 0 && (
        <p className="text-xs text-[var(--color-warning)]">
          Loyalty points are off. Turn them on on the{' '}
          <Link href={pointsHref} className="underline">
            Points page
          </Link>{' '}
          or set the cost to 0.
        </p>
      )}

      <div className="flex flex-col gap-2">
        <Field label="Chat announcement" hint="Posted when someone redeems it.">
          <textarea
            className={`${inputClass} resize-y`}
            rows={2}
            value={reward.message}
            maxLength={TWITCH_REWARD_MESSAGE_MAX}
            onChange={(e) => onChange({ message: e.target.value })}
          />
        </Field>
        <div className="flex flex-wrap items-center gap-1.5">
          {TWITCH_REWARD_VARIABLES.map((variable) => (
            <span key={variable.token} title={variable.desc}>
              <Chip onClick={() => insert(variable.token)}>{variable.token}</Chip>
            </span>
          ))}
          <span className="ml-auto text-xs text-[var(--color-fg-subtle)]">
            {reward.message.length}/{TWITCH_REWARD_MESSAGE_MAX}
          </span>
        </div>
        <p className="rounded-lg border border-[var(--color-line)] bg-[var(--color-surface-sunken)] px-3 py-2 text-sm text-[var(--color-fg-secondary)]">
          <span className="text-xs text-[var(--color-fg-subtle)]">Preview: </span>
          {rewardPreview(reward, currency) || '…'}
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Cooldown" hint={`Between redemptions by anyone. ${seconds(reward.cooldown)}`}>
          <DurationInput
            label="Cooldown"
            value={reward.cooldown}
            onChange={(cooldown) => onChange({ cooldown })}
          />
        </Field>
        <Field
          label="Per-viewer cooldown"
          hint={`Mods and the broadcaster skip it. ${seconds(reward.userCooldown)}`}
        >
          <DurationInput
            label="Per-viewer cooldown"
            value={reward.userCooldown}
            onChange={(userCooldown) => onChange({ userCooldown })}
          />
        </Field>
        <Field label="Per stream" hint="By everyone. 0 = no limit.">
          <NumberInput
            value={reward.perStream}
            min={0}
            max={TWITCH_REWARD_LIMIT_MAX}
            onChange={(perStream) => onChange({ perStream })}
          />
        </Field>
        <Field label="Per viewer per stream" hint="0 = no limit.">
          <NumberInput
            value={reward.perUserPerStream}
            min={0}
            max={TWITCH_REWARD_LIMIT_MAX}
            onChange={(perUserPerStream) => onChange({ perUserPerStream })}
          />
        </Field>
      </div>

      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <SwitchRow
          title="Role discounts"
          hint="Off = everyone pays the cost."
          checked={reward.discounts}
          onChange={(discounts) => onChange({ discounts })}
        />
        <SwitchRow
          title="While live"
          checked={reward.whenLive}
          onChange={(whenLive) => onChange({ whenLive })}
        />
        <SwitchRow
          title="While offline"
          hint="Limits count from when the last stream ended."
          checked={reward.whenOffline}
          onChange={(whenOffline) => onChange({ whenOffline })}
        />
        <SwitchRow
          title="Skip the queue"
          hint="Marked done straight away."
          checked={reward.skipQueue}
          onChange={(skipQueue) => onChange({ skipQueue })}
        />
      </div>
      <SwitchRow
        title="Allow on the website"
        hint={
          siteOn
            ? 'Listed on your viewer site, where signed-in viewers can redeem it. Same cost, limits and cooldowns as chat.'
            : 'Only matters while the viewer site (under Prices and page) is on.'
        }
        checked={reward.allowWeb}
        onChange={(allowWeb) => onChange({ allowWeb })}
      />

      <RewardAlertLook
        guildId={guildId}
        reward={reward}
        currency={currency}
        overlay={overlay}
        onChange={onChange}
      />

      <div className="flex flex-wrap items-center gap-2 border-t border-[var(--color-line)] pt-3">
        <button
          type="button"
          disabled={full}
          onClick={onDuplicate}
          className={buttonClass('secondary', 'sm')}
        >
          <Copy className="h-4 w-4" aria-hidden /> Duplicate
        </button>
        <button
          type="button"
          disabled={first}
          onClick={() => onMove(-1)}
          className={buttonClass('ghost', 'sm')}
          aria-label="Move up"
        >
          <ArrowUp className="h-4 w-4" aria-hidden /> Up
        </button>
        <button
          type="button"
          disabled={last}
          onClick={() => onMove(1)}
          className={buttonClass('ghost', 'sm')}
          aria-label="Move down"
        >
          <ArrowDown className="h-4 w-4" aria-hidden /> Down
        </button>
      </div>
    </div>
  );
}

/**
 * The Rewards page's settings: the bot's own redeemables, paid with loyalty
 * points from chat (!hydrate, !survivor Meg…), each with its cost, text,
 * cooldowns and per-stream limits.
 */
export function RewardsEditor({
  guildId,
  config,
  moduleEnabled,
  siteUrl = null,
  siteAccess = 'missing',
  overlayUrl = null,
  queue,
  waiting = 0,
}: {
  /** The waiting and recent redemptions, shown as the first tab. */
  queue?: ReactNode;
  /** How many redemptions are waiting. */
  waiting?: number;
  guildId: string;
  config: TwitchChatConfig;
  moduleEnabled: boolean;
  /** The reward alerts overlay's secret OBS address (null in previews). */
  overlayUrl?: string | null;
  /** The viewer site's public address, or null with no channel. */
  siteUrl?: string | null;
  siteAccess?: ViewerSiteAccess;
}) {
  const dash = useDashboardPath();
  const [tab, setTab] = useState<RewardsTab>(queue ? 'waiting' : 'rewards');
  const { value, update, bar } = useSection(
    guildId,
    'rewards',
    config.rewards,
    (next) => {
      const problem =
        rewardsProblem(next) ?? twitchChatConfigProblems({ ...config, rewards: next })[0] ?? null;
      // Show the box it names: it may be on another tab.
      if (problem) setTab(problemTab(problem));
      return problem;
    },
    prepareRewards,
  );
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const currency = config.points.name.trim() || 'points';
  const pointsHref = dash(guildId, '/twitch/points');
  const pointsOff = !config.points.enabled;
  const full = value.rewards.length >= TWITCH_REWARDS_MAX;
  const issues = useMemo(() => rewardIssues(config, prepareRewards(value)), [config, value]);
  const paid = value.rewards.some((reward) => reward.enabled && reward.cost > 0);

  const patch = (id: string, change: Partial<Reward>) =>
    update((prev) => ({
      ...prev,
      rewards: prev.rewards.map((reward) => (reward.id === id ? { ...reward, ...change } : reward)),
    }));
  const add = (reward: Reward, at?: number) => {
    if (full) return;
    update((prev) => {
      const rewards = [...prev.rewards];
      rewards.splice(at ?? rewards.length, 0, reward);
      return { ...prev, rewards };
    });
    setOpen((ids) => new Set(ids).add(reward.id));
  };

  // Waiting has nothing to save, unless something was changed on another tab.
  // Once there, the bar stays: it still has to say "Saved".
  const [changed, setChanged] = useState(false);
  if (!changed && JSON.stringify(value) !== JSON.stringify(config.rewards)) setChanged(true);

  return (
    <div className="pg-rewards">
      {(!moduleEnabled || (pointsOff && paid)) && (
        <p className="rounded-lg border border-[var(--color-warning)]/30 bg-[var(--color-warning)]/10 px-3 py-2 text-sm text-[var(--color-warning)]">
          {!moduleEnabled ? (
            'The Twitch chat bot is turned off on the Overview page, so nobody can redeem anything.'
          ) : (
            <>
              Loyalty points are off, so rewards that cost {currency} can’t be saved. Turn them on
              on the{' '}
              <Link href={pointsHref} className="underline">
                Points page
              </Link>
              , or make the rewards free.
            </>
          )}
        </p>
      )}

      <div className="rw-top">
        <div className="rw-on">
          <Switch
            checked={value.enabled}
            onChange={(enabled) => update((prev) => ({ ...prev, enabled }))}
            label="Rewards"
          />
          {value.enabled ? 'Rewards are on' : 'Rewards are off'}
        </div>
        {siteUrl && viewerSiteStatus(config, config.rewards).open && (
          <a
            href={siteUrl}
            target="_blank"
            rel="noopener noreferrer"
            className={buttonClass('secondary', 'sm')}
          >
            <ExternalLink className="h-4 w-4" aria-hidden /> See the shop
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        )}
      </div>

      <PageTabs
        label="Rewards"
        idBase="rewards"
        value={tab}
        onChange={setTab}
        tabs={[
          ...(queue
            ? [
                {
                  id: 'waiting' as const,
                  label: 'Waiting',
                  badge: waiting > 0 ? <Badge tone="success">{waiting}</Badge> : undefined,
                },
              ]
            : []),
          {
            id: 'rewards' as const,
            label: 'Rewards',
            badge: issues.size > 0 ? <Badge tone="danger">Fix</Badge> : undefined,
          },
          { id: 'prices' as const, label: 'Prices and page' },
          { id: 'alert' as const, label: 'On-screen alert' },
        ]}
      />

      {queue && <div {...tabPanel('rewards', 'waiting', tab)}>{queue}</div>}

      <div {...tabPanel('rewards', 'rewards', tab)}>
        <Card className="flex flex-col gap-3 p-5">
          <p className="n-hint">
            Viewers redeem these with {currency} by typing the command in chat. !rewards lists them.
          </p>

          {value.rewards.length === 0 ? (
            <EmptyState
              compact
              title="No rewards yet"
              description="Add one to let viewers spend their points on it."
            />
          ) : (
            <div className="flex flex-col gap-2">
              {value.rewards.map((reward, index) => {
                const problems = issues.get(index) ?? [];
                return (
                  <ItemCard
                    key={reward.id}
                    title={reward.title || 'New reward'}
                    subtitle={rewardSummary(reward, currency)}
                    badge={problems.length > 0 ? <Badge tone="danger">Fix</Badge> : undefined}
                    enabled={reward.enabled}
                    open={open.has(reward.id)}
                    onToggle={() =>
                      setOpen((ids) => {
                        const next = new Set(ids);
                        if (next.has(reward.id)) next.delete(reward.id);
                        else next.add(reward.id);
                        return next;
                      })
                    }
                    onEnabled={(enabled) => patch(reward.id, { enabled })}
                    onRemove={() =>
                      update((prev) => ({
                        ...prev,
                        rewards: prev.rewards.filter((entry) => entry.id !== reward.id),
                      }))
                    }
                  >
                    <RewardEditor
                      guildId={guildId}
                      reward={reward}
                      currency={currency}
                      overlay={value.overlay}
                      pricing={value.pricing}
                      issues={problems}
                      pointsOff={pointsOff}
                      pointsHref={pointsHref}
                      siteOn={value.viewerSite}
                      first={index === 0}
                      last={index === value.rewards.length - 1}
                      full={full}
                      onChange={(change) => patch(reward.id, change)}
                      onDuplicate={() =>
                        add(duplicateReward(reward, value.rewards, newId('reward')), index + 1)
                      }
                      onMove={(by) =>
                        update((prev) => ({
                          ...prev,
                          rewards: moveReward(
                            prev.rewards,
                            prev.rewards.findIndex((entry) => entry.id === reward.id),
                            by,
                          ),
                        }))
                      }
                    />
                  </ItemCard>
                );
              })}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={full}
              onClick={() => add(blankReward(newId('reward')))}
              className={buttonClass('secondary')}
            >
              <Plus className="h-4 w-4" aria-hidden /> Add a reward
            </button>
            {full && (
              <span className="text-xs text-[var(--color-fg-muted)]">
                {TWITCH_REWARDS_MAX} rewards at most.
              </span>
            )}
          </div>
        </Card>
      </div>

      <div {...tabPanel('rewards', 'prices', tab)}>
        <Card className="flex flex-col gap-3 p-5">
          <div>
            <h3 className="text-sm font-semibold text-[var(--color-fg)]">Pricing</h3>
            <p className="text-xs text-[var(--color-fg-muted)]">
              For rewards with Role discounts on. The free switch also covers !tts, !bonk and
              !barrage. Limits and the channel cooldown still apply to everyone.
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              label="VIP discount (%)"
              hint={`0 = VIPs pay the full cost. Up to ${TWITCH_REWARD_VIP_DISCOUNT_MAX}%, rounded up, never below 1.`}
            >
              <NumberInput
                value={value.pricing.vipDiscount}
                min={0}
                max={TWITCH_REWARD_VIP_DISCOUNT_MAX}
                onChange={(vipDiscount) =>
                  update((prev) => ({ ...prev, pricing: { ...prev.pricing, vipDiscount } }))
                }
              />
            </Field>
            <div className="flex flex-col justify-end">
              <SwitchRow
                title="Mods and the broadcaster redeem free (also !tts, !bonk, !barrage)"
                checked={value.pricing.modsFree}
                onChange={(modsFree) =>
                  update((prev) => ({ ...prev, pricing: { ...prev.pricing, modsFree } }))
                }
              />
            </div>
          </div>
          <p className="text-sm text-[var(--color-fg-secondary)]">
            Subs earn {multiplierLabel(config.points.subMultiplier)} {currency}
            <span className="text-[var(--color-fg-muted)]">
              {' '}
              · change on the{' '}
              <Link href={pointsHref} className="underline">
                Points page
              </Link>
              .
            </span>
          </p>
        </Card>

        <ViewerSiteCard
          guildId={guildId}
          config={config}
          value={value}
          siteUrl={siteUrl}
          siteAccess={siteAccess}
          onToggle={(viewerSite) => update((prev) => ({ ...prev, viewerSite }))}
        />
      </div>

      <div {...tabPanel('rewards', 'alert', tab)}>
        <RewardAlertsCard
          guildId={guildId}
          overlayUrl={overlayUrl}
          value={value.overlay}
          onChange={(change) =>
            update((prev) => ({ ...prev, overlay: { ...prev.overlay, ...change } }))
          }
          reward={value.rewards.find((reward) => reward.enabled) ?? value.rewards[0] ?? null}
          currency={currency}
        />
      </div>

      {(tab !== 'waiting' || changed) && <SaveDock>{bar}</SaveDock>}
    </div>
  );
}
