'use client';

import { useMemo, useState, useTransition } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, Plus, Send, Trash2 } from 'lucide-react';
import {
  BRAND,
  TICKET_QUESTIONS_MAX,
  TICKET_TYPES_MAX,
  listTicketTypes,
  ticketTypeIdFromLabel,
  ticketsConfigProblems,
  type TicketQuestion,
  type TicketType,
  type TicketsConfig,
} from '@refx/shared';
import type { ChannelOption, RoleOption } from '../lib/discord-guild';
import { saveTicketsConfig } from '../lib/config-actions';
import { deployTicketPanel } from '../lib/tickets-actions';
import { DcChannel, DcEmbed, DcMessage, Tabs } from './discord/dc';
import { buttonClass } from './ui/button';
import { Field, SaveBar, inputClass, type SaveStatus } from './ui/form';
import { useUnsaved } from './ui/unsaved';
import { ChannelSelect, RoleSelect } from './ui/entity-select';
import { Switch } from './ui/switch';
import { TokenListInput } from './ui/token-list-input';

const NAME_HINT = 'Fill-ins: {number} (0042), {username}, {type}. Letters, digits and dashes only.';

/** A labelled control that isn't a single input (so it can't be a <label>). */
function Group({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-medium text-[var(--color-fg-secondary)]">{label}</span>
      {children}
      {hint && <span className="text-xs text-[var(--color-fg-muted)]">{hint}</span>}
    </div>
  );
}

function ToggleRow({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="flex flex-col gap-0.5">
        <span className="text-sm font-medium text-[var(--color-fg-secondary)]">{label}</span>
        <span className="text-xs text-[var(--color-fg-muted)]">{hint}</span>
      </div>
      <Switch checked={checked} onChange={onChange} label={label} />
    </div>
  );
}

const emptyQuestion: TicketQuestion = { label: '', placeholder: '', long: false, required: true };

/** The opening form: up to five questions shown before a ticket is created. */
function QuestionsEditor({
  questions,
  onChange,
}: {
  questions: TicketQuestion[];
  onChange: (next: TicketQuestion[]) => void;
}) {
  const set = (index: number, patch: Partial<TicketQuestion>): void =>
    onChange(questions.map((q, i) => (i === index ? { ...q, ...patch } : q)));

  return (
    <Group
      label={`Opening questions (${questions.length}/${TICKET_QUESTIONS_MAX})`}
      hint="Shown as a pop-up form when a member opens the ticket. The answers are posted at the top of the ticket. Leave empty to open straight away."
    >
      <div className="flex flex-col gap-2">
        {questions.map((question, index) => (
          <div
            key={index}
            className="flex flex-col gap-2 rounded-lg border border-[var(--color-line)] p-2.5"
          >
            <div className="flex gap-2">
              <input
                className={inputClass}
                value={question.label}
                maxLength={45}
                placeholder={`Question ${index + 1}, e.g. What do you need help with?`}
                onChange={(e) => set(index, { label: e.target.value })}
              />
              <button
                type="button"
                onClick={() => onChange(questions.filter((_, i) => i !== index))}
                className="grid h-9 w-9 shrink-0 place-items-center rounded-md border border-[var(--color-line)] text-[var(--color-fg-muted)] hover:text-[var(--color-danger)]"
                title="Remove question"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
            <input
              className={inputClass}
              value={question.placeholder}
              maxLength={100}
              placeholder="Hint inside the answer box (optional)"
              onChange={(e) => set(index, { placeholder: e.target.value })}
            />
            <div className="flex flex-wrap gap-5 text-sm text-[var(--color-fg-secondary)]">
              <span className="flex items-center gap-2">
                <Switch
                  checked={question.long}
                  onChange={(long) => set(index, { long })}
                  label="Long answer"
                />
                Long answer
              </span>
              <span className="flex items-center gap-2">
                <Switch
                  checked={question.required}
                  onChange={(required) => set(index, { required })}
                  label="Required"
                />
                Required
              </span>
            </div>
          </div>
        ))}
        {questions.length < TICKET_QUESTIONS_MAX && (
          <button
            type="button"
            onClick={() => onChange([...questions, { ...emptyQuestion }])}
            className={buttonClass('secondary', 'sm', 'w-fit')}
          >
            <Plus className="h-3.5 w-3.5" /> Add question
          </button>
        )}
      </div>
    </Group>
  );
}

