'use client';

import { useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { Plus, Trash2 } from 'lucide-react';
import {
  TWITCH_BONK_MAX_COUNT,
  TWITCH_BONK_MAX_REWARDS,
  TWITCH_POINTS_MAX,
  twitchChatConfigProblems,
  type TwitchBonkConfig,
  type TwitchBonkOverlayStatus,
  type TwitchBonkKind,
  type TwitchChatConfig,
} from '@refx/shared';
import { PageHeader } from '../ui/page-header';
import { BonkLive, type BonkModelRow } from './bonk-live';
import { BonkStage, type BonkStageHandle } from './bonk-stage';
import './bonk.css';
import { HeadSwitch } from './head-switch';
import { GlassCard } from '../ui/glass-card';
import { EmptyState } from '../ui/empty-state';
import { Field, inputClass, SaveDock } from '../ui/form';
import { buttonClass } from '../ui/button';
import { Switch } from '../ui/switch';
import { NumberInput, ToggleRow, newId, useSection } from './ui';
import { BonkItems } from './bonk-items';
import { BonkSoundsEditor } from './bonk-sounds-editor';
import { bonkAimFromClick, bonkProblem, prepareBonk } from './bonk-form';
import { useDashboardPath } from '../dashboard-links';

type Bonk = TwitchBonkConfig;
type Trigger = 'command' | 'barrageCommand' | 'bits' | 'subs' | 'giftSubs' | 'follows' | 'raids';

function CardTitle({ title, hint }: { title: string; hint?: ReactNode }) {
  return (
    <div>
      <h3 className="text-sm font-semibold text-[var(--color-fg)]">{title}</h3>
      {hint && <p className="text-xs text-[var(--color-fg-muted)]">{hint}</p>}
    </div>
  );
}

const TABS = [
  ['look', 'Look and feel'],
  ['things', 'Things and sounds'],
  ['who', 'Who can throw'],
  ['setup', 'Setup'],
] as const;
type Tab = (typeof TABS)[number][0];

/** The tab holding the field a save problem is about (null: not one of this page's). */
function tabOfProblem(problem: string): Tab | null {
  if (/^(Aim |VTube Studio port:)/.test(problem)) return 'setup';
  if (
    /^(Item size|Throw time|Arc|Barrage gap|Most on screen|Flinch strength|Recover time|Volume):/.test(
      problem,
    )
  ) {
    return 'look';
  }
  if (
    /^(!bonk |!barrage |Channel cooldown:|Minimum bits:|Bits per item:|Most gems|Sub barrage|Most items|Follow barrage|Raid minimum)|^Turn on Points|channel point reward|reward (items:|is listed)|reward names/.test(
      problem,
    )
  ) {
    return 'who';
  }
  return /item|sound|emote/i.test(problem) ? 'things' : null;
}

/** One trigger (a command or a channel event) with its own switch. */
function TriggerCard({
  title,
  enabled,
  onEnabled,
  children,
}: {
  title: string;
  enabled: boolean;
  onEnabled: (next: boolean) => void;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface-sunken)] p-4">
      <div className="flex items-center justify-between gap-3">
        <p
          className={`text-sm font-medium ${enabled ? 'text-[var(--color-fg)]' : 'text-[var(--color-fg-muted)]'}`}
        >
          {title}
        </p>
        <Switch checked={enabled} onChange={onEnabled} label={`Enable ${title}`} />
      </div>
      {children}
    </div>
  );
}

function Slider({
  value,
  onChange,
  min,
  max,
  step,
  format,
  label,
}: {
  value: number;
  onChange: (next: number) => void;
  min: number;
  max: number;
  step: number;
  format: (value: number) => string;
  label: string;
}) {
  return (
    <div className="flex items-center gap-3">
      <input
        type="range"
        aria-label={label}
        className="n-range min-w-0 flex-1"
        style={{ '--v': `${((value - min) / (max - min)) * 100}%` } as CSSProperties}
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <span className="w-14 shrink-0 text-right text-sm tabular-nums text-[var(--color-fg-secondary)]">
        {format(value)}
      </span>
    </div>
  );
}

