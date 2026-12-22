'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { ChevronDown, Pencil, Plus, Send, Trash2, X } from 'lucide-react';
import {
  BRAND,
  rolePanelProblems,
  rolePanelModes,
  rolePanelTypes,
  type RolePanelInput,
  type RolePanelMode,
  type RolePanelType,
} from '@refx/shared';
import type { ChannelOption, RoleOption } from '../lib/discord-guild';
import {
  createRolePanel,
  deleteRolePanel,
  redeployRolePanel,
  updateRolePanel,
} from '../lib/panel-actions';
import { buttonClass } from './ui/button';
import { Field, SaveBar, inputClass, type SaveStatus } from './ui/form';
import { ChannelSelect, RoleSelect } from './ui/entity-select';
import { DcChannel, DcEmbed, DcMessage } from './discord/dc';

export interface PanelSummary {
  id: string;
  title: string;
  description: string | null;
  mode: string;
  type: string;
  channelId: string | null;
  messageId: string | null;
  options: { roleId: string; label: string; emoji?: string; description?: string }[];
}

interface OptionDraft {
  roleId: string;
  label: string;
  emoji: string;
  description: string;
}

interface FormState {
  /** The existing panel being edited, or null when creating a new one. */
  editingId: string | null;
  title: string;
  description: string;
  channelId: string;
  mode: RolePanelMode;
  type: RolePanelType;
  options: OptionDraft[];
}

const emptyOption: OptionDraft = { roleId: '', label: '', emoji: '', description: '' };
const emptyForm: FormState = {
  editingId: null,
  title: '',
  description: '',
  channelId: '',
  mode: 'NORMAL',
  type: 'BUTTON',
  options: [{ ...emptyOption }],
};

const MODE_HINT: Record<RolePanelMode, string> = {
  NORMAL: 'Members can toggle any role on or off.',
  UNIQUE: 'Only one role from this panel at a time (picking a new one drops the old).',
  VERIFY: 'One way: the role can be claimed but not removed here.',
};

const MODE_NAMES: Record<RolePanelMode, string> = {
  NORMAL: 'As many as they like',
  UNIQUE: 'One at a time',
  VERIFY: 'Theirs to keep',
};

/** A short curated palette so the emoji field feels like a picker without a dependency. */
const QUICK_EMOJI = ['📣', '🔔', '🎮', '🎨', '💬', '🛠️', '⭐', '🚀', '❤️', '✅', '🎉', '📚'];