function TypeCard({
  type,
  index,
  count,
  open,
  roles,
  channels,
  onToggle,
  onChange,
  onRemove,
  onMove,
}: {
  type: TicketType;
  index: number;
  count: number;
  open: boolean;
  roles: RoleOption[];
  channels: ChannelOption[];
  onToggle: () => void;
  onChange: (patch: Partial<TicketType>) => void;
  onRemove: () => void;
  onMove: (delta: number) => void;
}) {
  return (
    <div className="rounded-lg border border-[var(--color-line)]">
      <div className="flex items-center gap-2 px-3 py-2.5">
        <button
          type="button"
          onClick={onToggle}
          className="flex min-w-0 flex-1 items-center gap-2 text-left max-sm:min-h-11"
          aria-expanded={open}
        >
          <ChevronDown
            className={`h-4 w-4 shrink-0 text-[var(--color-fg-muted)] transition-transform ${open ? 'rotate-180' : ''}`}
          />
          <span className="text-base">{type.emoji}</span>
          <span className="truncate text-sm font-medium text-[var(--color-fg)]">
            {type.label || 'Untitled type'}
          </span>
          <span className="font-mono text-2xs text-[var(--color-fg-subtle)]">{type.id}</span>
        </button>
        <button
          type="button"
          disabled={index === 0}
          onClick={() => onMove(-1)}
          className="grid h-7 w-7 place-items-center rounded max-sm:h-11 max-sm:w-10 text-[var(--color-fg-muted)] hover:text-[var(--color-fg)] disabled:opacity-30"
          title="Move up"
        >
          <ArrowUp className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          disabled={index === count - 1}
          onClick={() => onMove(1)}
          className="grid h-7 w-7 place-items-center rounded max-sm:h-11 max-sm:w-10 text-[var(--color-fg-muted)] hover:text-[var(--color-fg)] disabled:opacity-30"
          title="Move down"
        >
          <ArrowDown className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={onRemove}
          className="grid h-7 w-7 place-items-center rounded max-sm:h-11 max-sm:w-10 text-[var(--color-fg-muted)] hover:text-[var(--color-danger)]"
          title="Remove type"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>
      {open && (
        <div className="flex flex-col gap-4 border-t border-[var(--color-line)] px-3 py-4">
          <div className="grid gap-4 sm:grid-cols-[1fr_8rem]">
            <Field label="Label" hint="The button text, e.g. Support, Report a member, Appeal.">
              <input
                className={inputClass}
                value={type.label}
                maxLength={80}
                onChange={(e) => onChange({ label: e.target.value })}
              />
            </Field>
            <Field label="Emoji" hint="One emoji, or <:name:id>.">
              <input
                className={inputClass}
                value={type.emoji}
                maxLength={64}
                onChange={(e) => onChange({ emoji: e.target.value })}
              />
            </Field>
          </div>
          <Field label="Description" hint="Shown under the label when the panel is a dropdown.">
            <input
              className={inputClass}
              value={type.description}
              maxLength={100}
              onChange={(e) => onChange({ description: e.target.value })}
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Group label="Category" hint="Blank uses the default category.">
              <ChannelSelect
                channels={channels}
                only="category"
                placeholder="Default category"
                selected={type.categoryId ? [type.categoryId] : []}
                onChange={(ids) => onChange({ categoryId: ids[0] ?? null })}
              />
            </Group>
            <Group label="Staff roles" hint="Blank uses the default support roles.">
              <RoleSelect
                roles={roles}
                multiple
                placeholder="Default support roles"
                selected={type.supportRoleIds}
                onChange={(ids) => onChange({ supportRoleIds: ids })}
              />
            </Group>
          </div>
          <Field label="Channel name" hint={`Blank uses the default. ${NAME_HINT}`}>
            <input
              className={`${inputClass} font-mono`}
              value={type.namePattern}
              maxLength={60}
              placeholder="e.g. report-{username}"
              onChange={(e) => onChange({ namePattern: e.target.value })}
            />
          </Field>
          <Field label="Opening message" hint="Blank uses the default opening message.">
            <textarea
              className={`${inputClass} min-h-16 resize-y`}
              value={type.openMessage}
              maxLength={1500}
              onChange={(e) => onChange({ openMessage: e.target.value })}
            />
          </Field>
          <QuestionsEditor
            questions={type.questions}
            onChange={(questions) => onChange({ questions })}
          />
        </div>
      )}
    </div>
  );
}