/** "One item" or "a barrage of N". */
function KindCount({
  kind,
  count,
  onChange,
}: {
  kind: TwitchBonkKind;
  count: number;
  onChange: (change: { kind?: TwitchBonkKind; count?: number }) => void;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Throws">
        <select
          className={inputClass}
          value={kind}
          onChange={(e) => onChange({ kind: e.target.value as TwitchBonkKind })}
        >
          <option value="single">One item</option>
          <option value="barrage">A barrage</option>
        </select>
      </Field>
      {kind === 'barrage' && (
        <Field label="Items in the barrage">
          <NumberInput
            value={count}
            min={1}
            max={TWITCH_BONK_MAX_COUNT}
            onChange={(next) => onChange({ count: next })}
          />
        </Field>
      )}
    </div>
  );
}

/**
 * Where throws aim before a model is calibrated: a small screen to click on,
 * plus the exact numbers.
 */
function AimPicker({
  x,
  y,
  onChange,
}: {
  x: number;
  y: number;
  onChange: (next: { x: number; y: number }) => void;
}) {
  return (
    <div className="flex flex-wrap items-start gap-4">
      {/* Pointer only: keyboard users set the two numbers instead. */}
      <button
        type="button"
        tabIndex={-1}
        aria-label="Click where throws should aim"
        onClick={(e) => {
          // Space/Enter (or assistive tech) clicks have no position and would aim at 0, 0.
          const aim = bonkAimFromClick(e, e.currentTarget.getBoundingClientRect());
          if (aim) onChange(aim);
        }}
        className="relative aspect-video w-48 shrink-0 cursor-crosshair overflow-hidden rounded-lg border border-[var(--color-line-strong)] bg-[var(--color-surface-sunken)]"
      >
        <span
          className="pointer-events-none absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[var(--color-accent)] bg-[var(--color-accent-soft)]"
          style={{ left: `${x}%`, top: `${y}%` }}
        />
      </button>
      <div className="grid min-w-48 flex-1 gap-3 sm:grid-cols-2">
        <Field label="Across (% from the left)">
          <NumberInput value={x} min={0} max={100} onChange={(next) => onChange({ x: next, y })} />
        </Field>
        <Field label="Down (% from the top)">
          <NumberInput value={y} min={0} max={100} onChange={(next) => onChange({ x, y: next })} />
        </Field>
      </div>
    </div>
  );
}

