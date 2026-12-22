'use client';

import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import {
  TWITCH_BLOCKED_TERMS_MAX,
  TWITCH_DEFAULT_LOOKALIKES,
  twitchChatConfigProblems,
  userRegexWarning,
  type TwitchBlockedTerm,
  type TwitchChatConfig,
  type TwitchFilterAction,
} from '@refx/shared';
import { Field, SaveDock, inputClass, monoInputClass } from '../ui/form';
import { EmptyState } from '../ui/empty-state';
import { buttonClass } from '../ui/button';
import { Switch } from '../ui/switch';
import { NumberInput, ToggleRow, newId, useSection } from './ui';
import './moderation.css';

/**
 * Why the bot will ignore a regex term (and which part to remove), or null
 * when it runs it. Reads the term the way the bot does.
 */
function termRegexWarning(term: TwitchBlockedTerm): string | null {
  const phrase = term.phrase.trim();
  if (!term.regex || !phrase) return null;
  const match = phrase.match(/^\/(.*)\/([a-z]*)$/s);
  const source = match?.[1] ?? phrase;
  const flags = (match?.[2] ?? 'i').replace(/[gy]/g, '');
  return userRegexWarning(source, flags.includes('u') ? flags : `${flags}u`);
}

export function BlockedTermsEditor({
  guildId,
  config,
}: {
  guildId: string;
  config: TwitchChatConfig;
}) {
  const { value, update, bar } = useSection(
    guildId,
    'blockedTerms',
    config.blockedTerms,
    (next) => twitchChatConfigProblems({ ...config, blockedTerms: next })[0] ?? null,
    (next) => ({ ...next, terms: next.terms.filter((t) => t.phrase.trim()) }),
  );
  const patchTerm = (id: string, change: Partial<TwitchBlockedTerm>) =>
    update((prev) => ({
      ...prev,
      terms: prev.terms.map((t) => (t.id === id ? { ...t, ...change } : t)),
    }));

  // The new row is at the bottom, away from the button: the cursor takes you there.
  const [added, setAdded] = useState<string | null>(null);
  const addTerm = () => {
    const id = newId('term');
    setAdded(id);
    update((prev) => ({
      ...prev,
      terms: [
        ...prev.terms,
        {
          id,
          phrase: '',
          regex: false,
          action: 'timeout',
          timeoutSeconds: 600,
          reason: '',
          enabled: true,
        },
      ],
    }));
  };

  return (
    <div className="pg-terms">
      <section className="n-card">
        <div className="n-card-h">
          <h2 className="n-h2">Terms</h2>
          <span className="n-hint">
            {value.terms.length} of {TWITCH_BLOCKED_TERMS_MAX}
          </span>
          {value.terms.length < TWITCH_BLOCKED_TERMS_MAX && (
            <button type="button" onClick={addTerm} className={buttonClass('primary', 'md')}>
              <Plus className="h-4 w-4" aria-hidden /> Add term
            </button>
          )}
        </div>
        {value.terms.length === 0 && <EmptyState compact art="pad" title="No blocked terms yet" />}
        <div className="term-list">
          {value.terms.map((term) => {
            const regexWarning = termRegexWarning(term);
            return (
              <div key={term.id} data-in="rise" className={`term ${term.enabled ? '' : 'is-off'}`}>
                <input
                  className={`${monoInputClass} t-phrase`}
                  aria-label="Blocked word or phrase"
                  autoFocus={term.id === added}
                  value={term.phrase}
                  placeholder={term.regex ? '/bad(word)?s?/' : 'bad phrase or bad*'}
                  onChange={(e) => patchTerm(term.id, { phrase: e.target.value })}
                />
                <label className="t-regex n-hint flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={term.regex}
                    onChange={(e) => patchTerm(term.id, { regex: e.target.checked })}
                  />
                  regex
                </label>
                <select
                  className={`${inputClass} t-act`}
                  aria-label="Action"
                  value={term.action}
                  onChange={(e) =>
                    patchTerm(term.id, { action: e.target.value as TwitchFilterAction })
                  }
                >
                  <option value="delete">Delete</option>
                  <option value="timeout">Time out</option>
                  <option value="ban">Ban</option>
                </select>
                {term.action === 'timeout' && (
                  <label className="t-sec n-unit">
                    <span className="sr">Timeout in seconds</span>
                    <NumberInput
                      value={term.timeoutSeconds}
                      min={1}
                      max={1_209_600}
                      onChange={(timeoutSeconds) => patchTerm(term.id, { timeoutSeconds })}
                    />
                    <span aria-hidden>s</span>
                  </label>
                )}
                <input
                  className={`${inputClass} t-why`}
                  aria-label="Reason (for logs)"
                  value={term.reason}
                  placeholder="Reason (for logs)"
                  maxLength={200}
                  onChange={(e) => patchTerm(term.id, { reason: e.target.value })}
                />
                <Switch
                  checked={term.enabled}
                  onChange={(enabled) => patchTerm(term.id, { enabled })}
                  label={`Term ${term.phrase}`}
                />
                <button
                  type="button"
                  aria-label="Remove term"
                  onClick={() =>
                    update((prev) => ({
                      ...prev,
                      terms: prev.terms.filter((t) => t.id !== term.id),
                    }))
                  }
                  className="t-del n-btn n-btn-ghost n-btn-icon"
                >
                  <Trash2 className="h-4 w-4" aria-hidden />
                </button>
                {regexWarning && <p className="warn">{regexWarning}</p>}
              </div>
            );
          })}
        </div>
      </section>

      <div className="n-card looks">
        <div>
          <ToggleRow
            title="Match lookalikes"
            description={`Swap ${Object.entries(TWITCH_DEFAULT_LOOKALIKES)
              .slice(0, 6)
              .map(([from, to]) => `${from}→${to}`)
              .join(' ')}… and accents before matching, and ignore spaces, dots and dashes.`}
            checked={value.lookalikes}
            onChange={(lookalikes) => update((prev) => ({ ...prev, lookalikes }))}
          />
          {value.lookalikes && (
            <Field label="Extra lookalikes" hint="One per line, like ß=b or ¡=i.">
              <textarea
                className={`${monoInputClass} resize-y`}
                rows={3}
                value={value.extraLookalikes}
                onChange={(e) => update((prev) => ({ ...prev, extraLookalikes: e.target.value }))}
              />
            </Field>
          )}
        </div>
        <Field label="Message in chat after acting" hint="Blank says nothing. $(user) works.">
          <input
            className={inputClass}
            value={value.message}
            maxLength={200}
            onChange={(e) => update((prev) => ({ ...prev, message: e.target.value }))}
          />
        </Field>
      </div>
      <SaveDock>{bar}</SaveDock>
    </div>
  );
}
