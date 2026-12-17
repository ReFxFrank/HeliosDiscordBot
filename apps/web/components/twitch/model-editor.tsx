'use client';

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { Loader2, Play, Plus } from 'lucide-react';
import {
  TWITCH_MODEL_ACTIONS_MAX,
  TWITCH_MODEL_EXPRESSION_MODES,
  TWITCH_MODEL_ACTION_KINDS,
  TWITCH_POINTS_MAX,
  findBonkHotkey,
  modelActionDefaultsForHotkey,
  twitchChatConfigProblems,
  type TwitchBonkModelHotkey,
  type TwitchBonkOverlayStatus,
  type TwitchChatConfig,
  type TwitchModelActionKind,
  type TwitchModelExpressionMode,
} from '@refx/shared';
import { modelActionPlay, modelActionsStatus, modelReset } from '../../lib/twitch-model-actions';
import { GlassCard } from '../ui/glass-card';
import { Field, inputClass } from '../ui/form';
import { Switch } from '../ui/switch';
import { buttonClass } from '../ui/button';
import { EmptyState } from '../ui/empty-state';
import { ItemCard, NumberInput, PermissionSelect, ToggleRow, newId, useSection } from './ui';
import { bonkStatusRefreshMs } from './bonk-form';
import {
  MODEL_EXPRESSION_MODE_LABELS,
  MODEL_KIND_LABELS,
  addModelSuggestions,
  blankModelAction,
  modelActionFromHotkey,
  modelActionSummary,
  modelActionUses,
  modelActionsProblem,
  modelHotkeyRef,
  modelKindForType,
  modelSuggestionRows,
  prepareModelActions,
  type ModelAction,
} from './model-form';
import {
  CardTitle,
  ModelHotkeyList,
  ModelStatusCard,
  ModelSuggestions,
  TONE_TEXT,
  type PlayResult,
} from './model-live';
import { useDashboardPath } from '../dashboard-links';

/** One trigger with its own switch (like Bonk's). */
function TriggerBox({
  title,
  enabled,
  onEnabled,
  children,
}: {
  title: string;
  enabled: boolean;
  onEnabled: (next: boolean) => void;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface-sunken)] p-3">
      <div className="flex items-center justify-between gap-3">
        <p
          className={`text-sm font-medium ${enabled ? 'text-[var(--color-fg)]' : 'text-[var(--color-fg-subtle)]'}`}
        >
          {title}
        </p>
        <Switch checked={enabled} onChange={onEnabled} label={title} />
      </div>
      {enabled && children}
    </div>
  );
}

function playMessage(result: { ok: boolean; note?: string; error?: string }): PlayResult {
  if (!result.ok) return { tone: 'bad', message: result.error ?? 'Couldn’t send it.' };
  return result.note
    ? { tone: 'warn', message: result.note }
    : { tone: 'good', message: 'Sent. It should play within a second.' };
}

