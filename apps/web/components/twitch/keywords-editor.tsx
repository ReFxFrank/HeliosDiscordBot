'use client';

import { useState } from 'react';
import { Plus, X } from 'lucide-react';
import {
  TWITCH_KEYWORDS_MAX,
  TWITCH_RESPONSE_TYPES,
  TWITCH_RESPONSE_TYPE_LABELS,
  twitchChatConfigProblems,
  userRegexWarning,
  type TwitchChatConfig,
  type TwitchKeyword,
} from '@refx/shared';
import { Field, inputClass } from '../ui/form';
import { NumberInput, PermissionSelect, TemplateInput, ToggleRow, newId, useSection } from './ui';
import { Segmented, Shelf } from './shelf';
import { EmptyState } from '../ui/empty-state';
import { buttonClass } from '../ui/button';

/**
 * Why the bot will ignore a `regex:` phrase (and which part to remove), or
 * null when it runs it (or isn't a regex). Reads the flags the way the bot
 * does.
 */
function phraseRegexWarning(raw: string): string | null {
  let rest = raw.trim();
  const flags = new Set<string>();
  for (;;) {
    const match = rest.match(/^(regex|sensitive|negative):/i);
    if (!match?.[1]) break;
    flags.add(match[1].toLowerCase());
    rest = rest.slice(match[0].length);
  }
  if (!flags.has('regex') || !rest) return null;
  return userRegexWarning(rest, flags.has('sensitive') ? 'u' : 'iu');
}

function blankKeyword(index: number): TwitchKeyword {
  return {
    id: newId('kw'),
    name: `Keyword ${index}`,
    groups: [['']],
    target: 'message',
    response: '',
    responseType: 'reply',
    permission: 'everyone',
    cooldown: 30,
    userCooldown: 60,
    whenLive: true,
    whenOffline: true,
    enabled: true,
  };
}