type Step = 'pick' | 'write' | 'open';

/** The three things a member sees: the panel, the pop-up form, their new ticket. */
function TicketPreview({ config, channel }: { config: TicketsConfig; channel: string }) {
  const [step, setStep] = useState<Step>('pick');
  const [picked, setPicked] = useState<string | null>(null);
  const types = listTicketTypes(config);
  const type = types.find((t) => t.id === picked) ?? types[0];
  const emoji = (value: string): string => value.replace(/^<a?(:\w+:)\d+>$/, '$1');
  const steps: [Step, string][] = [
    ['pick', 'They pick'],
    ['write', 'They write'],
    ['open', 'It opens'],
  ];
  const dropdown = config.panelStyle === 'DROPDOWN' && types.length > 1;

  return (
    <div className="flex flex-col gap-3">
      <div className="n-seg self-start" role="group" aria-label="Preview step">
        {steps.map(([id, name]) => (
          <button key={id} type="button" aria-pressed={step === id} onClick={() => setStep(id)}>
            {name}
          </button>
        ))}
      </div>
      {step === 'pick' && (
        <DcChannel name={channel}>
          <DcMessage>
            <DcEmbed
              spec={{
                title: config.panelTitle || undefined,
                description: config.panelDescription || undefined,
                footer: BRAND.footer,
                timestamp: true,
              }}
            />
            {dropdown ? (
              <div className="dc-select">
                <span>Choose what you need help with</span>
                <ChevronDown aria-hidden className="h-4 w-4" />
              </div>
            ) : (
              <div className="dc-row">
                {types.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    className={types.length === 1 ? 'dc-btn dc-btn-blurple' : 'dc-btn'}
                    onClick={() => {
                      setPicked(t.id);
                      setStep(t.questions.length > 0 ? 'write' : 'open');
                    }}
                  >
                    {t.emoji && <span aria-hidden>{emoji(t.emoji)}</span>}
                    {t.label || 'Untitled type'}
                  </button>
                ))}
              </div>
            )}
          </DcMessage>
        </DcChannel>
      )}
      {step === 'write' && type && (
        <div className="dc">
          <div className="dc-top">{type.label.slice(0, 45)}</div>
          {type.questions.length === 0 ? (
            <p className="dx-empty">No questions, so the ticket opens straight away.</p>
          ) : (
            type.questions.map((q, i) => (
              <div key={i} className="flex flex-col gap-1.5">
                <span className="text-sm font-semibold">
                  {q.label || `Question ${i + 1}`}
                  {q.required && <span aria-hidden> *</span>}
                </span>
                <span className={`dc-select !items-start !py-3 ${q.long ? 'min-h-20' : ''}`}>
                  <span className="opacity-60">{q.placeholder}</span>
                </span>
              </div>
            ))
          )}
        </div>
      )}
      {step === 'open' && type && (
        <DcChannel name="their new ticket">
          <DcMessage>
            <div>
              <span className="dc-at">@Member</span>{' '}
              {config.pingSupport && type.supportRoleIds.length > 0 && (
                <span className="dc-at">@Staff</span>
              )}
            </div>
            <DcEmbed
              spec={{
                title: `${type.label} · Ticket #1`,
                description: type.openMessage || undefined,
                fields: [
                  { name: 'Opened by', value: '@Member', inline: true },
                  { name: 'Handled by', value: 'Not claimed yet', inline: true },
                  ...type.questions.map((q) => ({
                    name: q.label || 'Question',
                    value: 'Their answer',
                    inline: false,
                  })),
                ],
                footer: BRAND.footer,
                timestamp: true,
              }}
            />
            <div className="dc-row">
              <span className="dc-btn dc-btn-bad">
                <span aria-hidden>🔒</span> Close
              </span>
              <span className="dc-btn dc-btn-go">
                <span aria-hidden>🙋</span> Claim
              </span>
            </div>
          </DcMessage>
        </DcChannel>
      )}
    </div>
  );
}

