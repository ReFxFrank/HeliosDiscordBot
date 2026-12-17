'use client';

import { useState, useTransition, type Dispatch, type ReactNode, type SetStateAction } from 'react';
import { PartyPopper, RotateCcw, Send, SkipForward, Square, Trash2 } from 'lucide-react';
import type { RaidPartyConfig, StreamAlert, StreamAlertVars } from '@refx/shared';
import { Field, inputClass } from '../../ui/form';
import { buttonClass, type ButtonVariant } from '../../ui/button';
import {
  raidPartyStart,
  raidPartyStop,
  raidPartyTest,
  resetGoalProgress,
  streamAlertTest,
  streamAlertsControl,
  type StreamAlertActionResult,
} from '../../../lib/stream-alert-actions';
import { unlockStreamAlertAudio } from '../../../lib/stream-alert-audio';
import { NumberBox } from './design-fields';
import {
  SAMPLE_VIEWERS,
  alertDesignProblem,
  manualPartyInput,
  raidPartyProblem,
  sampleVars,
} from './stream-alerts-form';

/**
 * The Stream Alerts page's action buttons: tests, Start and Stop party, Skip
 * and Clear, and resetting a goal. Each shows the action's answer beside it.
 */

type Message = { ok: boolean; text: string } | null;
type MessageSlot = [Message, Dispatch<SetStateAction<Message>>];

/**
 * Runs an action and keeps its answer as a short message. Buttons that show
 * one message between them pass the same slot, so the latest answer always
 * wins (Stop after Start shows Stop's answer, not Start's old one).
 */
function useAction(success: string, shared?: MessageSlot) {
  const [pending, startTransition] = useTransition();
  const own = useState<Message>(null);
  const [message, setMessage] = shared ?? own;
  const run = (action: () => Promise<StreamAlertActionResult>, after?: () => void) => {
    unlockStreamAlertAudio();
    setMessage(null);
    startTransition(async () => {
      try {
        const result = await action();
        setMessage(
          result.ok
            ? { ok: !result.note, text: result.note ?? success }
            : { ok: false, text: result.error ?? 'That didn’t work. Try again.' },
        );
        if (result.ok) after?.();
      } catch {
        setMessage({ ok: false, text: 'That didn’t work. Try again.' });
      }
    });
  };
  return { pending, message, setMessage, run };
}

function MessageText({ message }: { message: Message }) {
  if (!message) return null;
  return (
    <span
      role="status"
      className={`text-xs ${message.ok ? 'text-[var(--color-success)]' : 'text-[var(--color-warning)]'}`}
    >
      {message.text}
    </span>
  );
}

function ActionButton({
  label,
  pendingLabel,
  icon,
  variant = 'secondary',
  disabled,
  pending,
  onClick,
}: {
  label: string;
  pendingLabel: string;
  icon: ReactNode;
  variant?: ButtonVariant;
  disabled?: boolean;
  pending: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={pending || disabled}
      className={buttonClass(variant, 'sm')}
    >
      {icon}
      {pending ? pendingLabel : label}
    </button>
  );
}

/** "Send test to OBS": the alert as edited (saved or not), with sample values. */
export function AlertTestButton({
  guildId,
  alert,
  label = 'Send test to OBS',
  compact = false,
  vars,
}: {
  guildId: string;
  alert: StreamAlert;
  /** The sample values to send; the built-in ones when not given. */
  vars?: StreamAlertVars;
  label?: string;
  /** In a list row: a smaller button whose message wraps under it. */
  compact?: boolean;
}) {
  const { pending, message, setMessage, run } = useAction('Sent. It should play in OBS now.');
  const trigger = alert.trigger;
  return (
    <div className={`flex flex-wrap items-center gap-2 ${compact ? '' : 'gap-3'}`}>
      <ActionButton
        label={label}
        pendingLabel="Sending…"
        icon={<Send className="h-3.5 w-3.5" aria-hidden />}
        pending={pending}
        onClick={() => {
          // The same checks as saving, so an emptied box gets a plain sentence.
          const problem = alertDesignProblem(alert);
          if (problem) {
            setMessage({ ok: false, text: problem });
            return;
          }
          run(() =>
            streamAlertTest(
              guildId,
              alert.design,
              { type: trigger.type, ...(trigger.type === 'event' ? { event: trigger.event } : {}) },
              { alertId: alert.id, vars: vars ?? sampleVars(trigger, alert.name) },
            ),
          );
        }}
      />
      <MessageText message={message} />
    </div>
  );
}

/** Skip the alert on screen, or clear the ones waiting. */
export function QueueButtons({ guildId }: { guildId: string }) {
  const slot = useState<Message>(null);
  const skip = useAction('Skipped.', slot);
  const clear = useAction('Queue cleared.', slot);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <ActionButton
        label="Skip alert"
        pendingLabel="Skipping…"
        icon={<SkipForward className="h-3.5 w-3.5" aria-hidden />}
        pending={skip.pending}
        onClick={() => skip.run(() => streamAlertsControl(guildId, 'skip'))}
      />
      <ActionButton
        label="Clear queue"
        pendingLabel="Clearing…"
        icon={<Trash2 className="h-3.5 w-3.5" aria-hidden />}
        pending={clear.pending}
        onClick={() => clear.run(() => streamAlertsControl(guildId, 'clear'))}
      />
      <MessageText message={slot[0]} />
    </div>
  );
}

