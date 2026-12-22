'use client';

import { useRef, useState, useTransition } from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import {
  SOCIAL_MAX_PER_GUILD,
  SOCIAL_MESSAGE_MAX,
  SOCIAL_MESSAGE_PLACEHOLDERS,
  SOCIAL_PLATFORMS,
  SOCIAL_PLATFORM_LABELS,
  SOCIAL_TARGET_HINTS,
  socialSubscriptionInputSchema,
  type SocialPlatform,
} from '@refx/shared';
import {
  createSocialSubscription,
  deleteSocialSubscription,
  updateSocialSubscription,
} from '../lib/social-actions';
import type { ChannelOption, RoleOption } from '../lib/discord-guild';
import { ChannelSelect, RoleSelect } from './ui/entity-select';
import { GlassCard } from './ui/glass-card';
import { Badge } from './ui/badge';
import { EmptyState } from './ui/empty-state';
import { Field, SaveBar, inputClass, type SaveStatus } from './ui/form';
import { useUnsaved } from './ui/unsaved';

export interface SocialAlertSummary {
  id: string;
  platform: SocialPlatform;
  target: string;
  channelId: string;
  mentionRoleId: string | null;
  message: string | null;
  liveRoleId: string | null;
  liveUserId: string | null;
  /** Twitch: an alert for a stream in progress is being kept up to date. */
  live: boolean;
}

const emptyForm = {
  platform: 'twitch' as SocialPlatform,
  target: '',
  channelId: '',
  mentionRoleId: '',
  message: '',
  liveRoleId: '',
  liveUserId: '',
};