export function TicketsForm({
  guildId,
  initial,
  roles,
  channels,
}: {
  guildId: string;
  initial: TicketsConfig;
  roles: RoleOption[];
  channels: ChannelOption[];
}) {
  const [config, setConfig] = useState<TicketsConfig>(initial);
  const [unsaved, markSaved] = useUnsaved(config);
  const [status, setStatus] = useState<SaveStatus>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedPanel, setSavedPanel] = useState(() => panelKey(initial));
  const [deployMsg, setDeployMsg] = useState<string | null>(null);
  const [deployFailed, setDeployFailed] = useState(false);
  const [openType, setOpenType] = useState<number | null>(null);
  const [pending, startTransition] = useTransition();
  const [tab, setTab] = useState<'panel' | 'rules'>('panel');
  // Ids already saved may be on a posted panel, so they never change. New ones follow the label.
  const savedIds = useMemo(() => new Set(initial.types.map((type) => type.id)), [initial.types]);

  function update<K extends keyof TicketsConfig>(key: K, value: TicketsConfig[K]): void {
    setConfig((prev) => ({ ...prev, [key]: value }));
    setStatus('idle');
  }

  function updateType(index: number, patch: Partial<TicketType>): void {
    setConfig((prev) => {
      const types = prev.types.map((type, i) => {
        if (i !== index) return type;
        const next = { ...type, ...patch };
        if (patch.label !== undefined && !savedIds.has(type.id)) {
          const taken = prev.types.filter((_, j) => j !== index).map((t) => t.id);
          next.id = ticketTypeIdFromLabel(patch.label || 'type', taken);
        }
        return next;
      });
      return { ...prev, types };
    });
    setStatus('idle');
  }

  function addType(): void {
    setConfig((prev) => {
      const taken = prev.types.map((type) => type.id);
      // The first type starts from the single-button setup, so nothing set up so far is lost.
      const first = prev.types.length === 0;
      const label = first ? prev.buttonLabel || 'Support' : 'New type';
      const type: TicketType = {
        id: ticketTypeIdFromLabel(label, taken),
        label,
        emoji: first ? '🎫' : '',
        description: '',
        categoryId: null,
        supportRoleIds: [],
        namePattern: '',
        openMessage: '',
        questions: first ? prev.questions : [],
      };
      setOpenType(prev.types.length);
      return { ...prev, types: [...prev.types, type] };
    });
    setStatus('idle');
  }

  function removeType(index: number): void {
    update(
      'types',
      config.types.filter((_, i) => i !== index),
    );
    setOpenType(null);
  }

  function moveType(index: number, delta: number): void {
    const target = index + delta;
    if (target < 0 || target >= config.types.length) return;
    const types = [...config.types];
    const [moved] = types.splice(index, 1);
    if (moved) types.splice(target, 0, moved);
    update('types', types);
    setOpenType(target);
  }

  function save(): void {
    const problems = ticketsConfigProblems(config);
    if (problems.length > 0) {
      setSaveError(problems.join(' '));
      setStatus('error');
      return;
    }
    startTransition(async () => {
      const result = await saveTicketsConfig(guildId, config).catch(() => ({
        ok: false as const,
        error: "Couldn't reach the dashboard. Reload the page and try again.",
      }));
      setSaveError(result.ok ? null : (result.error ?? 'Could not save.'));
      setStatus(result.ok ? 'saved' : 'error');
      if (result.ok) {
        markSaved(config);
        setDeployMsg(
          panelKey(config) !== savedPanel && config.panelChannelId
            ? 'The panel changed: press Deploy panel to update the one in Discord.'
            : null,
        );
        setDeployFailed(false);
        setSavedPanel(panelKey(config));
      }
    });
  }

  function deploy(): void {
    setDeployMsg(null);
    startTransition(async () => {
      const result = await deployTicketPanel(guildId).catch(() => ({
        ok: false as const,
        error: "Couldn't reach the dashboard. Reload the page and try again.",
        notice: undefined,
      }));
      setDeployFailed(!result.ok);
      setDeployMsg(
        result.ok
          ? (result.notice ?? 'Panel posted.')
          : (result.error ?? 'The panel could not be posted.'),
      );
    });
  }

  const hasTypes = config.types.length > 0;
  const unsavedPanel = panelKey(config) !== savedPanel;

  return (
    <div className="dx-page">
      <Tabs
        label="Ticket settings"
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'panel', name: 'Panel' },
          { id: 'rules', name: 'Rules' },
        ]}
      />
      {tab === 'panel' ? (
        <div className="dx-split" role="tabpanel">
          <div className="dx-col">
            <section className="n-card" aria-label="The panel">
              <div className="dx-head">
                <div>
                  <h2 className="n-h2">The panel</h2>
                  <p>The message with the button (or dropdown) members use to open a ticket.</p>
                </div>
              </div>
              <div className="p-5">
                <div className="flex flex-col gap-5">
                  <div className="grid max-w-xl gap-5 sm:grid-cols-2">
                    <Field label="Panel title">
                      <input
                        className={inputClass}
                        value={config.panelTitle}
                        onChange={(e) => update('panelTitle', e.target.value)}
                        maxLength={256}
                      />
                    </Field>
                    {hasTypes ? (
                      <Group label="Style" hint="Buttons for a few types, a dropdown for many.">
                        <div className="flex gap-1 rounded-lg border border-[var(--color-line)] p-1">
                          {(['BUTTONS', 'DROPDOWN'] as const).map((style) => (
                            <button
                              key={style}
                              type="button"
                              onClick={() => update('panelStyle', style)}
                              className={`flex-1 rounded-md px-3 py-1.5 text-sm max-sm:min-h-11 ${
                                config.panelStyle === style
                                  ? 'bg-[var(--color-accent-strong)] text-[var(--color-on-accent)]'
                                  : 'text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]'
                              }`}
                            >
                              {style === 'BUTTONS' ? 'Buttons' : 'Dropdown'}
                            </button>
                          ))}
                        </div>
                      </Group>
                    ) : (
                      <Field label="Button label">
                        <input
                          className={inputClass}
                          value={config.buttonLabel}
                          onChange={(e) => update('buttonLabel', e.target.value)}
                          maxLength={80}
                        />
                      </Field>
                    )}
                  </div>
                  <Field label="Panel description">
                    <textarea
                      className={`${inputClass} min-h-16 resize-y`}
                      value={config.panelDescription}
                      onChange={(e) => update('panelDescription', e.target.value)}
                      maxLength={2000}
                    />
                  </Field>
                  <div className="max-w-md">
                    <Group
                      label="Panel channel"
                      hint="Deploying again updates the panel already in the channel."
                    >
                      <ChannelSelect
                        channels={channels}
                        only="text"
                        placeholder="None"
                        selected={config.panelChannelId ? [config.panelChannelId] : []}
                        onChange={(ids) => update('panelChannelId', ids[0] ?? null)}
                      />
                    </Group>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={deploy}
                      disabled={pending || !config.panelChannelId || unsavedPanel}
                      title={unsavedPanel ? 'Save your changes first' : undefined}
                      className={buttonClass('secondary')}
                    >
                      <Send className="h-4 w-4" /> Deploy panel
                    </button>
                    {unsavedPanel && (
                      <span className="text-sm text-[var(--color-fg-muted)]">
                        Save first, then deploy.
                      </span>
                    )}
                    {!unsavedPanel && deployMsg && (
                      <span
                        className={`text-sm ${deployFailed ? 'font-medium text-[var(--color-danger)]' : 'text-[var(--color-fg-muted)]'}`}
                      >
                        {deployMsg}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </section>
            <section className="n-card" aria-label="Kinds of ticket">
              <div className="dx-head">
                <div>
                  <h2 className="n-h2">Kinds of ticket</h2>
                  <p>Each can have its own category, staff, questions and channel name.</p>
                </div>
              </div>
              <div className="p-5">
                <div className="flex flex-col gap-3">
                  {!hasTypes && (
                    <p className="text-sm text-[var(--color-fg-muted)]">
                      No types yet, so the panel has one button that opens a general ticket using
                      the settings below. Add a type to offer a choice (for example Support, Report
                      a member, Appeal).
                    </p>
                  )}
                  {config.types.map((type, index) => (
                    <TypeCard
                      key={index}
                      type={type}
                      index={index}
                      count={config.types.length}
                      open={openType === index}
                      roles={roles}
                      channels={channels}
                      onToggle={() => setOpenType(openType === index ? null : index)}
                      onChange={(patch) => updateType(index, patch)}
                      onRemove={() => removeType(index)}
                      onMove={(delta) => moveType(index, delta)}
                    />
                  ))}
                  {config.types.length < TICKET_TYPES_MAX && (
                    <button
                      type="button"
                      onClick={addType}
                      className={buttonClass('secondary', 'md', 'w-fit')}
                    >
                      <Plus className="h-4 w-4" /> Add ticket type
                    </button>
                  )}
                </div>
              </div>
            </section>
            {!hasTypes && (
              <section className="n-card" aria-label="Opening a ticket">
                <div className="dx-head">
                  <div>
                    <h2 className="n-h2">Opening a ticket</h2>
                    <p>The questions, channel name and message for the general ticket.</p>
                  </div>
                </div>
                <div className="p-5">
                  <div className="flex flex-col gap-5">
                    <QuestionsEditor
                      questions={config.questions}
                      onChange={(questions) => update('questions', questions)}
                    />
                    <div className="max-w-md">
                      <Field label="Channel name" hint={NAME_HINT}>
                        <input
                          className={`${inputClass} font-mono`}
                          value={config.namePattern}
                          maxLength={60}
                          onChange={(e) => update('namePattern', e.target.value)}
                        />
                      </Field>
                    </div>
                  </div>
                </div>
              </section>
            )}
          </div>
          <div className="dx-col dx-stick">
            <TicketPreview
              config={config}
              channel={
                channels.find((c) => c.id === config.panelChannelId)?.name ?? 'no channel picked'
              }
            />
          </div>
        </div>
      ) : (
        <div className="dx-split" role="tabpanel">
          <div className="dx-col">
            <section className="n-card" aria-label="Setup">
              <div className="dx-head">
                <div>
                  <h2 className="n-h2">Setup</h2>
                  <p>Where tickets are created, who sees them and where transcripts go.</p>
                </div>
              </div>
              <div className="p-5">
                <div className="flex max-w-2xl flex-col gap-5">
                  <Group
                    label="Default category"
                    hint="New ticket channels are created under this category."
                  >
                    <ChannelSelect
                      channels={channels}
                      only="category"
                      placeholder="None"
                      selected={config.categoryId ? [config.categoryId] : []}
                      onChange={(ids) => update('categoryId', ids[0] ?? null)}
                    />
                  </Group>
                  <Group label="Default support roles" hint="These roles see and manage tickets.">
                    <RoleSelect
                      roles={roles}
                      multiple
                      selected={config.supportRoleIds}
                      onChange={(ids) => update('supportRoleIds', ids)}
                    />
                  </Group>
                  <Group
                    label="Transcript channel"
                    hint="Each closed ticket's transcript and summary is posted here. None disables the log."
                  >
                    <ChannelSelect
                      channels={channels}
                      only="text"
                      placeholder="None"
                      selected={config.transcriptChannelId ? [config.transcriptChannelId] : []}
                      onChange={(ids) => update('transcriptChannelId', ids[0] ?? null)}
                    />
                  </Group>
                </div>
              </div>
            </section>
            <section className="n-card" aria-label="Blocked members">
              <div className="dx-head">
                <div>
                  <h2 className="n-h2">Blocked members</h2>
                  <p>
                    They can't open tickets. Staff can also use /ticket block and /ticket unblock.
                  </p>
                </div>
              </div>
              <div className="p-5">
                <div className="max-w-2xl">
                  <Field
                    label={`Blocked user IDs (${config.blockedUserIds.length})`}
                    hint="Separate with commas or new lines. Right-click a member in Discord and choose Copy User ID (Developer Mode)."
                  >
                    <TokenListInput
                      multiline
                      className={`${inputClass} min-h-16 resize-y font-mono`}
                      value={config.blockedUserIds}
                      onChange={(ids) => update('blockedUserIds', ids)}
                      placeholder="None"
                    />
                  </Field>
                </div>
              </div>
            </section>
          </div>
          <div className="dx-col">
            <section className="n-card" aria-label="Behaviour">
              <div className="dx-head">
                <div>
                  <h2 className="n-h2">Behaviour</h2>
                  <p>The opening message, limits and how closing works.</p>
                </div>
              </div>
              <div className="p-5">
                <div className="flex flex-col gap-5">
                  <Field
                    label={hasTypes ? 'Default opening message' : 'Opening message'}
                    hint="Posted at the top of every new ticket."
                  >
                    <textarea
                      className={`${inputClass} min-h-20 resize-y`}
                      value={config.openMessage}
                      onChange={(e) => update('openMessage', e.target.value)}
                      maxLength={1500}
                    />
                  </Field>
                  {hasTypes && (
                    <div className="max-w-md">
                      <Field label="Default channel name" hint={NAME_HINT}>
                        <input
                          className={`${inputClass} font-mono`}
                          value={config.namePattern}
                          maxLength={60}
                          onChange={(e) => update('namePattern', e.target.value)}
                        />
                      </Field>
                    </div>
                  )}
                  <div className="grid max-w-xl gap-5 sm:grid-cols-2">
                    <Field label="Max open per member">
                      <input
                        type="number"
                        min={1}
                        max={10}
                        className={inputClass}
                        value={config.maxOpenPerUser}
                        onChange={(e) =>
                          update(
                            'maxOpenPerUser',
                            Math.min(10, Math.max(1, Number(e.target.value) || 1)),
                          )
                        }
                      />
                    </Field>
                    <Field
                      label="Auto-close after (hours)"
                      hint="Closes quiet tickets. 0 turns this off."
                    >
                      <input
                        type="number"
                        min={0}
                        max={720}
                        className={inputClass}
                        value={config.autoCloseHours}
                        onChange={(e) =>
                          update(
                            'autoCloseHours',
                            Math.min(720, Math.max(0, Number(e.target.value) || 0)),
                          )
                        }
                      />
                    </Field>
                  </div>
                  <div className="flex max-w-2xl flex-col gap-4">
                    <ToggleRow
                      label="Ping staff on new tickets"
                      hint="Mention the ticket's staff roles in its first message."
                      checked={config.pingSupport}
                      onChange={(next) => update('pingSupport', next)}
                    />
                    <ToggleRow
                      label="Only staff can close"
                      hint="A member pressing Close asks staff to close it instead. Off lets members close their own tickets."
                      checked={config.staffOnlyClose}
                      onChange={(next) => update('staffOnlyClose', next)}
                    />
                    <ToggleRow
                      label="Send the member a transcript"
                      hint="When a ticket closes, DM the member who opened it the reason and a copy of the conversation. Off still tells them it closed."
                      checked={config.dmTranscript}
                      onChange={(next) => update('dmTranscript', next)}
                    />
                  </div>
                  <p className="max-w-2xl text-xs text-[var(--color-fg-muted)]">
                    Closing locks the ticket: the member loses access, a transcript is saved, and
                    staff get Reopen, Transcript and Delete buttons in the channel.
                  </p>
                </div>
              </div>
            </section>
          </div>
        </div>
      )}

      <SaveBar
        pending={pending}
        status={status}
        unsaved={unsaved}
        onSave={save}
        errorMessage={saveError ?? 'Could not save.'}
      />
    </div>
  );
}

/** Everything that changes how the posted panel looks; used to spot when a redeploy is due. */
function panelKey(config: TicketsConfig): string {
  return JSON.stringify([
    config.panelTitle,
    config.panelDescription,
    config.panelStyle,
    config.buttonLabel,
    config.panelChannelId,
    config.types.map((type) => [type.id, type.label, type.emoji, type.description]),
  ]);
}
