'use client';

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { Loader2, Trash2 } from 'lucide-react';
import {
  DECK_MEDIA_MODES,
  DECK_MUTE_MODES,
  DECK_SOURCE_MODES,
  TWITCH_DECK_COLORS,
  TWITCH_DECK_ICONS,
  TWITCH_DECK_LABEL_MAX,
  TWITCH_DECK_SAY_MAX,
  TWITCH_MODEL_EXPRESSION_MODES,
  deckAppName,
  deckModsDefault,
  isDeckEmoji,
  isDeckIcon,
  modelActionDefaultsForHotkey,
  type TwitchBonkOverlayStatus,
  type TwitchDeckAction,
  type TwitchDeckButton,
  type TwitchModelActionsConfig,
} from '@refx/shared';
import { deckStatusApp, type DeckPressResult } from '../../../lib/frog-deck';
import { buttonClass } from '../../ui/button';
import { Field, inputClass } from '../../ui/form';
import { DeckIcon } from './deck-art';
import {
  DECK_ACTION_CHOICES,
  DECK_SWATCHES,
  blankDeckAction,
  deckButtonColors,
  deckButtonProblem,
  deckChoiceLook,
  deckChoiceOf,
  type DeckChoice,
} from './deck-form';

/**
 * Editing one Frog Deck button: its label, icon (or an emoji), colour, what
 * it does and whether mods may press it. Scene, audio, source, media and
 * hotkey names are offered from what the Bonk overlay sees in OBS (or
 * Streamlabs) and VTube Studio, and can always be typed (OBS may be closed
 * while she edits).
 * A native <dialog>, so focus stays inside and Escape cancels.
 */

const MODE_LABELS: Record<string, string> = {
  toggle: 'Toggle',
  mute: 'Always mute',
  unmute: 'Always unmute',
  show: 'Always show',
  hide: 'Always hide',
  play: 'Play',
  pause: 'Pause',
  restart: 'Play from the start',
  stop: 'Stop',
  on: 'Switch on',
  off: 'Switch off',
  timed: 'Switch on for a while',
};

function Datalist({ id, options }: { id: string; options: readonly string[] }) {
  return (
    <datalist id={id}>
      {options.map((option) => (
        <option key={option} value={option} />
      ))}
    </datalist>
  );
}

function Select<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: readonly T[];
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <Field label={label}>
      <select
        className={inputClass}
        value={value}
        onChange={(event) => onChange(event.target.value as T)}
      >
        {options.map((option) => (
          <option key={option} value={option}>
            {MODE_LABELS[option] ?? option}
          </option>
        ))}
      </select>
    </Field>
  );
}

