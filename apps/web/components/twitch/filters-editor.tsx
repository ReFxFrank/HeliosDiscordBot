'use client';

import { useRef, useState } from 'react';
import {
  AtSign,
  CaseUpper,
  Copy,
  Ghost,
  Link2,
  MoveVertical,
  Repeat,
  Ruler,
  Smile,
  Asterisk,
  Type,
  WholeWord,
  type LucideIcon,
} from 'lucide-react';
import {
  TWITCH_FILTERS,
  type TwitchChatConfig,
  type TwitchFilterKey,
  type TwitchFilters,
  twitchChatConfigSchema,
} from '@refx/shared';
import { Field, SaveDock, inputClass } from '../ui/form';
import { Switch } from '../ui/switch';
import { TokenListInput } from '../ui/token-list-input';
import { NumberInput, ToggleRow, useSection } from './ui';
import { Segmented } from './shelf';
import './moderation.css';

/** Each filter's own number settings: [field, label, min, max]. */
const NUMBERS: Partial<Record<TwitchFilterKey, [string, string, number, number][]>> = {
  caps: [
    ['minLength', 'Only check messages with at least this many letters', 5, 500],
    ['maxPercent', 'Act at this % capitals or more', 10, 100],
  ],
  symbols: [
    ['maxCount', 'Act at more than this many symbols', 1, 500],
    ['minLength', 'Or, for messages at least this long…', 5, 500],
    ['maxPercent', '…at this % symbols or more', 10, 100],
  ],
  length: [['maxLength', 'Longest allowed (characters)', 20, 500]],
  height: [['maxLines', 'Most lines of chat a message may fill', 2, 30]],
  wordRepeat: [['maxRepeats', 'Act when one word/emote appears this many times', 2, 100]],
  repeat: [['count', 'Act on the Nth copy within 60 seconds', 2, 10]],
  emotes: [['maxEmotes', 'Most emotes allowed', 1, 200]],
  mentions: [['maxMentions', 'Most @mentions allowed', 1, 50]],
  longWord: [['maxLength', 'Longest allowed word (characters)', 10, 500]],
  unicode: [
    ['minLength', 'Only check messages at least this long', 3, 500],
    ['maxPercent', 'Act at this % fancy characters or more', 10, 100],
  ],
};

const ICONS: Partial<Record<TwitchFilterKey, LucideIcon>> = {
  links: Link2,
  caps: CaseUpper,
  symbols: Asterisk,
  length: Ruler,
  height: MoveVertical,
  wordRepeat: Repeat,
  repeat: Copy,
  emotes: Smile,
  zalgo: Ghost,
  mentions: AtSign,
  longWord: WholeWord,
  unicode: Type,
};

const ACTIONS = [
  ['delete', 'Delete'],
  ['timeout', 'Time out'],
  ['ban', 'Ban'],
] as const;

