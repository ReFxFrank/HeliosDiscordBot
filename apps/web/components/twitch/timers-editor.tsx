'use client';

import { useState } from 'react';
import { Plus, X } from 'lucide-react';
import {
  TWITCH_TIMER_GAP_MAX_MINUTES,
  TWITCH_TIMER_GAP_MIN_MINUTES,
  TWITCH_TIMERS_MAX,
  TWITCH_TIMER_MESSAGES_MAX,
  twitchChatConfigProblems,
  type TwitchChatConfig,
  type TwitchTimer,
} from '@refx/shared';
import { Field, inputClass } from '../ui/form';
import { NumberInput, TemplateInput, newId, useSection } from './ui';
import { Shelf } from './shelf';
import { EmptyState } from '../ui/empty-state';
import { buttonClass } from '../ui/button';

/** Channel-wide: how far timers keep from the bot's other timers and alerts. */
function TimerSpacing({ guildId, config }: { guildId: string; config: TwitchChatConfig }) {
  const { value, update, bar } = useSection(guildId, 'timerOptions', config.timerOptions);
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface-sunken)] p-4">
      <div className="sm:max-w-xs">
        <Field
          label="Space out bot messages (minutes)"
          hint={`Between ${TWITCH_TIMER_GAP_MIN_MINUTES} and ${TWITCH_TIMER_GAP_MAX_MINUTES}.`}
        >
          <NumberInput
            value={value.gapMinutes}
            min={TWITCH_TIMER_GAP_MIN_MINUTES}
            max={TWITCH_TIMER_GAP_MAX_MINUTES}
            onChange={(gapMinutes) => update((o) => ({ ...o, gapMinutes }))}
          />
        </Field>
      </div>
      <p className="text-xs text-[var(--color-fg-muted)]">
        A timer waits until at least this long after the bot’s last timer or chat alert (follows,
        subs, raids…), so its messages don’t pile up. Timers that come due meanwhile go out one by
        one, most overdue first. Alerts can delay a timer by this long at most, so a busy chat still
        gets its timers. Replies to commands don’t count.
      </p>
      {bar}
    </div>
  );
}

export function TimersEditor({ guildId, config }: { guildId: string; config: TwitchChatConfig }) {
  const {
    value: timers,
    update,
    bar,
  } = useSection(
    guildId,
    'timers',
    config.timers,
    (next) => twitchChatConfigProblems({ ...config, timers: next })[0] ?? null,
  );
  const [open, setOpen] = useState<string | null>(null);
  const patch = (id: string, change: Partial<TwitchTimer>) =>
    update((list) => list.map((t) => (t.id === id ? { ...t, ...change } : t)));

  const timer = timers.find((t) => t.id === open) ?? timers[0];
  const row = (t: TwitchTimer) => ({
    id: t.id,
    title: t.name || 'Timer',
    subtitle: [
      t.liveInterval ? `live every ${t.liveInterval}m` : '',
      t.offlineInterval ? `offline every ${t.offlineInterval}m` : '',
    ]
      .filter(Boolean)
      .join(' · '),
    enabled: t.enabled,
  });

  return (
    <div className="flex flex-col gap-4">
      <Shelf
        items={timers.map(row)}
        selected={timer && row(timer)}
        onSelect={setOpen}
        onEnabled={(id, enabled) => patch(id, { enabled })}
        onRemove={(id) => update((list) => list.filter((t) => t.id !== id))}
        top={
          <>
            {timers.length < TWITCH_TIMERS_MAX && (
              <button
                type="button"
                onClick={() => {
                  const next: TwitchTimer = {
                    id: newId('timer'),
                    name: `Timer ${timers.length + 1}`,
                    messages: [''],
                    liveInterval: 15,
                    offlineInterval: 0,
                    minLines: 5,
                    enabled: true,
                  };
                  update((list) => [...list, next]);
                  setOpen(next.id);
                }}
                className={buttonClass('primary', 'md')}
              >
                <Plus className="h-4 w-4" aria-hidden /> Add timer
              </button>
            )}
            <span className="n-hint">
              {timers.length} of {TWITCH_TIMERS_MAX}
            </span>
          </>
        }
        empty={
          <EmptyState
            title="No timers yet"
            description="Add one and the bot posts your message on a schedule."
          />
        }
      >
        {timer && (
          <>
            <Field label="Name" hint="Only shown here.">
              <input
                className={inputClass}
                value={timer.name}
                maxLength={40}
                onChange={(e) => patch(timer.id, { name: e.target.value })}
              />
            </Field>
            <div className="flex flex-col gap-2">
              <p className="text-sm font-medium text-[var(--color-fg-secondary)]">Messages</p>
              <p className="text-xs text-[var(--color-fg-muted)]">
                With more than one, each run posts the next in turn.
              </p>
              {timer.messages.map((message, mi) => (
                <div key={mi} className="flex items-start gap-2">
                  <div className="flex-1">
                    <TemplateInput
                      rows={2}
                      value={message}
                      onChange={(next) =>
                        patch(timer.id, {
                          messages: timer.messages.map((m, i) => (i === mi ? next : m)),
                        })
                      }
                    />
                  </div>
                  {timer.messages.length > 1 && (
                    <button
                      type="button"
                      aria-label="Remove message"
                      onClick={() =>
                        patch(timer.id, { messages: timer.messages.filter((_, i) => i !== mi) })
                      }
                      className="n-btn n-btn-ghost n-btn-icon shrink-0"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>
              ))}
              {timer.messages.length < TWITCH_TIMER_MESSAGES_MAX && (
                <button
                  type="button"
                  onClick={() => patch(timer.id, { messages: [...timer.messages, ''] })}
                  className={buttonClass('secondary', 'sm', 'w-fit')}
                >
                  <Plus className="h-3.5 w-3.5" /> Add message
                </button>
              )}
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="While live, every (min)" hint="0 = not while live.">
                <NumberInput
                  value={timer.liveInterval}
                  min={0}
                  max={1440}
                  onChange={(liveInterval) => patch(timer.id, { liveInterval })}
                />
              </Field>
              <Field label="While offline, every (min)" hint="0 = not while offline.">
                <NumberInput
                  value={timer.offlineInterval}
                  min={0}
                  max={1440}
                  onChange={(offlineInterval) => patch(timer.id, { offlineInterval })}
                />
              </Field>
              <Field label="Chat lines needed" hint="Skips the turn if chat is quieter.">
                <NumberInput
                  value={timer.minLines}
                  min={0}
                  max={500}
                  onChange={(minLines) => patch(timer.id, { minLines })}
                />
              </Field>
            </div>
          </>
        )}
      </Shelf>
      {bar}
      <TimerSpacing guildId={guildId} config={config} />
    </div>
  );
}