export function DeckButtonDialog({
  initial,
  isNew,
  status,
  modelActions,
  modsEnabled,
  onDone,
  onCancel,
  onDelete,
  onTest,
}: {
  initial: TwitchDeckButton;
  isNew: boolean;
  status: TwitchBonkOverlayStatus | null;
  modelActions: TwitchModelActionsConfig;
  modsEnabled: boolean;
  onDone: (button: TwitchDeckButton) => void;
  onCancel: () => void;
  onDelete: () => void;
  onTest?: (action: TwitchDeckAction, confirm: boolean) => Promise<DeckPressResult>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [button, setButton] = useState<TwitchDeckButton>(initial);
  const [problem, setProblem] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [testNote, setTestNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirmTest, setConfirmTest] = useState(false);
  const [emoji, setEmoji] = useState(isDeckIcon(initial.icon) ? '' : initial.icon);
  const ids = useId();

  useEffect(() => {
    const el = dialog.current;
    if (el && !el.open) el.showModal();
    return () => el?.close();
  }, []);

  const obs = status?.obs?.state === 'connected' ? status.obs : null;
  // The app the overlay is set up for, if any: the copy names it, or both when it's not known.
  const app = deckStatusApp(status);
  const appName = app ? deckAppName(app) : 'OBS or Streamlabs';
  const scenes = obs?.scenes ?? [];
  const inputs = (obs?.inputs ?? []).map((input) => input.name);
  const media = (obs?.media ?? []).map((entry) => entry.name);
  const hotkeys = status?.hotkeys ?? [];
  const action = button.action;
  const sources = useMemo(() => {
    if (action.type !== 'source' || !obs) return [];
    return obs.items.filter((item) => item.scene === action.scene).map((item) => item.source);
  }, [action, obs]);

  const set = (patch: Partial<TwitchDeckButton>) => {
    setButton((current) => ({ ...current, ...patch }));
    setProblem(null);
    setTestNote(null);
  };
  const setAction = (next: TwitchDeckAction) => set({ action: next });

  const choose = (choice: DeckChoice) => {
    if (choice === deckChoiceOf(action)) return;
    const next = blankDeckAction(choice);
    const look = deckChoiceLook(choice);
    const labelIsDefault = DECK_ACTION_CHOICES.some(
      (entry) => deckChoiceLook(entry.type).label === button.label,
    );
    set({
      action: next,
      // Whether mods may press it follows the kind (Go Live: streamer only) until she picks.
      mods: deckModsDefault(next),
      ...(labelIsDefault || !button.label.trim() ? { label: look.label, icon: look.icon } : {}),
    });
    setConfirmTest(false);
  };

  const done = () => {
    const ready = { ...button, label: button.label.trim() };
    const found = deckButtonProblem(ready);
    if (found) {
      setProblem(found);
      return;
    }
    onDone(ready);
  };

  const test = async () => {
    if (!onTest) return;
    const needsConfirm = action.type === 'stream';
    if (needsConfirm && !confirmTest) {
      setConfirmTest(true);
      setTestNote({
        ok: false,
        text:
          action.mode === 'start'
            ? 'This really goes live. Press Test again to do it.'
            : 'This really ends your stream. Press Test again to do it.',
      });
      return;
    }
    setConfirmTest(false);
    setTesting(true);
    try {
      const result = await onTest(action, needsConfirm);
      setTestNote({ ok: result.ok, text: result.message });
    } catch {
      setTestNote({ ok: false, text: 'Couldn’t reach the dashboard.' });
    } finally {
      setTesting(false);
    }
  };

  const pickHotkey = (name: string) => {
    if (action.type !== 'hotkey') return;
    const match = hotkeys.find((hotkey) => hotkey.name === name);
    if (!match) {
      setAction({ ...action, hotkey: { id: '', name } });
      return;
    }
    const defaults = modelActionDefaultsForHotkey(match);
    setAction({
      ...action,
      hotkey: { id: /^[0-9a-fA-F]{32}$/.test(match.id) ? match.id : '', name: match.name },
      kind: defaults.kind,
      length: defaults.length,
      expression: action.kind === defaults.kind ? action.expression : defaults.expression,
    });
  };

  const colors = deckButtonColors(button.color);
  const custom = !(TWITCH_DECK_COLORS as readonly string[]).includes(button.color);
  const offline = !obs;

  let fields: ReactNode = null;
  switch (action.type) {
    case 'scene':
      fields = (
        <Field
          label="Scene"
          hint={offline ? `Type the scene’s name exactly as in ${appName}.` : undefined}
        >
          <input
            className={inputClass}
            list={`${ids}-scenes`}
            value={action.scene}
            maxLength={100}
            placeholder="Live"
            onChange={(event) => setAction({ ...action, scene: event.target.value })}
          />
          <Datalist id={`${ids}-scenes`} options={scenes} />
        </Field>
      );
      break;
    case 'mute':
      fields = (
        <>
          <Field
            label="Audio source"
            hint={
              offline ? `Type its name exactly as in the audio mixer in ${appName}.` : undefined
            }
          >
            <input
              className={inputClass}
              list={`${ids}-inputs`}
              value={action.input}
              maxLength={100}
              placeholder="Mic/Aux"
              onChange={(event) => setAction({ ...action, input: event.target.value })}
            />
            <Datalist id={`${ids}-inputs`} options={inputs} />
          </Field>
          <Select
            label="What a tap does"
            value={action.mode}
            options={DECK_MUTE_MODES}
            onChange={(mode) => setAction({ ...action, mode })}
          />
        </>
      );
      break;
    case 'stream':
      fields = (
        <p className="text-xs text-[var(--color-fg-muted)]">
          {action.mode === 'start'
            ? `Starts streaming in ${appName} with your stream settings. It needs a second tap within three seconds, so it can’t go off by accident.`
            : `Stops streaming in ${appName}. It needs a second tap within three seconds, so it can’t go off by accident.`}
        </p>
      );
      break;
    case 'source':
      fields = (
        <>
          <Field label="Scene">
            <input
              className={inputClass}
              list={`${ids}-scenes`}
              value={action.scene}
              maxLength={100}
              onChange={(event) => setAction({ ...action, scene: event.target.value })}
            />
            <Datalist id={`${ids}-scenes`} options={scenes} />
          </Field>
          <Field
            label="Source in that scene"
            hint={offline ? `Type the names exactly as in ${appName}.` : undefined}
          >
            <input
              className={inputClass}
              list={`${ids}-sources`}
              value={action.source}
              maxLength={100}
              onChange={(event) => setAction({ ...action, source: event.target.value })}
            />
            <Datalist id={`${ids}-sources`} options={sources} />
          </Field>
          <Select
            label="What a tap does"
            value={action.mode}
            options={DECK_SOURCE_MODES}
            onChange={(mode) => setAction({ ...action, mode })}
          />
        </>
      );
      break;
    case 'media':
      fields = (
        <>
          <Field
            label="Media source"
            hint="A Media Source (or VLC Video Source) in OBS, like your BGM."
          >
            <input
              className={inputClass}
              list={`${ids}-media`}
              value={action.input}
              maxLength={100}
              placeholder="BGM"
              onChange={(event) => setAction({ ...action, input: event.target.value })}
            />
            <Datalist id={`${ids}-media`} options={media} />
          </Field>
          <Select
            label="What a tap does"
            value={action.mode}
            options={DECK_MEDIA_MODES}
            onChange={(mode) => setAction({ ...action, mode })}
          />
          {app === 'streamlabs' && (
            <p className="text-xs text-[var(--color-warning)]">
              Streamlabs Desktop can’t control media from outside, so this button won’t do anything
              while the deck is connected to Streamlabs. It works with OBS.
            </p>
          )}
        </>
      );
      break;
    case 'hotkey':
      fields = (
        <>
          <Field
            label="VTube Studio hotkey"
            hint={
              hotkeys.length === 0
                ? 'Type the hotkey’s name as it is in VTube Studio (the overlay lists them once it’s connected).'
                : undefined
            }
          >
            <input
              className={inputClass}
              list={`${ids}-hotkeys`}
              value={action.hotkey.name}
              maxLength={64}
              placeholder="Cry"
              onChange={(event) => pickHotkey(event.target.value)}
            />
            <Datalist id={`${ids}-hotkeys`} options={hotkeys.map((hotkey) => hotkey.name)} />
          </Field>
          <Select
            label="Kind"
            value={action.kind}
            options={['expression', 'animation', 'other'] as const}
            onChange={(kind) => setAction({ ...action, kind })}
          />
          {action.kind === 'expression' ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <Select
                label="Expression"
                value={action.expression.mode}
                options={TWITCH_MODEL_EXPRESSION_MODES}
                onChange={(mode) =>
                  setAction({ ...action, expression: { ...action.expression, mode } })
                }
              />
              {action.expression.mode === 'timed' && (
                <Field label="Seconds">
                  <input
                    type="number"
                    className={inputClass}
                    min={1}
                    max={600}
                    value={action.expression.seconds}
                    onChange={(event) =>
                      setAction({
                        ...action,
                        expression: {
                          ...action.expression,
                          seconds: Math.round(Number(event.target.value) || 1),
                        },
                      })
                    }
                  />
                </Field>
              )}
            </div>
          ) : (
            <Field label="Seconds it takes" hint="The next model action waits this long.">
              <input
                type="number"
                className={inputClass}
                min={0.5}
                max={60}
                step={0.5}
                value={action.length}
                onChange={(event) =>
                  setAction({ ...action, length: Number(event.target.value) || 5 })
                }
              />
            </Field>
          )}
        </>
      );
      break;
    case 'model-action':
      fields =
        modelActions.actions.length === 0 ? (
          <p className="text-xs text-[var(--color-fg-muted)]">
            You have no saved model actions yet. Add some on the Model page, or pick “Expression or
            hotkey” instead.
          </p>
        ) : (
          <Field label="Model action">
            <select
              className={inputClass}
              value={action.actionId}
              onChange={(event) => setAction({ ...action, actionId: event.target.value })}
            >
              <option value="">Pick one…</option>
              {modelActions.actions.map((saved) => (
                <option key={saved.id} value={saved.id}>
                  {saved.label}
                </option>
              ))}
            </select>
          </Field>
        );
      break;
    case 'model-reset':
      fields = (
        <p className="text-xs text-[var(--color-fg-muted)]">
          Switches every expression off on your model and clears model actions waiting their turn.
          For when something’s stuck.
        </p>
      );
      break;
    case 'say':
      fields = (
        <Field
          label="Message"
          hint={`The bot says this in your chat (up to ${TWITCH_DECK_SAY_MAX} characters). Messages with a blocked term aren’t sent.`}
        >
          <textarea
            className={`${inputClass} min-h-20`}
            maxLength={TWITCH_DECK_SAY_MAX}
            value={action.message}
            placeholder="Be right back! Grab a snack 🐸"
            onChange={(event) => setAction({ ...action, message: event.target.value })}
          />
        </Field>
      );
      break;
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby={`${ids}-title`}
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
      className="m-auto w-[min(640px,calc(100vw-24px))] max-h-[calc(100dvh-24px)] overflow-y-auto rounded-2xl border border-[var(--color-line-strong)] bg-[var(--color-base-elevated)] p-0 text-[var(--color-fg)] backdrop:bg-black/60"
    >
      <div className="flex flex-col gap-4 p-5">
        <div className="flex items-center gap-3">
          <span
            className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border-2 border-[#4a2c24]"
            style={{
              background: colors.face,
              color: colors.ink,
              boxShadow: `inset 0 -4px 0 ${colors.edge}`,
            }}
          >
            <DeckIcon icon={button.icon} className="h-6 w-6" />
          </span>
          <h2 id={`${ids}-title`} className="text-base font-semibold">
            {isNew ? 'New button' : `Edit “${initial.label}”`}
          </h2>
        </div>

        <Field label="What it does">
          <select
            className={inputClass}
            value={deckChoiceOf(action)}
            onChange={(event) => choose(event.target.value as DeckChoice)}
          >
            {(['OBS', 'VTube Studio', 'Chat'] as const).map((group) => (
              <optgroup key={group} label={group === 'OBS' ? 'OBS or Streamlabs' : group}>
                {DECK_ACTION_CHOICES.filter((choice) => choice.group === group).map((choice) => (
                  <option key={choice.type} value={choice.type}>
                    {choice.label}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </Field>

        {fields}

        <Field label="Label">
          <input
            className={inputClass}
            value={button.label}
            maxLength={TWITCH_DECK_LABEL_MAX}
            onChange={(event) => set({ label: event.target.value })}
          />
        </Field>

        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">Icon</span>
          <div
            className="grid grid-cols-8 gap-1.5 sm:grid-cols-10"
            role="radiogroup"
            aria-label="Icon"
          >
            {TWITCH_DECK_ICONS.map((icon) => (
              <button
                key={icon}
                type="button"
                role="radio"
                aria-checked={button.icon === icon}
                aria-label={icon.replace('-', ' ')}
                title={icon.replace('-', ' ')}
                onClick={() => {
                  setEmoji('');
                  set({ icon });
                }}
                className={`flex aspect-square items-center justify-center rounded-lg border ${button.icon === icon ? 'border-[var(--color-accent)] bg-[var(--color-accent-soft)] text-[var(--color-accent)]' : 'border-[var(--color-line)] text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]'}`}
              >
                <DeckIcon icon={icon} className="h-4 w-4" />
              </button>
            ))}
          </div>
          <label className="mt-1 flex items-center gap-2 text-xs text-[var(--color-fg-muted)]">
            <span className="shrink-0">Or an emoji</span>
            <input
              className={`${inputClass} w-24`}
              value={emoji}
              maxLength={16}
              placeholder="🐸"
              onChange={(event) => {
                const value = event.target.value.trim();
                setEmoji(value);
                if (isDeckEmoji(value)) set({ icon: value });
              }}
            />
          </label>
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">Colour</span>
          <div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label="Colour">
            {TWITCH_DECK_COLORS.map((color) => (
              <button
                key={color}
                type="button"
                role="radio"
                aria-checked={button.color === color}
                onClick={() => set({ color })}
                className={`h-9 rounded-full border-2 px-3 text-xs font-semibold capitalize ${button.color === color ? 'ring-2 ring-[var(--color-accent)] ring-offset-2 ring-offset-[var(--color-base-elevated)]' : ''}`}
                style={{
                  background: DECK_SWATCHES[color].face,
                  color: DECK_SWATCHES[color].ink,
                  borderColor: '#4a2c24',
                }}
              >
                {color}
              </button>
            ))}
            <label
              className={`flex h-9 items-center gap-2 rounded-full border px-3 text-xs ${custom ? 'border-[var(--color-accent)]' : 'border-[var(--color-line)]'}`}
            >
              Custom
              <input
                type="color"
                aria-label="Custom colour"
                value={custom ? button.color : '#b9a3e3'}
                onChange={(event) => set({ color: event.target.value.toLowerCase() })}
                className="h-6 w-8 cursor-pointer border-0 bg-transparent p-0"
              />
            </label>
          </div>
        </div>

        <label className="flex items-start gap-2.5 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface-sunken)] px-3 py-2.5">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 accent-[var(--color-accent-strong)]"
            checked={button.mods}
            onChange={(event) => set({ mods: event.target.checked })}
          />
          <span>
            <span className="block text-sm">Mods can press it</span>
            <span className="block text-xs text-[var(--color-fg-muted)]">
              {modsEnabled
                ? 'Shows on your mods’ deck. Go Live and End Stream still need the second tap there.'
                : 'Only counts once “Let mods use the deck” is on.'}
            </span>
          </span>
        </label>

        {problem && <p className="text-sm text-[var(--color-danger)]">{problem}</p>}
        {testNote && (
          <p
            className={`text-sm ${testNote.ok ? 'text-[var(--color-success)]' : 'text-[var(--color-warning)]'}`}
            role="status"
          >
            {testNote.text}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2 border-t border-[var(--color-line)] pt-4">
          <button type="button" className={buttonClass('primary')} onClick={done}>
            {isNew ? 'Add to deck' : 'Done'}
          </button>
          <button type="button" className={buttonClass('secondary')} onClick={onCancel}>
            Cancel
          </button>
          {onTest && (
            <button
              type="button"
              className={buttonClass('secondary')}
              disabled={testing}
              onClick={() => void test()}
            >
              {testing && <Loader2 aria-hidden className="h-4 w-4 animate-spin" />}
              {confirmTest ? 'Test (for real)' : 'Test'}
            </button>
          )}
          {!isNew && (
            <button
              type="button"
              className={buttonClass('danger', 'md', 'ml-auto')}
              onClick={onDelete}
            >
              <Trash2 aria-hidden className="h-4 w-4" />
              Delete
            </button>
          )}
        </div>
        <p className="text-xs text-[var(--color-fg-subtle)]">
          Changes go live when you save the deck.
        </p>
      </div>
    </dialog>
  );
}