export function BonkEditor({
  guildId,
  config,
  broadcasterConnected,
  live,
  setup,
}: {
  guildId: string;
  config: TwitchChatConfig;
  /** The streamer connected their Twitch account (cheers, subs and rewards need it). */
  broadcasterConnected: boolean;
  /** What the overlay last reported, for the live half of the page. */
  live: {
    initialStatus: TwitchBonkOverlayStatus | null;
    initialModels: BonkModelRow[];
    bonkOn: boolean;
    moduleEnabled: boolean;
  };
  /** How to connect OBS and VTube Studio (the Setup tab). */
  setup: ReactNode;
}) {
  const [tab, setTab] = useState<Tab>('look');
  const stage = useRef<BonkStageHandle>(null);
  const tabKeys = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    // The page's motion layer also moves tabs with the arrows: don't step a second time.
    if (!step || e.defaultPrevented) return;
    e.preventDefault();
    const at = TABS.findIndex(([id]) => id === tab);
    const next = TABS[(at + step + TABS.length) % TABS.length] ?? TABS[0];
    setTab(next[0]);
    e.currentTarget.querySelector<HTMLElement>(`#bonk-tab-${next[0]}`)?.focus();
  };
  const dash = useDashboardPath();
  const {
    value: bonk,
    update,
    bar,
  } = useSection(
    guildId,
    'bonk',
    config.bonk,
    (next) => {
      const problem =
        bonkProblem(next) ?? twitchChatConfigProblems({ ...config, bonk: next })[0] ?? null;
      // Show the field it names: it may be on another tab.
      const at = problem && tabOfProblem(problem);
      if (at) setTab(at);
      return problem;
    },
    prepareBonk,
  );

  const set = <K extends keyof Bonk>(key: K, next: Bonk[K]) =>
    update((prev) => ({ ...prev, [key]: next }));
  const patch = <K extends Trigger>(key: K, change: Partial<Bonk[K]>) =>
    update((prev) => ({ ...prev, [key]: { ...prev[key], ...change } }));
  const patchReward = (id: string, change: Partial<Bonk['rewards'][number]>) =>
    update((prev) => ({
      ...prev,
      rewards: prev.rewards.map((reward) => (reward.id === id ? { ...reward, ...change } : reward)),
    }));

  const currency = config.points.name.trim() || 'points';
  const pointsOff = !config.points.enabled;
  const overview = (
    <Link href={dash(guildId, '/twitch')} className="underline">
      Overview page
    </Link>
  );
  const pointsWarning = (cost: number) =>
    pointsOff && cost > 0 ? (
      <p className="text-xs text-[var(--color-warning)]">
        Loyalty points are off. Turn them on on the{' '}
        <Link href={dash(guildId, '/twitch/points')} className="underline">
          Points page
        </Link>{' '}
        or set the cost to 0.
      </p>
    ) : null;

  const modsFreeNote = (
    <p className="text-xs text-[var(--color-fg-muted)]">
      Mods and the broadcaster throw free while “Mods and the broadcaster redeem free” is on in
      Pricing (it is {config.rewards.pricing.modsFree ? 'on' : 'off'} now) on the{' '}
      <Link href={dash(guildId, '/twitch/rewards')} className="underline">
        Rewards page
      </Link>
      .
    </p>
  );

  const rewardsFull = bonk.rewards.length >= TWITCH_BONK_MAX_REWARDS;
  const addReward = () => {
    if (rewardsFull) return;
    set('rewards', [
      ...bonk.rewards,
      { id: newId('reward'), enabled: true, title: '', kind: 'single', count: 10 },
    ]);
  };

  const tabs = (
    <div role="tablist" aria-label="Bonk settings" className="n-tabs" onKeyDown={tabKeys}>
      {TABS.map(([id, name]) => (
        <button
          key={id}
          id={`bonk-tab-${id}`}
          type="button"
          role="tab"
          aria-selected={tab === id}
          aria-controls={`bonk-pane-${id}`}
          tabIndex={tab === id ? 0 : -1}
          className="tab"
          onClick={() => setTab(id)}
        >
          {name}
        </button>
      ))}
    </div>
  );
  const pane = (id: Tab) => ({
    id: `bonk-pane-${id}`,
    role: 'tabpanel',
    'aria-labelledby': `bonk-tab-${id}`,
    hidden: tab !== id,
    className: 'pane',
  });

  return (
    <div className="pg-bonk">
      <PageHeader
        title="Bonk"
        description="Viewers throw things at your VTube Studio model on stream. The OBS overlay animates the throws and makes your model flinch."
        actions={
          <>
            <HeadSwitch
              label="Only while live"
              checked={bonk.liveOnly}
              onChange={(liveOnly) => set('liveOnly', liveOnly)}
            />
            <HeadSwitch
              label="Bonk"
              checked={bonk.enabled}
              onChange={(enabled) => set('enabled', enabled)}
            />
          </>
        }
      />
      {bonk.liveOnly && (
        <p className="-mt-4 text-xs text-[var(--color-fg-muted)]">
          While offline, commands are refused (and not charged) and events are ignored. Tests always
          work.
        </p>
      )}

      <BonkLive
        guildId={guildId}
        {...live}
        vtsPort={config.bonk.vtsPort}
        stage={<BonkStage ref={stage} bonk={bonk} />}
        onTest={(what) => stage.current?.play(what)}
        tabs={tabs}
        setupOpen={tab === 'setup'}
      />

      <div {...pane('who')}>
        <GlassCard className="flex flex-col gap-4 p-5">
          <CardTitle
            title="Chat commands"
            hint={
              <>
                Paid with loyalty points, and only charged when the overlay is open and connected to
                VTube Studio. Mods and the broadcaster skip the cooldowns. Permissions are on{' '}
                <Link
                  href={dash(guildId, '/twitch/defaults')}
                  className="text-[var(--color-fg-secondary)] hover:underline"
                >
                  Default Commands
                </Link>
                .
              </>
            }
          />
          <div className="grid gap-3 lg:grid-cols-2">
            <TriggerCard
              title="!bonk"
              enabled={bonk.command.enabled}
              onEnabled={(enabled) => patch('command', { enabled })}
            >
              <p className="text-xs text-[var(--color-fg-muted)]">Throws one item.</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={`Cost (${currency})`} hint="0 = free.">
                  <NumberInput
                    value={bonk.command.cost}
                    min={0}
                    max={TWITCH_POINTS_MAX}
                    onChange={(cost) => patch('command', { cost })}
                  />
                </Field>
                <Field label="Per-viewer cooldown (s)">
                  <NumberInput
                    value={bonk.command.userCooldown}
                    min={0}
                    max={3600}
                    onChange={(userCooldown) => patch('command', { userCooldown })}
                  />
                </Field>
              </div>
              {bonk.command.enabled && bonk.command.cost > 0 ? modsFreeNote : null}
              {pointsWarning(bonk.command.enabled ? bonk.command.cost : 0)}
            </TriggerCard>

            <TriggerCard
              title="!barrage"
              enabled={bonk.barrageCommand.enabled}
              onEnabled={(enabled) => patch('barrageCommand', { enabled })}
            >
              <p className="text-xs text-[var(--color-fg-muted)]">
                Throws a stream of items one after another.
              </p>
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label={`Cost (${currency})`} hint="0 = free.">
                  <NumberInput
                    value={bonk.barrageCommand.cost}
                    min={0}
                    max={TWITCH_POINTS_MAX}
                    onChange={(cost) => patch('barrageCommand', { cost })}
                  />
                </Field>
                <Field label="Items">
                  <NumberInput
                    value={bonk.barrageCommand.count}
                    min={2}
                    max={TWITCH_BONK_MAX_COUNT}
                    onChange={(count) => patch('barrageCommand', { count })}
                  />
                </Field>
                <Field label="Per-viewer cooldown (s)">
                  <NumberInput
                    value={bonk.barrageCommand.userCooldown}
                    min={0}
                    max={3600}
                    onChange={(userCooldown) => patch('barrageCommand', { userCooldown })}
                  />
                </Field>
              </div>
              {bonk.barrageCommand.enabled && bonk.barrageCommand.cost > 0 ? modsFreeNote : null}
              {pointsWarning(bonk.barrageCommand.enabled ? bonk.barrageCommand.cost : 0)}
            </TriggerCard>
          </div>
          <div className="grid items-start gap-3 lg:grid-cols-2">
            <div className="max-w-xs">
              <Field
                label="Channel cooldown (s)"
                hint="Between any two !bonk or !barrage from anyone. 0 = none."
              >
                <NumberInput
                  value={bonk.globalCooldown}
                  min={0}
                  max={600}
                  onChange={(globalCooldown) => set('globalCooldown', globalCooldown)}
                />
              </Field>
            </div>
            <ToggleRow
              title="Reply in chat"
              description={`After a throw, tell the viewer what it cost and how many ${currency} they have left.`}
              checked={bonk.confirm}
              onChange={(confirm) => set('confirm', confirm)}
            />
          </div>
        </GlassCard>

        <GlassCard className="flex flex-col gap-4 p-5">
          <CardTitle
            title="Channel events"
            hint="These throw on their own, free, whether or not anyone is watching the overlay."
          />
          {!broadcasterConnected && (
            <p className="text-xs text-[var(--color-warning)]">
              Connect the broadcaster on the {overview}: Twitch only tells the bot about cheers,
              subs and channel point rewards with the streamer’s permission.
            </p>
          )}
          <div className="grid gap-3 lg:grid-cols-2">
            <TriggerCard
              title="Bits cheers"
              enabled={bonk.bits.enabled}
              onEnabled={(enabled) => patch('bits', { enabled })}
            >
              <p className="text-xs text-[var(--color-fg-muted)]">
                Throws bit gems, one per “bits per item” (bigger cheers throw bigger gems).
              </p>
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="Minimum bits">
                  <NumberInput
                    value={bonk.bits.min}
                    min={1}
                    max={1_000_000}
                    onChange={(min) => patch('bits', { min })}
                  />
                </Field>
                <Field label="Bits per item">
                  <NumberInput
                    value={bonk.bits.perItem}
                    min={1}
                    max={100_000}
                    onChange={(perItem) => patch('bits', { perItem })}
                  />
                </Field>
                <Field label="Most gems">
                  <NumberInput
                    value={bonk.bits.max}
                    min={1}
                    max={TWITCH_BONK_MAX_COUNT}
                    onChange={(max) => patch('bits', { max })}
                  />
                </Field>
              </div>
            </TriggerCard>

            <TriggerCard
              title="Subs and resubs"
              enabled={bonk.subs.enabled}
              onEnabled={(enabled) => patch('subs', { enabled })}
            >
              <KindCount
                kind={bonk.subs.kind}
                count={bonk.subs.count}
                onChange={(change) => patch('subs', change)}
              />
            </TriggerCard>

            <TriggerCard
              title="Gift subs"
              enabled={bonk.giftSubs.enabled}
              onEnabled={(enabled) => patch('giftSubs', { enabled })}
            >
              <p className="text-xs text-[var(--color-fg-muted)]">
                One item per gifted sub, as a barrage.
              </p>
              <Field label="Most items per gift" hint="For big gift bombs.">
                <NumberInput
                  value={bonk.giftSubs.max}
                  min={1}
                  max={TWITCH_BONK_MAX_COUNT}
                  onChange={(max) => patch('giftSubs', { max })}
                />
              </Field>
            </TriggerCard>

            <TriggerCard
              title="Follows"
              enabled={bonk.follows.enabled}
              onEnabled={(enabled) => patch('follows', { enabled })}
            >
              <p className="text-xs text-[var(--color-fg-muted)]">
                Once per viewer a month, so re-follows don’t repeat it.
              </p>
              <KindCount
                kind={bonk.follows.kind}
                count={bonk.follows.count}
                onChange={(change) => patch('follows', change)}
              />
            </TriggerCard>

            <TriggerCard
              title="Raids"
              enabled={bonk.raids.enabled}
              onEnabled={(enabled) => patch('raids', { enabled })}
            >
              <p className="text-xs text-[var(--color-fg-muted)]">
                Throws one of the raider’s emotes per viewer (or your items, if they have none).
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Minimum viewers">
                  <NumberInput
                    value={bonk.raids.minViewers}
                    min={1}
                    max={100_000}
                    onChange={(minViewers) => patch('raids', { minViewers })}
                  />
                </Field>
                <Field label="Most items">
                  <NumberInput
                    value={bonk.raids.max}
                    min={1}
                    max={TWITCH_BONK_MAX_COUNT}
                    onChange={(max) => patch('raids', { max })}
                  />
                </Field>
              </div>
            </TriggerCard>
          </div>
        </GlassCard>

        <GlassCard className="flex flex-col gap-4 p-5">
          <CardTitle
            title="Channel point rewards"
            hint="Make the reward on Twitch yourself (Creator Dashboard → Viewer Rewards → Channel Points), then enter its exact name here. Matched ignoring case. Channel points need Twitch Affiliate or Partner."
          />
          {bonk.rewards.length === 0 ? (
            <EmptyState compact art="pad" title="No rewards bonk yet" />
          ) : (
            <div className="flex flex-col gap-2">
              {bonk.rewards.map((reward) => (
                <div
                  key={reward.id}
                  className="grid items-end gap-3 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface-sunken)] px-3 py-2.5 md:grid-cols-[1fr_150px_120px_auto]"
                >
                  <Field label="Reward name">
                    <input
                      className={inputClass}
                      value={reward.title}
                      maxLength={45}
                      placeholder="Bonk the streamer"
                      onChange={(e) => patchReward(reward.id, { title: e.target.value })}
                    />
                  </Field>
                  <Field label="Throws">
                    <select
                      className={inputClass}
                      value={reward.kind}
                      onChange={(e) =>
                        patchReward(reward.id, { kind: e.target.value as TwitchBonkKind })
                      }
                    >
                      <option value="single">One item</option>
                      <option value="barrage">A barrage</option>
                    </select>
                  </Field>
                  {reward.kind === 'barrage' ? (
                    <Field label="Items">
                      <NumberInput
                        value={reward.count}
                        min={1}
                        max={TWITCH_BONK_MAX_COUNT}
                        onChange={(count) => patchReward(reward.id, { count })}
                      />
                    </Field>
                  ) : (
                    <span className="hidden md:block" />
                  )}
                  <div className="flex items-center gap-1 pb-1.5">
                    <Switch
                      checked={reward.enabled}
                      onChange={(enabled) => patchReward(reward.id, { enabled })}
                      label={`Enable ${reward.title || 'this reward'}`}
                    />
                    <button
                      type="button"
                      onClick={() =>
                        set(
                          'rewards',
                          bonk.rewards.filter((r) => r.id !== reward.id),
                        )
                      }
                      aria-label={`Remove ${reward.title || 'this reward'}`}
                      className="grid h-11 w-11 place-items-center rounded-md text-[var(--color-fg-muted)] hover:text-[var(--color-danger)] md:h-8 md:w-8"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={addReward}
              disabled={rewardsFull}
              className={buttonClass('secondary', 'sm')}
            >
              <Plus className="h-4 w-4" /> Add a reward
            </button>
            {rewardsFull && (
              <span className="text-xs text-[var(--color-fg-muted)]">
                {TWITCH_BONK_MAX_REWARDS} rewards at most.
              </span>
            )}
          </div>
          <p className="text-xs text-[var(--color-fg-muted)]">
            Twitch only lets the app that made a reward refund it, so if a throw doesn’t show (the
            overlay was closed), mods refund it by hand in the reward queue.
          </p>
        </GlassCard>
      </div>

      <div {...pane('things')}>
        <GlassCard className="flex flex-col gap-4 p-5">
          <CardTitle
            title="Sounds"
            hint="Upload your own hit sounds, then pick one for each item below."
          />
          <BonkSoundsEditor
            guildId={guildId}
            bonk={bonk}
            update={update}
            checkInSound={config.checkIn.sound}
          />
        </GlassCard>

        <GlassCard className="flex flex-col gap-4 p-5">
          <CardTitle
            title="What gets thrown"
            hint="Each throw picks an item that’s on, more often the higher its weight. Size × scales it on top of the item size below. Your own items need an image uploaded here (PNG, JPG, GIF or WebP; transparent PNGs look best)."
          />
          <BonkItems
            guildId={guildId}
            items={bonk.items}
            sound={{
              sounds: bonk.sounds,
              defaultSound: bonk.defaultSound,
              volume: bonk.volume,
              varyPitch: bonk.varyPitch,
            }}
            onChange={(change) => update((prev) => ({ ...prev, items: change(prev.items) }))}
          />
          <div className="grid gap-3 border-t border-[var(--color-line)] pt-4 sm:grid-cols-[1fr_200px]">
            <ToggleRow
              title="Mix in the channel’s emotes"
              description="Your Twitch emotes are thrown along with the items."
              checked={bonk.emotes.enabled}
              onChange={(enabled) => set('emotes', { ...bonk.emotes, enabled })}
            />
            <Field label="Emote weight" hint="Compared with one item of weight 1.">
              <NumberInput
                value={bonk.emotes.weight}
                min={1}
                max={10}
                onChange={(weight) => set('emotes', { ...bonk.emotes, weight })}
              />
            </Field>
          </div>
        </GlassCard>
      </div>

      <div {...pane('look')}>
        <p className="text-xs text-[var(--color-fg-muted)]">
          Try a change on the stage above. The overlay gets it a few seconds after you save.
        </p>
        <div className="grid items-start gap-4 lg:grid-cols-3">
          <GlassCard className="flex flex-col gap-4 p-5">
            <h3 className="text-base font-semibold text-[var(--color-fg)]">The throw</h3>
            <Field label="Item size" hint="In pixels on a 1080p overlay.">
              <Slider
                label="Item size"
                value={bonk.itemSize}
                min={20}
                max={400}
                step={5}
                format={(v) => `${v}px`}
                onChange={(itemSize) => set('itemSize', itemSize)}
              />
            </Field>
            <Field label="Throw time" hint="How long an item takes to reach the model.">
              <Slider
                label="Throw time"
                value={bonk.throwMs}
                min={200}
                max={3000}
                step={50}
                format={(v) => `${(v / 1000).toFixed(2)}s`}
                onChange={(throwMs) => set('throwMs', throwMs)}
              />
            </Field>
            <Field label="Arc" hint="0 = straight line.">
              <Slider
                label="Arc"
                value={bonk.arc}
                min={0}
                max={100}
                step={1}
                format={(v) => `${v}%`}
                onChange={(arc) => set('arc', arc)}
              />
            </Field>
            <Field label="Thrown from">
              <select
                className={inputClass}
                value={bonk.side}
                onChange={(e) => set('side', e.target.value as Bonk['side'])}
              >
                <option value="both">Both sides</option>
                <option value="left">The left</option>
                <option value="right">The right</option>
              </select>
            </Field>
          </GlassCard>
          <GlassCard className="flex flex-col gap-4 p-5">
            <h3 className="text-base font-semibold text-[var(--color-fg)]">The hit</h3>
            <Field label="Flinch strength" hint="How hard the model reacts. 0 = not at all.">
              <Slider
                label="Flinch strength"
                value={bonk.flinch}
                min={0}
                max={100}
                step={1}
                format={(v) => `${v}%`}
                onChange={(flinch) => set('flinch', flinch)}
              />
            </Field>
            <Field label="Recover time" hint="How long it takes to settle back.">
              <Slider
                label="Recover time"
                value={bonk.recoverMs}
                min={100}
                max={5000}
                step={50}
                format={(v) => `${(v / 1000).toFixed(1)}s`}
                onChange={(recoverMs) => set('recoverMs', recoverMs)}
              />
            </Field>
            <Field label="Volume" hint="For every hit sound. Each upload has its own volume too.">
              <Slider
                label="Volume"
                value={bonk.volume}
                min={0}
                max={100}
                step={1}
                format={(v) => `${v}%`}
                onChange={(volume) => set('volume', volume)}
              />
            </Field>
            <ToggleRow
              title="Close eyes when hit"
              description="The model squeezes its eyes shut for a moment."
              checked={bonk.closeEyes}
              onChange={(closeEyes) => set('closeEyes', closeEyes)}
            />
          </GlassCard>
          <GlassCard className="flex flex-col gap-4 p-5">
            <h3 className="text-base font-semibold text-[var(--color-fg)]">A barrage</h3>
            <Field label="Barrage gap" hint="Time between items in a barrage.">
              <Slider
                label="Barrage gap"
                value={bonk.barrageGapMs}
                min={30}
                max={2000}
                step={10}
                format={(v) => `${v}ms`}
                onChange={(barrageGapMs) => set('barrageGapMs', barrageGapMs)}
              />
            </Field>
            <Field label="Most on screen" hint="More wait their turn.">
              <NumberInput
                value={bonk.maxOnScreen}
                min={1}
                max={100}
                onChange={(maxOnScreen) => set('maxOnScreen', maxOnScreen)}
              />
            </Field>
          </GlassCard>
        </div>
      </div>

      <div {...pane('setup')}>
        <GlassCard className="grid items-start gap-6 p-5 lg:grid-cols-[1.6fr_1fr]">
          <div className="flex flex-col gap-2">
            <CardTitle
              title="Fallback aim"
              hint="Used until you calibrate the loaded model (and when no model is loaded): throws aim at this spot on the screen. Click the little screen to move it."
            />
            <AimPicker x={bonk.aim.x} y={bonk.aim.y} onChange={(aim) => set('aim', aim)} />
          </div>
          <Field
            label="VTube Studio port"
            hint="VTube Studio → Settings → Start API shows it. 8001 unless you changed it."
          >
            <NumberInput
              value={bonk.vtsPort}
              min={1024}
              max={65535}
              onChange={(vtsPort) => set('vtsPort', vtsPort)}
            />
          </Field>
        </GlassCard>
        {setup}
      </div>

      <SaveDock>{bar}</SaveDock>
    </div>
  );
}