/** Start a "Since" goal again: its count goes back to 0 and its milestones can play again. */
export function ResetGoalButton({
  guildId,
  alert,
  onDone,
}: {
  guildId: string;
  alert: StreamAlert;
  onDone?: () => void;
}) {
  const { pending, message, run } = useAction('Progress reset.');
  return (
    <div className="flex flex-wrap items-center gap-2">
      <ActionButton
        label="Reset progress"
        pendingLabel="Resetting…"
        icon={<RotateCcw className="h-3.5 w-3.5" aria-hidden />}
        variant="ghost"
        pending={pending}
        onClick={() => {
          if (
            !window.confirm(
              `Reset “${alert.name}”? It starts counting from 0 again, and milestones it already played can play again.`,
            )
          ) {
            return;
          }
          run(() => resetGoalProgress(guildId, alert.id), onDone);
        }}
      />
      <MessageText message={message} />
    </div>
  );
}

/**
 * The Raid Party's buttons: Test party on stream (the party as edited),
 * Start raid party now (the saved party, with an optional raider and viewer
 * count) and Stop party (always on: a real raid can start one between status
 * checks, and stopping when nothing plays does no harm).
 */
export function PartyButtons({
  guildId,
  party,
  partyRunning,
  onChanged,
}: {
  guildId: string;
  party: RaidPartyConfig;
  partyRunning: boolean;
  /** Ask for the status again (after Start or Stop). */
  onChanged: () => void;
}) {
  const test = useAction('Sent. The party should start in OBS now.');
  const slot = useState<Message>(null);
  const start = useAction('The party is on.', slot);
  const stop = useAction('Stopping the party.', slot);
  const [raider, setRaider] = useState('');
  const [viewers, setViewers] = useState<number>(SAMPLE_VIEWERS);
  const [startError, setStartError] = useState<string | null>(null);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <ActionButton
          label="Test party on stream"
          pendingLabel="Sending…"
          icon={<Send className="h-3.5 w-3.5" aria-hidden />}
          pending={test.pending}
          onClick={() => {
            const problem = raidPartyProblem(party);
            if (problem) {
              test.setMessage({ ok: false, text: problem });
              return;
            }
            test.run(() => raidPartyTest(guildId, party), onChanged);
          }}
        />
        <MessageText message={test.message} />
      </div>
      <p className="-mt-2 text-xs text-[var(--color-fg-muted)]">
        Plays the party as it’s set up here, saved or not, with FroggoFan raiding with{' '}
        {SAMPLE_VIEWERS} viewers.
      </p>

      <div className="flex flex-col gap-3 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface-sunken)] p-3">
        <div>
          <p className="text-sm font-medium text-[var(--color-fg)]">Start raid party now</p>
          <p className="text-xs text-[var(--color-fg-muted)]">
            For a raid the bot missed, or just because. Plays the saved party and skips the cooldown
            and smallest raid, so save your changes first.
          </p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Raider" hint="Optional. Their Twitch name, for the picture.">
            <input
              className={inputClass}
              value={raider}
              maxLength={26}
              placeholder="Their Twitch name"
              onChange={(e) => {
                setRaider(e.target.value);
                setStartError(null);
              }}
            />
          </Field>
          <Field label="Viewers">
            <NumberBox
              value={viewers}
              min={0}
              max={10_000_000}
              onChange={(next) => {
                setViewers(next);
                setStartError(null);
              }}
            />
          </Field>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <ActionButton
            label="Start raid party now"
            pendingLabel="Starting…"
            icon={<PartyPopper className="h-3.5 w-3.5" aria-hidden />}
            variant="primary"
            pending={start.pending}
            onClick={() => {
              const input = manualPartyInput(raider, viewers);
              if (!input.ok) {
                setStartError(input.error);
                return;
              }
              if (
                !window.confirm(
                  `Start the raid party on stream now, for ${input.raider || 'a raider'} with ${input.viewers} viewers?`,
                )
              ) {
                return;
              }
              start.run(
                () => raidPartyStart(guildId, { raider: input.raider, viewers: input.viewers }),
                onChanged,
              );
            }}
          />
          <ActionButton
            label="Stop party"
            pendingLabel="Stopping…"
            icon={<Square className="h-3.5 w-3.5" aria-hidden />}
            variant="danger"
            pending={stop.pending}
            onClick={() => stop.run(() => raidPartyStop(guildId), onChanged)}
          />
          {startError ? (
            <span className="text-xs text-[var(--color-danger)]">{startError}</span>
          ) : (
            <MessageText message={slot[0]} />
          )}
        </div>
        {partyRunning && (
          <p className="text-xs text-[var(--color-success)]">A party is running on stream now.</p>
        )}
      </div>
    </div>
  );
}