export function FiltersEditor({ guildId, config }: { guildId: string; config: TwitchChatConfig }) {
  // Only one filter's settings show, so a problem has to name its filter and open it.
  const problem = (next: TwitchFilters): string | null => {
    const parsed = twitchChatConfigSchema.safeParse({ ...config, filters: next });
    const issue = parsed.success
      ? undefined
      : parsed.error.issues.find((i) => i.path[0] === 'filters');
    if (!issue) return null;
    const bad = TWITCH_FILTERS.find((f) => f.key === issue.path[1]);
    if (bad) pick(bad.key);
    return bad ? `${bad.title}: ${issue.message}` : issue.message;
  };
  const { value: filters, update, bar } = useSection(guildId, 'filters', config.filters, problem);
  const patch = (key: TwitchFilterKey, change: Record<string, unknown>) =>
    update((prev) => ({ ...prev, [key]: { ...prev[key], ...change } }) as TwitchFilters);

  const [picked, setPicked] = useState<TwitchFilterKey>(
    () => (TWITCH_FILTERS.find((f) => filters[f.key].enabled) ?? TWITCH_FILTERS[0]!).key,
  );
  const panel = useRef<HTMLElement>(null);
  const pick = (key: TwitchFilterKey) => {
    setPicked(key);
    // On a phone the settings sit below all twelve filters.
    if (window.matchMedia('(max-width: 900px)').matches) {
      requestAnimationFrame(() => panel.current?.scrollIntoView({ block: 'start' }));
    }
  };

  const info = TWITCH_FILTERS.find((f) => f.key === picked)!;
  const filter = filters[picked] as TwitchFilters[TwitchFilterKey] & Record<string, unknown>;
  const on = TWITCH_FILTERS.filter((f) => filters[f.key].enabled).length;

  return (
    <div className="pg-filters">
      <p className="n-hint" role="status">
        {on} of {TWITCH_FILTERS.length} filters on
      </p>
      <div className="mesh">
        <ul className="strands">
          {TWITCH_FILTERS.map(({ key, title, desc }) => {
            const Icon = ICONS[key] ?? Asterisk;
            const enabled = filters[key].enabled;
            return (
              <li
                key={key}
                data-in="rise"
                className={`n-card strand ${key === picked ? 'sel' : ''} ${enabled ? '' : 'is-off'}`}
              >
                <button
                  type="button"
                  className="strand-go"
                  aria-pressed={key === picked}
                  onClick={() => pick(key)}
                >
                  <span className="knot" aria-hidden>
                    <Icon className="i" />
                  </span>
                  <span>
                    <b>{title}</b>
                    <small>{desc}</small>
                  </span>
                </button>
                <Switch
                  checked={enabled}
                  onChange={(next) => {
                    patch(key, { enabled: next });
                    if (next) setPicked(key);
                  }}
                  label={`${title} filter`}
                />
              </li>
            );
          })}
        </ul>

        <section ref={panel} className="n-card tune" aria-label={`${info.title} settings`}>
          <div className="n-card-h">
            <div>
              <h2 className="n-h2">{info.title}</h2>
              <p className="n-hint">{info.desc}</p>
            </div>
          </div>
          <div key={picked} className="tune-in" data-in="fade">
            {!filter.enabled && (
              <p className="n-hint">This filter is off. Flip its switch to use these.</p>
            )}
            {NUMBERS[picked]?.map(([field, label, min, max]) => {
              const n = filter[field] as number;
              const full = Number.isFinite(n) ? ((n - min) / (max - min)) * 100 : 0;
              return (
                <div key={field} className="nbox">
                  <span aria-hidden>{label}</span>
                  <input
                    type="range"
                    className="n-range"
                    aria-label={label}
                    min={min}
                    max={max}
                    value={Number.isFinite(n) ? n : min}
                    style={{ '--v': `${Math.min(100, Math.max(0, full))}%` } as React.CSSProperties}
                    onChange={(e) => patch(picked, { [field]: Number(e.target.value) })}
                  />
                  <label>
                    <span className="sr">{label}</span>
                    <NumberInput
                      value={n}
                      min={min}
                      max={max}
                      onChange={(next) => patch(picked, { [field]: next })}
                    />
                  </label>
                </div>
              );
            })}
            {picked === 'links' && (
              <>
                <Field
                  label="Allowed sites"
                  hint="Comma-separated, e.g. twitch.tv, youtube.com, clips.twitch.tv. Subdomains count."
                >
                  <TokenListInput
                    value={filters.links.allowed}
                    onChange={(allowed) => patch('links', { allowed })}
                    placeholder="twitch.tv, youtube.com"
                    maxItems={100}
                  />
                </Field>
                <ToggleRow
                  title="Subscribers may post links"
                  checked={filters.links.allowSubscribers}
                  onChange={(allowSubscribers) => patch('links', { allowSubscribers })}
                />
              </>
            )}
            <Segmented
              label={filters.escalation.enabled ? 'Action (after the warning)' : 'Action'}
              value={filter.action}
              options={ACTIONS}
              onChange={(action) => patch(picked, { action })}
            />
            {filter.action === 'timeout' && (
              <Field label="Timeout (seconds)">
                <NumberInput
                  value={filter.timeoutSeconds}
                  min={1}
                  max={1_209_600}
                  onChange={(timeoutSeconds) => patch(picked, { timeoutSeconds })}
                />
              </Field>
            )}
            <Field
              label="Message in chat"
              hint="Blank says nothing. $(user) works. Warnings get “[warning]” added."
            >
              <input
                className={inputClass}
                value={filter.message}
                maxLength={200}
                onChange={(e) => patch(picked, { message: e.target.value })}
              />
            </Field>
          </div>
        </section>
      </div>

      <div className="n-card rules">
        <div>
          <Field label="Never filter" hint="Mods and the broadcaster are never filtered.">
            <select
              className={inputClass}
              value={filters.exempt}
              onChange={(e) =>
                update((prev) => ({ ...prev, exempt: e.target.value as TwitchFilters['exempt'] }))
              }
            >
              <option value="subscriber">Subscribers, VIPs and mods</option>
              <option value="vip">VIPs and mods</option>
              <option value="moderator">Mods only</option>
            </select>
          </Field>
        </div>
        <div>
          <ToggleRow
            title="Warn first"
            description="A first offence only gets a [warning]; repeat offences within the window get the filter’s action."
            checked={filters.escalation.enabled}
            onChange={(enabled) =>
              update((prev) => ({ ...prev, escalation: { ...prev.escalation, enabled } }))
            }
          />
          {filters.escalation.enabled && (
            <div className="pair">
              <Field label="Window (minutes)">
                <NumberInput
                  value={filters.escalation.windowMinutes}
                  min={1}
                  max={1440}
                  onChange={(windowMinutes) =>
                    update((prev) => ({
                      ...prev,
                      escalation: { ...prev.escalation, windowMinutes },
                    }))
                  }
                />
              </Field>
              <Field label="Warning timeout (s)" hint="0 = just delete.">
                <NumberInput
                  value={filters.escalation.warningTimeout}
                  min={0}
                  max={600}
                  onChange={(warningTimeout) =>
                    update((prev) => ({
                      ...prev,
                      escalation: { ...prev.escalation, warningTimeout },
                    }))
                  }
                />
              </Field>
            </div>
          )}
        </div>
      </div>
      <SaveDock>{bar}</SaveDock>
    </div>
  );
}