export function SocialAlerts({
  guildId,
  alerts,
  roles,
  channels,
  twitchReady,
  moduleEnabled,
}: {
  guildId: string;
  alerts: SocialAlertSummary[];
  roles: RoleOption[];
  channels: ChannelOption[];
  twitchReady: boolean;
  moduleEnabled: boolean;
}) {
  const [form, setForm] = useState(emptyForm);
  const [unsaved, markSaved] = useUnsaved(form);
  const [status, setStatus] = useState<SaveStatus>('idle');
  const [error, setError] = useState<string | null>(null);
  const [savedMessage, setSavedMessage] = useState('');
  const [pending, startTransition] = useTransition();
  /** The alert being edited in the form, or null when adding a new one. */
  const [editingId, setEditingId] = useState<string | null>(null);
  const formRef = useRef<HTMLDivElement>(null);

  const channelName = (id: string) => channels.find((c) => c.id === id)?.name ?? id;
  const roleName = (id: string) => roles.find((r) => r.id === id)?.name ?? id;
  const full = alerts.length >= SOCIAL_MAX_PER_GUILD;
  const isTwitch = form.platform === 'twitch';
  const editing = alerts.find((a) => a.id === editingId) ?? null;

  function startEdit(alert: SocialAlertSummary): void {
    setEditingId(alert.id);
    const opened = {
      platform: alert.platform,
      target: alert.target,
      channelId: alert.channelId,
      mentionRoleId: alert.mentionRoleId ?? '',
      message: alert.message ?? '',
      liveRoleId: alert.liveRoleId ?? '',
      liveUserId: alert.liveUserId ?? '',
    };
    setForm(opened);
    markSaved(opened);
    setError(null);
    setStatus('idle');
    formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function cancelEdit(): void {
    setEditingId(null);
    setForm(emptyForm);
    markSaved(emptyForm);
    setError(null);
    setStatus('idle');
  }

  function save(): void {
    const candidate = {
      platform: form.platform,
      target: form.target,
      channelId: form.channelId,
      mentionRoleId: form.mentionRoleId || null,
      message: form.message.trim() || null,
      liveRoleId: (isTwitch && form.liveRoleId) || null,
      liveUserId: (isTwitch && form.liveUserId.trim()) || null,
    };
    const parsed = socialSubscriptionInputSchema.safeParse(candidate);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Check the alert details.');
      setStatus('error');
      return;
    }
    const id = editingId;
    startTransition(async () => {
      const result = id
        ? await updateSocialSubscription(guildId, id, candidate)
        : await createSocialSubscription(guildId, candidate);
      if (result.ok) {
        setEditingId(null);
        const next = { ...emptyForm, platform: form.platform, channelId: form.channelId };
        setForm(next);
        markSaved(next);
        setError(null);
        setSavedMessage(
          id
            ? 'Saved — the next check uses the new settings.'
            : 'Added — the bot is watching it now.',
        );
        setStatus('saved');
      } else {
        setError(result.error ?? (id ? 'Could not save the alert.' : 'Could not add the alert.'));
        setStatus('error');
      }
    });
  }

  function remove(id: string): void {
    if (id === editingId) cancelEdit();
    startTransition(async () => {
      await deleteSocialSubscription(guildId, id);
    });
  }

  return (
    <div className="flex flex-col gap-6">
      {!moduleEnabled ? (
        <GlassCard className="border-[var(--color-warning)]/30 p-4 text-sm text-[var(--color-fg-secondary)]">
          The Social Alerts module is off, so nothing posts yet. Turn it on from the Overview page.
        </GlassCard>
      ) : null}

      <div ref={formRef} className="scroll-mt-4">
        <GlassCard className="flex flex-col gap-4 p-5">
          <div className="flex items-center justify-between gap-3">
            <h3 className="min-w-0 truncate text-sm font-semibold text-[var(--color-fg)]">
              {editing
                ? `Edit alert · ${SOCIAL_PLATFORM_LABELS[editing.platform] ?? editing.platform} ${editing.target}`
                : 'New alert'}
            </h3>
            {editing ? (
              <button
                type="button"
                onClick={cancelEdit}
                disabled={pending}
                className="text-xs text-[var(--color-fg-muted)] hover:text-[var(--color-fg)] disabled:opacity-40"
              >
                Cancel
              </button>
            ) : null}
          </div>
          {editing?.live ? (
            <p className="text-xs text-[var(--color-fg-muted)]">
              This stream is live. You can change the channel, ping and message now; the source and
              live role can be changed once it ends.
            </p>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Platform">
              <select
                className={inputClass}
                value={form.platform}
                onChange={(e) =>
                  setForm((f) => ({ ...f, platform: e.target.value as SocialPlatform, target: '' }))
                }
              >
                {SOCIAL_PLATFORMS.map((platform) => (
                  <option
                    key={platform}
                    value={platform}
                    className="bg-[var(--color-base-elevated)]"
                  >
                    {SOCIAL_PLATFORM_LABELS[platform]}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Source" hint={SOCIAL_TARGET_HINTS[form.platform]}>
              <input
                className={inputClass}
                value={form.target}
                onChange={(e) => setForm((f) => ({ ...f, target: e.target.value }))}
                maxLength={500}
              />
            </Field>
            <Field label="Post in" hint="The channel the alert goes to.">
              <ChannelSelect
                channels={channels}
                only="text"
                placeholder="Select a channel…"
                selected={form.channelId ? [form.channelId] : []}
                onChange={(ids) => setForm((f) => ({ ...f, channelId: ids[0] ?? '' }))}
              />
            </Field>
            <Field label="Ping role" hint="Optional. Mentioned with every alert.">
              <RoleSelect
                roles={roles}
                placeholder="Nobody"
                selected={form.mentionRoleId ? [form.mentionRoleId] : []}
                onChange={(ids) => setForm((f) => ({ ...f, mentionRoleId: ids[0] ?? '' }))}
              />
            </Field>
          </div>
          <Field
            label="Custom message"
            hint={`Optional. Sent above the alert instead of the plain role ping. Placeholders: ${SOCIAL_MESSAGE_PLACEHOLDERS.join(' ')}`}
          >
            <textarea
              className={`${inputClass} min-h-20 resize-y`}
              value={form.message}
              onChange={(e) => setForm((f) => ({ ...f, message: e.target.value }))}
              maxLength={SOCIAL_MESSAGE_MAX}
              placeholder={
                isTwitch
                  ? '{role} {streamer} is live playing {game}! {url}'
                  : '{role} New from {streamer}: {title}'
              }
            />
          </Field>
          {isTwitch ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                label="Live role"
                hint="Optional. Given to the streamer while live and removed when the stream ends."
              >
                <RoleSelect
                  roles={roles}
                  placeholder="None"
                  selected={form.liveRoleId ? [form.liveRoleId] : []}
                  onChange={(ids) => setForm((f) => ({ ...f, liveRoleId: ids[0] ?? '' }))}
                />
              </Field>
              <Field
                label="Streamer’s Discord user ID"
                hint="Who gets the live role. Right-click their name in Discord → Copy User ID."
              >
                <input
                  className={`${inputClass} font-mono`}
                  value={form.liveUserId}
                  onChange={(e) => setForm((f) => ({ ...f, liveUserId: e.target.value }))}
                  inputMode="numeric"
                  maxLength={20}
                />
              </Field>
            </div>
          ) : null}
          {form.platform === 'twitch' && !twitchReady ? (
            <p className="text-sm text-[var(--color-warning)]">
              Twitch alerts need a Twitch developer app: set TWITCH_CLIENT_ID and
              TWITCH_CLIENT_SECRET on the bot host, then restart the bot and dashboard.
            </p>
          ) : null}
          {error && status === 'error' ? (
            <p className="text-sm text-[var(--color-danger)]">{error}</p>
          ) : null}
          {full && !editing ? (
            <p className="text-sm text-[var(--color-fg-muted)]">
              This server has the maximum of {SOCIAL_MAX_PER_GUILD} alerts. Remove one to add
              another, or edit an existing one.
            </p>
          ) : (
            <SaveBar
              pending={pending}
              status={status}
              unsaved={unsaved}
              onSave={save}
              label={editing ? 'Save changes' : 'Add alert'}
              savedMessage={savedMessage}
            />
          )}
        </GlassCard>
      </div>

      {alerts.length === 0 ? (
        <GlassCard>
          <EmptyState
            title="No alerts yet"
            description="Add one above to start posting in a channel."
          />
        </GlassCard>
      ) : (
        <GlassCard className="divide-y divide-[var(--color-line-soft)] p-0">
          {alerts.map((alert) => (
            <div
              key={alert.id}
              className={`flex items-center gap-3 px-4 py-3 text-sm ${alert.id === editingId ? 'bg-[var(--color-surface-raised)]' : ''}`}
            >
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium text-[var(--color-fg)]">
                  {SOCIAL_PLATFORM_LABELS[alert.platform] ?? alert.platform}
                  <span className="ml-2 font-mono text-[var(--color-fg-muted)]">
                    {alert.target}
                  </span>
                  {alert.live ? (
                    <Badge tone="danger" dot className="ml-2">
                      Live
                    </Badge>
                  ) : null}
                </p>
                <p className="text-xs text-[var(--color-fg-muted)]">
                  #{channelName(alert.channelId)}
                  {alert.mentionRoleId ? ` · pings @${roleName(alert.mentionRoleId)}` : ''}
                  {alert.message ? ' · custom message' : ''}
                  {alert.liveRoleId ? ` · live role @${roleName(alert.liveRoleId)}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => startEdit(alert)}
                disabled={pending}
                title="Edit"
                className="rounded-md border border-[var(--color-line)] p-1.5 text-[var(--color-fg-muted)] hover:text-[var(--color-fg)] disabled:opacity-40"
              >
                <Pencil className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => remove(alert.id)}
                disabled={pending}
                title="Remove"
                className="rounded-md border border-[var(--color-line)] p-1.5 text-[var(--color-fg-muted)] hover:text-[var(--color-danger)] disabled:opacity-40"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ))}
        </GlassCard>
      )}
    </div>
  );
}