/** The editor for one action. */
function ActionEditor({
  action,
  hotkeys,
  truncated,
  modelName,
  currency,
  pointsOff,
  pointsHref,
  playing,
  result,
  onChange,
  onPlay,
}: {
  action: ModelAction;
  /** The loaded model's hotkeys, when the overlay lists them. */
  hotkeys: TwitchBonkModelHotkey[] | null;
  /** The list is only part of the model's, so a hotkey it lacks may still exist. */
  truncated: boolean;
  modelName: string | null;
  currency: string;
  pointsOff: boolean;
  pointsHref: string;
  playing: boolean;
  result: PlayResult | null;
  onChange: (change: (prev: ModelAction) => ModelAction) => void;
  onPlay: () => void;
}) {
  const patch = (change: Partial<ModelAction>) => onChange((prev) => ({ ...prev, ...change }));
  const live = hotkeys ? findBonkHotkey(hotkeys, action.hotkey) : null;
  const pick = (id: string) => {
    const hotkey = hotkeys?.find((entry) => entry.id === id);
    if (!hotkey) return;
    onChange((prev) => ({
      ...prev,
      hotkey: modelHotkeyRef(hotkey),
      kind: modelKindForType(hotkey.type),
    }));
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-3 md:grid-cols-[1fr_1.4fr]">
        <Field label="Name" hint="Shown here and on the public commands page.">
          <input
            className={inputClass}
            value={action.label}
            maxLength={40}
            placeholder="Head pat"
            onChange={(e) => patch({ label: e.target.value })}
          />
        </Field>
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium text-[var(--color-fg-secondary)]">Hotkey in VTube Studio</span>
          <div className="grid gap-2 sm:grid-cols-2">
            {hotkeys && hotkeys.length > 0 && (
              <select
                className={inputClass}
                aria-label="Pick a hotkey from the loaded model"
                value={live?.id ?? ''}
                onChange={(e) => pick(e.target.value)}
              >
                <option value="">{live ? 'Pick a hotkey…' : 'Not on the model: pick one…'}</option>
                {hotkeys.map((hotkey) => (
                  <option key={hotkey.id} value={hotkey.id}>
                    {hotkey.name || hotkey.id}
                  </option>
                ))}
              </select>
            )}
            <input
              className={inputClass}
              aria-label="Hotkey name"
              value={action.hotkey.name}
              maxLength={64}
              placeholder="Anim Head Pat"
              // A typed name is matched by name (ignoring case), so the old id goes.
              onChange={(e) => patch({ hotkey: { id: '', name: e.target.value } })}
            />
          </div>
          {hotkeys ? (
            live ? (
              <span className="text-xs text-[var(--color-success)]">
                Found on {modelName ?? 'the loaded model'}.
              </span>
            ) : truncated ? (
              <span className="text-xs text-[var(--color-fg-muted)]">
                {modelName ?? 'The loaded model'} has more hotkeys than the overlay lists, so this
                one can’t be checked. It will still be tried.
              </span>
            ) : (
              <span className="text-xs text-[var(--color-warning)]">
                {modelName ?? 'The loaded model'} has no hotkey called “{action.hotkey.name || '…'}
                ”. Pick one from the list, or check the name in VTube Studio.
              </span>
            )
          ) : (
            <span className="text-xs text-[var(--color-fg-muted)]">
              The exact hotkey name from VTube Studio. Open the overlay to pick from a list.
            </span>
          )}
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="What it is">
          <select
            className={inputClass}
            value={action.kind}
            onChange={(e) => patch({ kind: e.target.value as TwitchModelActionKind })}
          >
            {TWITCH_MODEL_ACTION_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {MODEL_KIND_LABELS[kind]}
              </option>
            ))}
          </select>
        </Field>
        {action.kind === 'expression' && (
          <Field label="Expression">
            <select
              className={inputClass}
              value={action.expression.mode}
              onChange={(e) =>
                patch({
                  expression: {
                    ...action.expression,
                    mode: e.target.value as TwitchModelExpressionMode,
                  },
                })
              }
            >
              {TWITCH_MODEL_EXPRESSION_MODES.map((mode) => (
                <option key={mode} value={mode}>
                  {MODEL_EXPRESSION_MODE_LABELS[mode]}
                </option>
              ))}
            </select>
          </Field>
        )}
        {action.kind !== 'expression' && (
          <Field
            label="Length (seconds)"
            hint="How long it plays. The next action waits this long, so they never stack."
          >
            <input
              type="number"
              className={inputClass}
              value={Number.isFinite(action.length) ? action.length : ''}
              min={0.5}
              max={60}
              step={0.5}
              onChange={(e) =>
                patch({ length: e.target.value === '' ? Number.NaN : Number(e.target.value) })
              }
            />
          </Field>
        )}
        {action.kind === 'expression' && action.expression.mode === 'timed' && (
          <Field
            label="Switch back after (s)"
            hint="Interacts like Squeeze switch back off after these seconds, so they never stay on. A new trigger restarts the clock."
          >
            <NumberInput
              value={action.expression.seconds}
              min={1}
              max={600}
              onChange={(seconds) => patch({ expression: { ...action.expression, seconds } })}
            />
          </Field>
        )}
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <TriggerBox
          title="Chat command"
          enabled={action.command.enabled}
          onEnabled={(enabled) => patch({ command: { ...action.command, enabled } })}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Command" hint="Without the !">
              <input
                className={`${inputClass} font-mono`}
                value={action.command.name}
                maxLength={31}
                placeholder="headpat"
                onChange={(e) =>
                  patch({
                    command: { ...action.command, name: e.target.value.replace(/\s+/g, '') },
                  })
                }
              />
            </Field>
            <Field label="Who can use it">
              <PermissionSelect
                value={action.command.permission}
                onChange={(permission) => patch({ command: { ...action.command, permission } })}
              />
            </Field>
            <Field label={`Cost (${currency})`} hint="0 = free.">
              <NumberInput
                value={action.command.cost}
                min={0}
                max={TWITCH_POINTS_MAX}
                onChange={(cost) => patch({ command: { ...action.command, cost } })}
              />
            </Field>
            <Field label="Per-viewer cooldown (s)" hint="Mods and the broadcaster skip it.">
              <NumberInput
                value={action.command.userCooldown}
                min={0}
                max={3600}
                onChange={(userCooldown) => patch({ command: { ...action.command, userCooldown } })}
              />
            </Field>
          </div>
          {pointsOff && action.command.cost > 0 && (
            <p className="text-xs text-[var(--color-warning)]">
              Loyalty points are off. Turn them on on the{' '}
              <Link href={pointsHref} className="underline">
                Points page
              </Link>{' '}
              or set the cost to 0.
            </p>
          )}
        </TriggerBox>

        <TriggerBox
          title="Channel point reward"
          enabled={action.reward.enabled}
          onEnabled={(enabled) => patch({ reward: { ...action.reward, enabled } })}
        >
          <Field label="Reward name" hint="Its exact title on Twitch, matched ignoring case.">
            <input
              className={inputClass}
              value={action.reward.title}
              maxLength={45}
              placeholder="Head pat"
              onChange={(e) => patch({ reward: { ...action.reward, title: e.target.value } })}
            />
          </Field>
        </TriggerBox>

        <TriggerBox
          title="Bits cheers"
          enabled={action.bits.enabled}
          onEnabled={(enabled) => patch({ bits: { ...action.bits, enabled } })}
        >
          <Field label="Minimum bits">
            <NumberInput
              value={action.bits.min}
              min={1}
              max={1_000_000}
              onChange={(min) => patch({ bits: { ...action.bits, min } })}
            />
          </Field>
        </TriggerBox>

        <div className="grid grid-cols-2 gap-2">
          <TriggerBox
            title="Subs and resubs"
            enabled={action.subs}
            onEnabled={(subs) => patch({ subs })}
          />
          <TriggerBox
            title="Gift subs"
            enabled={action.giftSubs}
            onEnabled={(giftSubs) => patch({ giftSubs })}
          />
          <TriggerBox
            title="Follows"
            enabled={action.follows}
            onEnabled={(follows) => patch({ follows })}
          />
          <TriggerBox
            title="Raids"
            enabled={action.raids}
            onEnabled={(raids) => patch({ raids })}
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 border-t border-[var(--color-line)] pt-3">
        <button
          type="button"
          disabled={playing || !action.hotkey.name.trim()}
          onClick={onPlay}
          className={buttonClass('secondary')}
        >
          {playing ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Play className="h-4 w-4" aria-hidden />
          )}
          Play now
        </button>
        {result ? (
          <span role="status" className={`text-xs ${TONE_TEXT[result.tone]}`}>
            {result.message}
          </span>
        ) : (
          <span className="text-xs text-[var(--color-fg-muted)]">
            Plays it on stream with the choices above, saved or not.
          </span>
        )}
      </div>
    </div>
  );
}

