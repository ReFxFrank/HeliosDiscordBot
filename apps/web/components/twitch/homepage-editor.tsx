'use client';

import { useState, type ReactNode } from 'react';
import {
  CalendarDays,
  ChevronDown,
  Clapperboard,
  ExternalLink,
  Heart,
  Link2,
  MessageCircle,
  Plus,
  ScrollText,
  Sun,
  Trash2,
  User,
  type LucideIcon,
} from 'lucide-react';
import {
  HOMEPAGE_ABOUT_MAX,
  HOMEPAGE_DAYS,
  HOMEPAGE_DAY_LABELS,
  HOMEPAGE_SCHEDULE_MAX,
  HOMEPAGE_SOCIALS,
  HOMEPAGE_TAGLINE_MAX,
  HOMEPAGE_TIME_ZONES,
  discordInviteProblem,
  homepageUrlProblem,
  twitchHomepageSchema,
  type HomepageDay,
  type TwitchChatConfig,
  type TwitchHomepageConfig,
} from '@refx/shared';
import { Card } from '../ui/glass-card';
import { Field, inputClass, SaveDock } from '../ui/form';
import { Badge } from '../ui/badge';
import { buttonClass } from '../ui/button';
import { Switch } from '../ui/switch';
import { NumberInput, ToggleRow, useSection } from './ui';
import { HomepagePreview, type HomepageSection } from './homepage-preview';
import './homepage.css';

type Homepage = TwitchHomepageConfig;
type ListKey = 'facts' | 'rules' | 'credits';

/** Trim every text and drop blank list lines before checking and saving. */
function tidy(value: Homepage): Homepage {
  const lines = (list: string[]) => list.map((line) => line.trim()).filter(Boolean);
  return {
    ...value,
    eyebrow: value.eyebrow.trim(),
    tagline: value.tagline.trim(),
    about: value.about.trim(),
    communityName: value.communityName.trim(),
    facts: lines(value.facts),
    rules: lines(value.rules),
    rulesNote: value.rulesNote.trim(),
    credits: lines(value.credits),
    schedule: value.schedule.map((row) => ({ ...row, note: row.note.trim() })),
    discord: {
      ...value.discord,
      invite: value.discord.invite.trim(),
      name: value.discord.name.trim(),
      blurb: value.discord.blurb.trim(),
      perks: lines(value.discord.perks),
    },
    socials: Object.fromEntries(
      Object.entries(value.socials).map(([key, url]) => [key, url.trim()]),
    ) as Homepage['socials'],
  };
}

/** Which section of the editor each setting is in. */
const SECTION_OF: Record<keyof Homepage, HomepageSection> = {
  eyebrow: 'welcome',
  tagline: 'welcome',
  about: 'about',
  facts: 'about',
  communityName: 'community',
  discord: 'community',
  timezone: 'schedule',
  durationHours: 'schedule',
  schedule: 'schedule',
  socials: 'links',
  rules: 'rules',
  rulesNote: 'rules',
  credits: 'credits',
  showClips: 'clips',
};

/** What keeps the settings from saving, each with the section it is in. */
function problems(value: Homepage): { message: string; section: HomepageSection | undefined }[] {
  const parsed = twitchHomepageSchema.safeParse(value);
  if (parsed.success) return [];
  return parsed.error.issues.map((issue) => ({
    message: issue.message,
    section: SECTION_OF[issue.path[0] as keyof Homepage],
  }));
}

function Counter({ value, max }: { value: string; max: number }) {
  return (
    <span
      className={`text-xs ${value.length > max ? 'text-[var(--color-danger)]' : 'text-[var(--color-fg-subtle)]'}`}
    >
      {value.length}/{max}
    </span>
  );
}

function Problem({ message }: { message: string | null }) {
  return message ? <span className="text-xs text-[var(--color-danger)]">{message}</span> : null;
}

/** A textarea where each line is one list item. */
function LinesField({
  label,
  hint,
  value,
  onChange,
  rows = 4,
}: {
  label: string;
  hint: string;
  value: string[];
  onChange: (next: string[]) => void;
  rows?: number;
}) {
  return (
    <Field label={label} hint={hint}>
      <textarea
        className={`${inputClass} resize-y`}
        rows={rows}
        value={value.join('\n')}
        onChange={(e) => onChange(e.target.value.split('\n'))}
      />
    </Field>
  );
}