function EmojiField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  // Close on a click elsewhere or Escape, like the channel and role pickers.
  useEffect(() => {
    if (!open) return;
    function onDocClick(event: MouseEvent): void {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKey(event: KeyboardEvent): void {
      if (event.key === 'Escape') setOpen(false);
    }
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  // A custom emoji is typed as <:name:id>; show just :name: so it fits the button.
  const custom = /^<a?:(\w+):\d+>$/.exec(value.trim());
  return (
    <div className="relative" ref={rootRef}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex h-9 w-11 items-center justify-center overflow-hidden rounded-md border border-[var(--color-line)] bg-[var(--color-surface-sunken)] text-lg hover:border-[var(--color-accent-line)]"
        title={value ? `Emoji: ${value}` : 'Emoji (optional)'}
      >
        {custom ? (
          <span className="truncate px-0.5 text-2xs text-[var(--color-fg-secondary)]">
            :{custom[1]}:
          </span>
        ) : (
          value || <span className="text-xs text-[var(--color-fg-subtle)]">＋</span>
        )}
      </button>
      {open && (
        <div className="absolute z-20 mt-1 w-56 rounded-lg border border-[var(--color-line)] bg-[var(--color-base-elevated)] p-2 shadow-xl">
          <div className="grid grid-cols-6 gap-1">
            {QUICK_EMOJI.map((emoji) => (
              <button
                key={emoji}
                type="button"
                onClick={() => {
                  onChange(emoji);
                  setOpen(false);
                }}
                className="rounded p-1 text-lg hover:bg-[var(--color-surface-raised)]"
              >
                {emoji}
              </button>
            ))}
          </div>
          <input
            className={`${inputClass} mt-2 font-mono text-xs`}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                setOpen(false);
              }
            }}
            placeholder="Or paste any emoji / <:name:id>"
          />
          {value && (
            <button
              type="button"
              onClick={() => {
                onChange('');
                setOpen(false);
              }}
              className="mt-1.5 inline-flex items-center gap-1 text-xs text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]"
            >
              <X className="h-3 w-3" /> Clear
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** The message the bot posts: its embed, then the buttons or the dropdown. */
function PanelPreview({ form, channel }: { form: FormState; channel: string }) {
  const options = form.options.filter((o) => o.roleId);
  return (
    <DcChannel name={channel}>
      <DcMessage>
        <DcEmbed
          spec={{
            title: form.title || undefined,
            description: form.description || undefined,
            footer: BRAND.footer,
            timestamp: true,
          }}
        />
        {options.length === 0 ? (
          <p className="dx-empty">Add a role to preview the panel.</p>
        ) : form.type === 'BUTTON' ? (
          <div className="dc-row">
            {options.map((o, i) => (
              <span key={i} className="dc-btn">
                {o.emoji && <span>{o.emoji.replace(/^<a?(:\w+:)\d+>$/, '$1')}</span>}
                {o.label || 'Role'}
              </span>
            ))}
          </div>
        ) : (
          <div className="dc-select">
            <span>Select your roles…</span>
            <ChevronDown aria-hidden className="h-4 w-4" />
          </div>
        )}
      </DcMessage>
    </DcChannel>
  );
}

export function RolePanels({
  guildId,
  panels,
  roles,
  channels,
}: {
  guildId: string;
  panels: PanelSummary[];
  roles: RoleOption[];
  channels: ChannelOption[];
}) {
  const [form, setForm] = useState<FormState>(emptyForm);
  const [status, setStatus] = useState<SaveStatus>('idle');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [restored, setRestored] = useState(false);
  const [listMessage, setListMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const [lastSaveWasEdit, setLastSaveWasEdit] = useState(false);
  const formRef = useRef<HTMLDivElement>(null);

  // The draft lives in this browser until the panel is really created, so a
  // failed post, a reload or a dashboard update can never throw the work away.
  const draftKey = `role-panel-draft:${guildId}`;
  const draftLoaded = useRef(false);
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(draftKey);
      const saved = raw ? (JSON.parse(raw) as Partial<FormState>) : null;
      if (saved && Array.isArray(saved.options) && saved.options.length > 0) {
        setForm({ ...emptyForm, ...saved });
        setRestored(true);
      }
    } catch {
      /* unreadable draft: start blank */
    }
    draftLoaded.current = true;
  }, [draftKey]);
  useEffect(() => {
    if (!draftLoaded.current) return;
    try {
      const touched =
        form.editingId ||
        form.title ||
        form.description ||
        form.options.some((o) => o.roleId || o.label);
      if (touched) window.localStorage.setItem(draftKey, JSON.stringify(form));
      else window.localStorage.removeItem(draftKey);
    } catch {
      /* storage unavailable: the form still works */
    }
  }, [form, draftKey]);

  const roleName = (id: string): string => roles.find((r) => r.id === id)?.name ?? '';

  function patch(partial: Partial<FormState>): void {
    setForm((f) => ({ ...f, ...partial }));
    setStatus('idle');
    setError(null);
    setNotice(null);
  }
  function patchOption(index: number, partial: Partial<OptionDraft>): void {
    patch({ options: form.options.map((o, i) => (i === index ? { ...o, ...partial } : o)) });
  }
  function setRole(index: number, roleId: string): void {
    // Default the label to the role name when the label is still blank.
    const current = form.options[index];
    const label = current && current.label.trim() ? current.label : roleName(roleId);
    patchOption(index, { roleId, label });
  }
  function addOption(): void {
    if (form.options.length >= 25) return;
    patch({ options: [...form.options, { ...emptyOption }] });
  }
  function removeOption(index: number): void {
    const next = form.options.filter((_, i) => i !== index);
    patch({ options: next.length > 0 ? next : [{ ...emptyOption }] });
  }

  function buildCandidate(): RolePanelInput {
    return {
      title: form.title.trim(),
      description: form.description.trim() || null,
      channelId: form.channelId || null,
      mode: form.mode,
      type: form.type,
      options: form.options
        .filter((o) => o.roleId && o.label.trim())
        .map((o) => ({
          roleId: o.roleId,
          label: o.label.trim(),
          emoji: o.emoji.trim() || undefined,
          description:
            form.type === 'SELECT' && o.description.trim() ? o.description.trim() : undefined,
        })),
    };
  }

  function failWith(message: string): void {
    setError(message);
    setNotice(null);
    setStatus('error');
  }

  function create(): void {
    const candidate = buildCandidate();
    const problems = rolePanelProblems(candidate);
    // Rows the builder would silently drop: say so instead of posting without them.
    if (form.options.some((o) => Boolean(o.roleId) !== Boolean(o.label.trim()))) {
      problems.push('Every role row needs both a role and a label (or remove the empty row).');
    }
    if (problems.length > 0) {
      failWith(problems.join(' '));
      return;
    }
    setRestored(false);
    const editingId = form.editingId;
    startTransition(async () => {
      try {
        const result = editingId
          ? await updateRolePanel(guildId, editingId, candidate)
          : await createRolePanel(guildId, candidate);
        if (result.ok) {
          // Done for certain, so the draft must not come back after a reload.
          try {
            window.localStorage.removeItem(draftKey);
          } catch {
            // Storage unavailable: nothing was saved there either.
          }
          setLastSaveWasEdit(Boolean(editingId));
          setForm(emptyForm);
          setError(null);
          setNotice(result.notice ?? null);
          setStatus('saved');
        } else {
          failWith(result.error ?? 'The panel could not be saved.');
        }
      } catch {
        // The request itself failed: offline, or the dashboard was updated
        // while this page was open. The draft is kept either way.
        failWith(
          "Couldn't reach the dashboard. If it was just updated, reload this page: your panel is saved as a draft and will still be here.",
        );
      }
    });
  }

  /** Load a posted panel into the form; saving then updates its message in place. */
  function startEditing(panel: PanelSummary): void {
    setForm({
      editingId: panel.id,
      title: panel.title,
      description: panel.description ?? '',
      channelId: panel.channelId ?? '',
      mode: (rolePanelModes as readonly string[]).includes(panel.mode)
        ? (panel.mode as RolePanelMode)
        : 'NORMAL',
      type: (rolePanelTypes as readonly string[]).includes(panel.type)
        ? (panel.type as RolePanelType)
        : 'BUTTON',
      options:
        panel.options.length > 0
          ? panel.options.map((o) => ({
              roleId: o.roleId,
              label: o.label,
              emoji: o.emoji ?? '',
              description: o.description ?? '',
            }))
          : [{ ...emptyOption }],
    });
    setRestored(false);
    setError(null);
    setNotice(null);
    setStatus('idle');
    setListMessage(null);
    formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function discardDraft(): void {
    setForm(emptyForm);
    setRestored(false);
    setError(null);
    setNotice(null);
    setStatus('idle');
  }

  function redeploy(panelId: string): void {
    setListMessage(null);
    startTransition(async () => {
      try {
        const result = await redeployRolePanel(guildId, panelId);
        setListMessage(
          result.ok
            ? { ok: true, text: result.notice ? `Posted. ${result.notice}` : 'Posted.' }
            : { ok: false, text: result.error ?? 'The panel could not be posted.' },
        );
      } catch {
        setListMessage({
          ok: false,
          text: "Couldn't reach the dashboard. Reload and try again.",
        });
      }
    });
  }
  function remove(panelId: string): void {
    // Deleting the panel being edited: drop the edit, there is nothing to save to.
    if (form.editingId === panelId) discardDraft();
    startTransition(async () => {
      await deleteRolePanel(guildId, panelId);
    });
  }

  const editingTitle =
    panels.find((panel) => panel.id === form.editingId)?.title ?? (form.title || 'panel');

  const channelLabel = (id: string | null): string =>
    id ? (channels.find((c) => c.id === id)?.name ?? id) : 'no channel';

  function newPanel(): void {
    // A half-written new panel is kept; an edit is put away.
    if (form.editingId) discardDraft();
    formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    formRef.current?.querySelector('input')?.focus({ preventScroll: true });
  }

  const seg = <T extends string>(
    label: string,
    value: T,
    choices: readonly T[],
    name: (choice: T) => string,
    pick: (choice: T) => void,
  ) => (
    <div className="n-seg" role="group" aria-label={label}>
      {choices.map((choice) => (
        <button
          key={choice}
          type="button"
          aria-pressed={choice === value}
          onClick={() => pick(choice)}
        >
          {name(choice)}
        </button>
      ))}
    </div>
  );

  return (
    <div className="dx-page">
      <section className="flex flex-col gap-2" aria-label="Panels">
        <div className="dx-cards">
          {panels.map((panel) => (
            <article
              key={panel.id}
              className="n-card dx-pcard"
              data-on={form.editingId === panel.id}
            >
              <div>
                <h3>{panel.title}</h3>
                <p className="dx-hint">
                  {panel.options.length} {panel.options.length === 1 ? 'role' : 'roles'},{' '}
                  {panel.type === 'SELECT' ? 'dropdown' : 'buttons'} in #
                  {channelLabel(panel.channelId)}. {MODE_NAMES[panel.mode as RolePanelMode] ?? ''}
                </p>
              </div>
              <span className={panel.messageId ? 'n-badge is-good' : 'n-badge is-warn'}>
                {panel.messageId ? 'Posted' : 'Not posted'}
              </span>
              <div className="dx-actions">
                <button
                  type="button"
                  onClick={() => startEditing(panel)}
                  disabled={pending}
                  aria-label={`Edit ${panel.title}`}
                  className={buttonClass('secondary', 'sm')}
                >
                  <Pencil aria-hidden className="h-3.5 w-3.5" /> Edit
                </button>
                <button
                  type="button"
                  onClick={() => redeploy(panel.id)}
                  disabled={pending || !panel.channelId}
                  aria-label={`Post ${panel.title} to Discord`}
                  className={buttonClass('secondary', 'sm')}
                >
                  <Send aria-hidden className="h-3.5 w-3.5" /> Post
                </button>
                <button
                  type="button"
                  onClick={() => remove(panel.id)}
                  disabled={pending}
                  aria-label={`Delete ${panel.title}`}
                  title="Delete"
                  className="n-btn n-btn-icon n-btn-bad ml-auto"
                >
                  <Trash2 aria-hidden className="h-4 w-4" />
                </button>
              </div>
            </article>
          ))}
          <button type="button" className="n-card dx-pcard dx-new" onClick={newPanel}>
            <Plus aria-hidden className="h-5 w-5" />
            New panel
          </button>
        </div>
        {panels.length === 0 && (
          <p className="dx-hint">No panels yet. Fill in the form below to post your first one.</p>
        )}
        {listMessage ? (
          <p
            role="status"
            className={`text-sm ${listMessage.ok ? 'text-[var(--color-success)]' : 'text-[var(--color-danger)]'}`}
          >
            {listMessage.text}
          </p>
        ) : null}
      </section>

      <div ref={formRef} className="dx-split scroll-mt-20">
        <div className="dx-col">
          <section className="n-card" aria-label="Panel settings">
            <div className="dx-head">
              <h2 className="n-h2">{form.editingId ? `Editing: ${editingTitle}` : 'New panel'}</h2>
              {form.editingId ? (
                <button
                  type="button"
                  onClick={discardDraft}
                  className={buttonClass('secondary', 'sm')}
                >
                  Cancel editing
                </button>
              ) : restored ? (
                <span className="dx-hint">
                  Restored your unsaved draft.
                  <button type="button" onClick={discardDraft} className="ml-1 underline">
                    Start over
                  </button>
                </span>
              ) : null}
            </div>
            <div className="dx-form">
              <Field label="Title">
                <input
                  className={inputClass}
                  value={form.title}
                  onChange={(e) => patch({ title: e.target.value })}
                  placeholder="Pick your roles"
                />
              </Field>
              <Field label="Description" hint="Optional text shown above the buttons.">
                <textarea
                  rows={3}
                  className={inputClass}
                  value={form.description}
                  onChange={(e) => patch({ description: e.target.value })}
                />
              </Field>
              <div className="dx-two">
                <Field label="Channel">
                  <ChannelSelect
                    channels={channels}
                    only="text"
                    selected={form.channelId ? [form.channelId] : []}
                    onChange={(ids) => patch({ channelId: ids[0] ?? '' })}
                  />
                </Field>
                <div className="flex flex-col items-start gap-1.5">
                  <span className="text-sm font-medium">Type</span>
                  {seg(
                    'Type',
                    form.type,
                    rolePanelTypes,
                    (t) => (t === 'BUTTON' ? 'Buttons' : 'Dropdown'),
                    (type) => patch({ type }),
                  )}
                </div>
              </div>
              <div className="flex flex-col items-start gap-1.5">
                <span className="text-sm font-medium">How many they can have</span>
                {seg(
                  'How many they can have',
                  form.mode,
                  rolePanelModes,
                  (m) => MODE_NAMES[m],
                  (mode) => patch({ mode }),
                )}
                <span className="dx-hint">{MODE_HINT[form.mode]}</span>
              </div>
            </div>
          </section>

          <section className="n-card" aria-label="Roles on this panel">
            <div className="dx-head">
              <div>
                <h2 className="n-h2">Roles on this panel</h2>
                <p>{form.options.length} of 25</p>
              </div>
              <button
                type="button"
                onClick={addOption}
                disabled={form.options.length >= 25}
                className={buttonClass('secondary', 'sm')}
              >
                <Plus aria-hidden className="h-3.5 w-3.5" /> Add role
              </button>
            </div>
            <div className="dx-form">
              {form.options.map((option, i) => (
                <div key={i} className="flex flex-col gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <EmojiField
                      value={option.emoji}
                      onChange={(emoji) => patchOption(i, { emoji })}
                    />
                    <div className="min-w-[160px] flex-1">
                      <RoleSelect
                        roles={roles}
                        selected={option.roleId ? [option.roleId] : []}
                        onChange={(ids) => setRole(i, ids[0] ?? '')}
                        placeholder="Choose a role…"
                      />
                    </div>
                    <input
                      className={`${inputClass} !w-auto min-w-[140px] flex-1`}
                      value={option.label}
                      onChange={(e) => patchOption(i, { label: e.target.value })}
                      placeholder="Button label"
                      aria-label={`Label for role ${i + 1}`}
                      maxLength={80}
                    />
                    <button
                      type="button"
                      onClick={() => removeOption(i)}
                      className="n-btn n-btn-icon"
                      aria-label={`Remove role ${i + 1}`}
                      title="Remove role"
                    >
                      <Trash2 aria-hidden className="h-4 w-4" />
                    </button>
                  </div>
                  {form.type === 'SELECT' && (
                    <input
                      className={inputClass}
                      value={option.description}
                      onChange={(e) => patchOption(i, { description: e.target.value })}
                      placeholder="Dropdown description (optional)"
                      aria-label={`Dropdown description for role ${i + 1}`}
                      maxLength={100}
                    />
                  )}
                </div>
              ))}
            </div>
          </section>
        </div>

        <div className="dx-col dx-stick">
          <PanelPreview
            form={form}
            channel={form.channelId ? channelLabel(form.channelId) : 'no channel picked'}
          />
          <SaveBar
            pending={pending}
            status={status}
            onSave={create}
            label={form.editingId ? 'Save changes' : 'Create panel'}
            savedMessage={
              lastSaveWasEdit ? 'Saved. The posted panel is updated.' : 'Created and posted.'
            }
            errorMessage={
              form.editingId
                ? 'Not saved. Your changes are still here.'
                : 'Not created. Your panel is still here.'
            }
          />
          {error && status === 'error' ? (
            <p role="alert" className="text-sm text-[var(--color-danger)]">
              {error}
            </p>
          ) : null}
          {notice && status === 'saved' ? (
            <p role="status" className="text-sm text-[var(--color-warning)]">
              {notice}
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