export function KeywordsEditor({ guildId, config }: { guildId: string; config: TwitchChatConfig }) {
  const {
    value: keywords,
    update,
    bar,
  } = useSection(
    guildId,
    'keywords',
    config.keywords,
    (next) => twitchChatConfigProblems({ ...config, keywords: next })[0] ?? null,
    (next) =>
      next.map((k) => ({
        ...k,
        groups: k.groups
          .map((g) => g.map((p) => p.trim()).filter(Boolean))
          .filter((g) => g.length > 0),
      })),
  );
  const [open, setOpen] = useState<string | null>(null);
  const patch = (id: string, change: Partial<TwitchKeyword>) =>
    update((list) => list.map((k) => (k.id === id ? { ...k, ...change } : k)));

  const keyword = keywords.find((k) => k.id === open) ?? keywords[0];
  const row = (k: TwitchKeyword) => ({
    id: k.id,
    title: k.name || 'Keyword',
    subtitle: k.groups
      .map((g) => g.filter(Boolean).join(' + '))
      .filter(Boolean)
      .join(' | '),
    enabled: k.enabled,
  });

  return (
    <div className="flex flex-col gap-4">
      <Shelf
        items={keywords.map(row)}
        selected={keyword && row(keyword)}
        onSelect={setOpen}
        onEnabled={(id, enabled) => patch(id, { enabled })}
        onRemove={(id) => update((list) => list.filter((k) => k.id !== id))}
        top={
          <>
            {keywords.length < TWITCH_KEYWORDS_MAX && (
              <button
                type="button"
                onClick={() => {
                  const next = blankKeyword(keywords.length + 1);
                  update((list) => [...list, next]);
                  setOpen(next.id);
                }}
                className={buttonClass('primary', 'md')}
              >
                <Plus className="h-4 w-4" aria-hidden /> Add keyword
              </button>
            )}
            <span className="n-hint">
              {keywords.length} of {TWITCH_KEYWORDS_MAX}
            </span>
          </>
        }
        empty={
          <EmptyState
            title="No keywords yet"
            description="Add one and the bot answers when chat says the words."
          />
        }
      >
        {keyword && (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Name" hint="Only shown here.">
                <input
                  className={inputClass}
                  value={keyword.name}
                  maxLength={40}
                  onChange={(e) => patch(keyword.id, { name: e.target.value })}
                />
              </Field>
              <Field label="Look in">
                <select
                  className={inputClass}
                  value={keyword.target}
                  onChange={(e) =>
                    patch(keyword.id, { target: e.target.value as TwitchKeyword['target'] })
                  }
                >
                  <option value="message">The message</option>
                  <option value="username">The chatter’s username</option>
                  <option value="both">Both</option>
                </select>
              </Field>
            </div>
            <div className="flex flex-col gap-2">
              <p className="text-sm font-medium text-[var(--color-fg-secondary)]">Phrase groups</p>
              <p className="text-xs text-[var(--color-fg-muted)]">
                A group matches when <b>all</b> its phrases are in the message; any matching group
                fires the keyword. Matching ignores case and spaces. Start a phrase with{' '}
                <code>regex:</code>, <code>sensitive:</code> or <code>negative:</code> (chainable).
              </p>
              {keyword.groups.map((group, gi) => (
                <div
                  key={gi}
                  className="flex flex-col gap-1.5 rounded-lg border border-[var(--color-line)] p-2.5"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-[var(--color-fg-muted)]">
                      Group {gi + 1} — one phrase per line
                    </span>
                    {keyword.groups.length > 1 && (
                      <button
                        type="button"
                        aria-label="Remove group"
                        onClick={() =>
                          patch(keyword.id, { groups: keyword.groups.filter((_, i) => i !== gi) })
                        }
                        className="n-btn n-btn-ghost n-btn-icon shrink-0"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                  <textarea
                    className={`${inputClass} font-mono`}
                    rows={Math.max(2, group.length)}
                    value={group.join('\n')}
                    placeholder={'discord\nlink'}
                    onChange={(e) =>
                      patch(keyword.id, {
                        groups: keyword.groups.map((g, i) =>
                          i === gi ? e.target.value.split('\n').slice(0, 10) : g,
                        ),
                      })
                    }
                  />
                  {group.map((phrase, pi) => {
                    const warning = phraseRegexWarning(phrase);
                    return warning ? (
                      <p key={pi} className="text-xs text-[var(--color-warning)]">
                        Line {pi + 1}: {warning}
                      </p>
                    ) : null;
                  })}
                </div>
              ))}
              {keyword.groups.length < 10 && (
                <button
                  type="button"
                  onClick={() => patch(keyword.id, { groups: [...keyword.groups, ['']] })}
                  className={buttonClass('secondary', 'sm', 'w-fit')}
                >
                  <Plus className="h-3.5 w-3.5" /> Add phrase group
                </button>
              )}
            </div>
            <Field label="Response">
              <TemplateInput
                value={keyword.response}
                onChange={(response) => patch(keyword.id, { response })}
              />
            </Field>
            <Segmented
              label="Response type"
              value={keyword.responseType}
              options={TWITCH_RESPONSE_TYPES.map(
                (t) => [t, TWITCH_RESPONSE_TYPE_LABELS[t].split(' (')[0]!] as const,
              )}
              hint={TWITCH_RESPONSE_TYPE_LABELS[keyword.responseType]}
              onChange={(responseType) => patch(keyword.id, { responseType })}
            />
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Who triggers it">
                <PermissionSelect
                  value={keyword.permission}
                  onChange={(permission) => patch(keyword.id, { permission })}
                />
              </Field>
              <Field label="Cooldown (s)">
                <NumberInput
                  value={keyword.cooldown}
                  min={0}
                  max={86_400}
                  onChange={(cooldown) => patch(keyword.id, { cooldown })}
                />
              </Field>
              <Field label="User cooldown (s)">
                <NumberInput
                  value={keyword.userCooldown}
                  min={0}
                  max={86_400}
                  onChange={(userCooldown) => patch(keyword.id, { userCooldown })}
                />
              </Field>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <ToggleRow
                title="Works while live"
                checked={keyword.whenLive}
                onChange={(whenLive) => patch(keyword.id, { whenLive })}
              />
              <ToggleRow
                title="Works while offline"
                checked={keyword.whenOffline}
                onChange={(whenOffline) => patch(keyword.id, { whenOffline })}
              />
            </div>
          </>
        )}
      </Shelf>
      {bar}
    </div>
  );
}