/**
 * The Model page: model actions press the streamer's VTube Studio hotkeys
 * (animations, expressions) through the Bonk overlay, from chat commands,
 * channel point rewards, cheers, subs, gift subs, follows and raids.
 */
export function ModelEditor({
  guildId,
  config,
  moduleEnabled,
  broadcasterConnected,
  initialStatus,
}: {
  guildId: string;
  config: TwitchChatConfig;
  moduleEnabled: boolean;
  /** The streamer connected their Twitch account (cheers, subs and rewards need it). */
  broadcasterConnected: boolean;
  initialStatus: TwitchBonkOverlayStatus | null;
}) {
  const dash = useDashboardPath();
  const { value, update, bar } = useSection(
    guildId,
    'modelActions',
    config.modelActions,
    (next) =>
      modelActionsProblem(next) ??
      twitchChatConfigProblems({ ...config, modelActions: next })[0] ??
      null,
    prepareModelActions,
  );
  const [status, setStatus] = useState(initialStatus);
  const [now, setNow] = useState(() => Date.now());
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const [playing, setPlaying] = useState<string | null>(null);
  const [result, setResult] = useState<{ id: string; result: PlayResult } | null>(null);

  const refresh = useCallback(async () => {
    try {
      const next = await modelActionsStatus(guildId);
      setStatus(next.status);
    } catch {
      // Keep showing the last status; the next poll tries again.
    }
    setNow(Date.now());
  }, [guildId]);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      if (document.visibilityState === 'visible') await refresh();
      if (!stopped) timer = setTimeout(tick, bonkStatusRefreshMs(false));
    };
    timer = setTimeout(tick, bonkStatusRefreshMs(false));
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [refresh]);

  const model = status?.vts === 'connected' ? status.model : null;
  const hotkeys = model ? (status?.hotkeys ?? null) : null;
  const truncated = Boolean(model && status?.hotkeysTruncated);
  const full = value.actions.length >= TWITCH_MODEL_ACTIONS_MAX;
  const suggestions = useMemo(
    () => modelSuggestionRows(value.actions, hotkeys, truncated),
    [value.actions, hotkeys, truncated],
  );
  const currency = config.points.name.trim() || 'points';
  const set = <K extends keyof typeof value>(key: K, next: (typeof value)[K]) =>
    update((prev) => ({ ...prev, [key]: next }));
  const patchAction = (id: string, change: (prev: ModelAction) => ModelAction) =>
    update((prev) => ({
      ...prev,
      actions: prev.actions.map((action) => (action.id === id ? change(action) : action)),
    }));
  const addAction = (action: ModelAction) => {
    if (full) return;
    update((prev) => ({ ...prev, actions: [...prev.actions, action] }));
    setOpen((ids) => new Set(ids).add(action.id));
  };

  const [resetting, setResetting] = useState(false);
  const [resetResult, setResetResult] = useState<PlayResult | null>(null);
  const reset = () => {
    setResetting(true);
    setResetResult(null);
    void modelReset(guildId)
      .then((answer) =>
        setResetResult(
          answer.ok && !answer.note
            ? { tone: 'good', message: 'Reset sent. Everything should switch off in a moment.' }
            : playMessage(answer),
        ),
      )
      .catch(() => setResetResult({ tone: 'bad', message: 'Couldn’t send it.' }))
      .finally(() => setResetting(false));
  };

  const play = (key: string, input: Parameters<typeof modelActionPlay>[1]) => {
    setPlaying(key);
    setResult(null);
    void modelActionPlay(guildId, input)
      .then((answer) => setResult({ id: key, result: playMessage(answer) }))
      .catch(() => setResult({ id: key, result: { tone: 'bad', message: 'Couldn’t send it.' } }))
      .finally(() => setPlaying(null));
  };

  return (
    <div className="flex flex-col gap-4">
      <ModelStatusCard
        status={status}
        now={now}
        vtsPort={config.bonk.vtsPort}
        bonkHref={dash(guildId, '/twitch/bonk')}
        onReset={reset}
        resetting={resetting}
        resetResult={resetResult}
      />

      {(!moduleEnabled || !value.enabled) && (
        <p className="rounded-lg border border-[var(--color-warning)]/30 bg-[var(--color-warning)]/10 px-3 py-2 text-sm text-[var(--color-warning)]">
          {!moduleEnabled
            ? 'The Twitch chat bot is turned off on the Overview page, so chat and channel events can’t play anything. Play buttons still work.'
            : 'Model actions are turned off below, so chat and channel events can’t play anything. Turn them on and save when you’re ready. Play buttons still work.'}
        </p>
      )}

      <ModelSuggestions
        rows={suggestions}
        modelName={hotkeys ? (model?.name ?? null) : null}
        full={full}
        onAdd={() =>
          update((prev) => ({
            ...prev,
            actions: addModelSuggestions(prev.actions, hotkeys, () => newId('act'), truncated),
          }))
        }
      />

      <ModelHotkeyList
        status={status}
        isAdded={(hotkey) => modelActionUses(value.actions, hotkey)}
        full={full}
        playing={playing}
        result={result}
        onAdd={(hotkey) => addAction(modelActionFromHotkey(hotkey, newId('act')))}
        onPlay={(hotkey) => {
          // Never a plain toggle (it would stay on): expressions switch back off, interacts after 3 s.
          const defaults = modelActionDefaultsForHotkey(hotkey);
          play(hotkey.id, {
            hotkey: modelHotkeyRef(hotkey),
            kind: modelKindForType(hotkey.type),
            expression: defaults.expression,
            length: defaults.length,
          });
        }}
      />

      <GlassCard className="flex flex-col gap-4 p-5">
        <ToggleRow
          title="Model actions"
          description="Let chat commands and channel events play your model’s animations and expressions."
          checked={value.enabled}
          onChange={(enabled) => set('enabled', enabled)}
        />
        <ToggleRow
          title="Only while live"
          description="Commands are refused (and not charged) and events are ignored while offline. Play buttons always work."
          checked={value.liveOnly}
          onChange={(liveOnly) => set('liveOnly', liveOnly)}
        />
        <div className="max-w-xs">
          <Field
            label="Channel cooldown (s)"
            hint="Between any two action commands from anyone. 0 = none."
          >
            <NumberInput
              value={value.globalCooldown}
              min={0}
              max={600}
              onChange={(globalCooldown) => set('globalCooldown', globalCooldown)}
            />
          </Field>
        </div>
        <p className="text-xs text-[var(--color-fg-muted)]">
          Works through the Bonk overlay in OBS, so it has to be open and allowed in VTube Studio
          (set it up on the{' '}
          <Link href={dash(guildId, '/twitch/bonk')} className="underline">
            Bonk page
          </Link>
          ; Bonk itself can stay off). The keybinds you set in VTube Studio don’t matter: the
          overlay presses the hotkey directly. Expressions like Hair off can switch back on their
          own after a few seconds. Commands only charge {currency} when the overlay is open and
          connected, and they don’t reply in chat unless something’s wrong.
        </p>
        {!broadcasterConnected && (
          <p className="text-xs text-[var(--color-warning)]">
            Connect the broadcaster on the{' '}
            <Link href={dash(guildId, '/twitch')} className="underline">
              Overview page
            </Link>
            : Twitch only tells the bot about cheers, subs and channel point rewards with the
            streamer’s permission.
          </p>
        )}
      </GlassCard>

      <GlassCard className="flex flex-col gap-3 p-5">
        <CardTitle
          title="Actions"
          hint="Each one presses a hotkey when any of its triggers happens. Several actions can share a reward."
        />
        {value.actions.length === 0 ? (
          <EmptyState
            compact
            title="No actions yet"
            description="Add the suggestions above, a hotkey from the list, or one by hand."
          />
        ) : (
          <div className="flex flex-col gap-2">
            {value.actions.map((action) => (
              <ItemCard
                key={action.id}
                title={action.label || 'New action'}
                subtitle={modelActionSummary(action, currency)}
                enabled={action.enabled}
                open={open.has(action.id)}
                onToggle={() =>
                  setOpen((ids) => {
                    const next = new Set(ids);
                    if (next.has(action.id)) next.delete(action.id);
                    else next.add(action.id);
                    return next;
                  })
                }
                onEnabled={(enabled) => patchAction(action.id, (prev) => ({ ...prev, enabled }))}
                onRemove={() =>
                  update((prev) => ({
                    ...prev,
                    actions: prev.actions.filter((entry) => entry.id !== action.id),
                  }))
                }
              >
                <ActionEditor
                  action={action}
                  hotkeys={hotkeys}
                  truncated={truncated}
                  modelName={model?.name ?? null}
                  currency={currency}
                  pointsOff={!config.points.enabled}
                  pointsHref={dash(guildId, '/twitch/points')}
                  playing={playing === action.id}
                  result={result?.id === action.id ? result.result : null}
                  onChange={(change) => patchAction(action.id, change)}
                  onPlay={() =>
                    play(action.id, {
                      hotkey: { id: action.hotkey.id.trim(), name: action.hotkey.name.trim() },
                      kind: action.kind,
                      expression: action.expression,
                      length: action.length,
                    })
                  }
                />
              </ItemCard>
            ))}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={full}
            onClick={() => addAction(blankModelAction(newId('act')))}
            className={buttonClass('secondary')}
          >
            <Plus className="h-4 w-4" aria-hidden /> Add an action
          </button>
          {full && (
            <span className="text-xs text-[var(--color-fg-muted)]">
              {TWITCH_MODEL_ACTIONS_MAX} actions at most.
            </span>
          )}
        </div>
      </GlassCard>

      <GlassCard className="sticky bottom-4 z-10 p-4">{bar}</GlassCard>
    </div>
  );
}