export function HomepageEditor({
  guildId,
  config,
  status,
  url,
}: {
  guildId: string;
  config: TwitchChatConfig;
  /** live: shown at `url`; twitch-off: shown, minus the pond page links; elsewhere: not on this instance. */
  status: 'live' | 'twitch-off' | 'elsewhere';
  url: string;
}) {
  const [open, setOpen] = useState<HomepageSection | null>('welcome');
  const { value, update, bar } = useSection(
    guildId,
    'homepage',
    config.homepage,
    (next) => {
      const [first] = problems(next);
      if (!first) return null;
      // Show the box it names: its section may be closed.
      if (first.section) setOpen(first.section);
      return first.message;
    },
    tidy,
  );
  const set = (change: Partial<Homepage>) => update((prev) => ({ ...prev, ...change }));
  const setDiscord = (change: Partial<Homepage['discord']>) =>
    update((prev) => ({ ...prev, discord: { ...prev.discord, ...change } }));
  const setList = (key: ListKey, next: string[]) => set({ [key]: next } as Partial<Homepage>);
  const setRow = (index: number, change: Partial<Homepage['schedule'][number]>) =>
    update((prev) => ({
      ...prev,
      schedule: prev.schedule.map((row, i) => (i === index ? { ...row, ...change } : row)),
    }));
  const zones = HOMEPAGE_TIME_ZONES.some((zone) => zone.id === value.timezone)
    ? HOMEPAGE_TIME_ZONES
    : [...HOMEPAGE_TIME_ZONES, { id: value.timezone, label: value.timezone }];

  const count = (list: string[]) => list.filter((line) => line.trim()).length;
  const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
  const linked = HOMEPAGE_SOCIALS.filter((social) => value.socials[social.key].trim());
  const bad = new Set(problems(tidy(value)).map((problem) => problem.section));

  const section = (
    id: HomepageSection,
    title: string,
    summary: string,
    Icon: LucideIcon,
    children: ReactNode,
  ) => (
    <div className="hp-one">
      <button
        type="button"
        id={`hp-head-${id}`}
        className="hp-head"
        aria-expanded={open === id}
        aria-controls={`hp-body-${id}`}
        onClick={() => setOpen(open === id ? null : id)}
      >
        <span className="n-icon" aria-hidden>
          <Icon className="h-[18px] w-[18px]" />
        </span>
        <span>
          <b>{title}</b>
          <small>{summary}</small>
        </span>
        {bad.has(id) && <Badge tone="danger">Fix</Badge>}
        <ChevronDown className="h-4 w-4" aria-hidden />
      </button>
      <div
        id={`hp-body-${id}`}
        className="hp-body"
        role="group"
        aria-labelledby={`hp-head-${id}`}
        hidden={open !== id}
      >
        {children}
      </div>
    </div>
  );

  return (
    <div className="pg-homepage">
      <Card className="flex flex-col gap-2 p-5">
        {status === 'live' ? (
          <>
            <p className="text-sm text-[var(--color-fg)]">
              Your homepage is live. Changes show up within a few seconds of saving.
            </p>
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              className={buttonClass('secondary', 'sm', 'self-start')}
            >
              Open {url.replace(/^https?:\/\//, '').replace(/\/$/, '') || 'homepage'}
              <ExternalLink className="h-3.5 w-3.5" aria-hidden />
            </a>
          </>
        ) : status === 'twitch-off' ? (
          <p className="text-sm text-[var(--color-fg-secondary)]">
            Twitch is switched off for this server. Your homepage is still up, but without the links
            to the leaderboard, commands and emotes pages until Twitch is back on.
          </p>
        ) : (
          <p className="text-sm text-[var(--color-fg-secondary)]">
            This instance doesn’t show a homepage for{' '}
            {config.channel ? `“${config.channel}”` : 'this server'} yet. The bot’s owner switches
            it on by setting HOMEPAGE_CHANNEL on the server. You can still fill it in now.
          </p>
        )}
      </Card>

      <div className="hp-desk">
        <Card>
          {section(
            'welcome',
            'Welcome',
            value.eyebrow || value.tagline || 'Your tagline',
            Sun,
            <>
              <Field
                label="Line above your name"
                hint="A few words, like “Cozy Canadian frog VTuber”."
              >
                <input
                  className={inputClass}
                  value={value.eyebrow}
                  maxLength={60}
                  onChange={(e) => set({ eyebrow: e.target.value })}
                />
              </Field>
              <Field
                label="Tagline"
                hint="One sentence under your name. Also used in search results and link previews."
              >
                <textarea
                  className={`${inputClass} resize-y`}
                  rows={2}
                  value={value.tagline}
                  onChange={(e) => set({ tagline: e.target.value })}
                />
              </Field>
              <div className="-mt-3 flex justify-end">
                <Counter value={value.tagline} max={HOMEPAGE_TAGLINE_MAX} />
              </div>
            </>,
          )}
          {section(
            'schedule',
            'Schedule',
            value.schedule.length ? plural(value.schedule.length, 'day') : 'Left out',
            CalendarDays,
            <>
              <p className="text-xs text-[var(--color-fg-muted)]">
                Visitors see these times in their own time zone, with yours beside them. The
                homepage counts down to the next one.
              </p>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Your time zone">
                  <select
                    className={inputClass}
                    value={value.timezone}
                    onChange={(e) => set({ timezone: e.target.value })}
                  >
                    {zones.map((zone) => (
                      <option key={zone.id} value={zone.id}>
                        {zone.label}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Usual stream length (hours)" hint="0 hides it.">
                  <NumberInput
                    value={value.durationHours}
                    min={0}
                    max={24}
                    onChange={(next) => set({ durationHours: next })}
                  />
                </Field>
              </div>
              <div className="flex flex-col gap-2">
                {value.schedule.map((row, index) => (
                  <div
                    key={index}
                    className="grid grid-cols-2 items-center gap-2 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface-sunken)] p-2.5 sm:grid-cols-[minmax(0,1fr)_8rem]"
                  >
                    <select
                      aria-label="Day"
                      className={inputClass}
                      value={row.day}
                      onChange={(e) => setRow(index, { day: e.target.value as HomepageDay })}
                    >
                      {HOMEPAGE_DAYS.map((day) => (
                        <option key={day} value={day}>
                          {HOMEPAGE_DAY_LABELS[day]}
                        </option>
                      ))}
                    </select>
                    <input
                      type="time"
                      aria-label="Start time"
                      className={inputClass}
                      value={row.time}
                      disabled={row.off}
                      onChange={(e) => setRow(index, { time: e.target.value })}
                    />
                    <input
                      aria-label="Note"
                      className={`${inputClass} col-span-2`}
                      placeholder={row.off ? 'Rest day' : 'Note, e.g. Dead by Daylight'}
                      value={row.note}
                      maxLength={40}
                      onChange={(e) => setRow(index, { note: e.target.value })}
                    />
                    <label className="flex items-center gap-2 text-xs text-[var(--color-fg-muted)]">
                      <Switch
                        checked={row.off}
                        onChange={(off) => setRow(index, { off })}
                        label={`${HOMEPAGE_DAY_LABELS[row.day]} is a rest day`}
                      />
                      Rest day
                    </label>
                    <button
                      type="button"
                      aria-label={`Remove ${HOMEPAGE_DAY_LABELS[row.day]} ${row.time}`}
                      onClick={() =>
                        update((prev) => ({
                          ...prev,
                          schedule: prev.schedule.filter((_, i) => i !== index),
                        }))
                      }
                      className="grid h-11 w-11 place-items-center justify-self-end rounded-md text-[var(--color-fg-subtle)] hover:text-[var(--color-danger)]"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
                {value.schedule.length === 0 && (
                  <p className="text-xs text-[var(--color-fg-muted)]">
                    No schedule: the homepage leaves the schedule section out.
                  </p>
                )}
                <button
                  type="button"
                  disabled={value.schedule.length >= HOMEPAGE_SCHEDULE_MAX}
                  onClick={() =>
                    update((prev) => ({
                      ...prev,
                      schedule: [
                        ...prev.schedule,
                        { day: 'sun', time: '20:00', off: false, note: '' },
                      ],
                    }))
                  }
                  className={buttonClass('secondary', 'sm', 'self-start')}
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden />
                  Add a stream
                </button>
              </div>
            </>,
          )}
          {section(
            'about',
            'About you',
            plural(count(value.facts), 'little tag'),
            User,
            <>
              <Field
                label="About me"
                hint="A short paragraph works best. Leave it blank to hide it."
              >
                <textarea
                  className={`${inputClass} resize-y`}
                  rows={5}
                  value={value.about}
                  onChange={(e) => set({ about: e.target.value })}
                />
              </Field>
              <div className="-mt-3 flex justify-end">
                <Counter value={value.about} max={HOMEPAGE_ABOUT_MAX} />
              </div>
              <LinesField
                label="A few things about you"
                hint="One per line, shown as little tags (8 at most, 48 characters each)."
                value={value.facts}
                onChange={(next) => setList('facts', next)}
              />
            </>,
          )}
          {section(
            'community',
            'Community and Discord',
            value.discord.name || value.communityName || 'Not set',
            MessageCircle,
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="What your community is called" hint="Like “Tadpoles”.">
                  <input
                    className={inputClass}
                    value={value.communityName}
                    maxLength={40}
                    onChange={(e) => set({ communityName: e.target.value })}
                  />
                </Field>
                <Field label="Discord server name">
                  <input
                    className={inputClass}
                    value={value.discord.name}
                    maxLength={60}
                    onChange={(e) => setDiscord({ name: e.target.value })}
                  />
                </Field>
              </div>
              <Field
                label="Discord invite link"
                hint="Use an invite that never expires. Blank hides the Discord card."
              >
                <input
                  type="url"
                  className={inputClass}
                  value={value.discord.invite}
                  placeholder="https://discord.gg/…"
                  onChange={(e) => setDiscord({ invite: e.target.value })}
                />
              </Field>
              <Problem message={discordInviteProblem(value.discord.invite)} />
              <Field label="About the server">
                <textarea
                  className={`${inputClass} resize-y`}
                  rows={2}
                  value={value.discord.blurb}
                  maxLength={300}
                  onChange={(e) => setDiscord({ blurb: e.target.value })}
                />
              </Field>
              <LinesField
                label="What’s in there"
                hint="One per line (6 at most)."
                value={value.discord.perks}
                onChange={(perks) => setDiscord({ perks })}
              />
            </>,
          )}
          {section(
            'rules',
            'Pond rules',
            plural(count(value.rules), 'rule'),
            ScrollText,
            <>
              <LinesField
                label="Pond rules"
                hint="One per line (12 at most). Blank hides the rules card."
                value={value.rules}
                onChange={(next) => setList('rules', next)}
                rows={7}
              />
              <Field label="Under the rules">
                <input
                  className={inputClass}
                  value={value.rulesNote}
                  maxLength={120}
                  onChange={(e) => set({ rulesNote: e.target.value })}
                />
              </Field>
            </>,
          )}
          {section(
            'clips',
            'Top clips',
            value.showClips ? 'Showing' : 'Hidden',
            Clapperboard,
            <>
              <ToggleRow
                title="Show top clips"
                description="Your most viewed Twitch clips. Hidden anyway until you have at least three."
                checked={value.showClips}
                onChange={(showClips) => set({ showClips })}
              />
            </>,
          )}
          {section(
            'links',
            'Links',
            linked.map((social) => social.label).join(', ') || 'Twitch and Discord only',
            Link2,
            <>
              <p className="text-xs text-[var(--color-fg-muted)]">
                Full links starting with https://. Blank ones aren’t shown. Twitch and Discord are
                always listed.
              </p>
              <div className="grid gap-4 sm:grid-cols-2">
                {HOMEPAGE_SOCIALS.map((social) => {
                  const current = value.socials[social.key];
                  return (
                    <div key={social.key} className="flex flex-col gap-1">
                      <Field label={social.label}>
                        <input
                          type="url"
                          className={inputClass}
                          value={current}
                          placeholder={social.example}
                          onChange={(e) =>
                            update((prev) => ({
                              ...prev,
                              socials: { ...prev.socials, [social.key]: e.target.value },
                            }))
                          }
                        />
                      </Field>
                      <Problem message={homepageUrlProblem(current, social.hosts)} />
                    </div>
                  );
                })}
              </div>
            </>,
          )}
          {section(
            'credits',
            'Credits',
            plural(count(value.credits), 'line'),
            Heart,
            <>
              <LinesField
                label="Credits"
                hint="Shown in the footer, one per line, like “Overlays by …”."
                value={value.credits}
                onChange={(next) => setList('credits', next)}
              />
            </>,
          )}
        </Card>

        <HomepagePreview
          value={value}
          name={config.channel || 'Your name'}
          address={url.replace(/^https?:\/\//, '').replace(/\/$/, '') || 'Your homepage'}
          section={open}
        />
      </div>

      <SaveDock>{bar}</SaveDock>
    </div>
  );
}
