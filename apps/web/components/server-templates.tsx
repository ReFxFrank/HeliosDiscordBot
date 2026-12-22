'use client';

import { useState, useTransition } from 'react';
import { Hash, Volume2, Sparkles } from 'lucide-react';
import { templateChannelCount, type ServerTemplate } from '@refx/shared';
import { applyServerTemplateAction } from '../lib/template-actions';
import { Card } from './ui/glass-card';
import { buttonClass } from './ui/button';
import './discord/setup.css';

const prettyModule = (module: string): string =>
  module
    .split('_')
    .map((word) => word.charAt(0) + word.slice(1).toLowerCase())
    .join(' ');

type CardState = { status: 'idle' | 'armed' | 'done' | 'error'; message?: string };

/** Pick a starter layout on the left, see what it would build on the right. */
export function ServerTemplates({
  guildId,
  templates,
}: {
  guildId: string;
  templates: ServerTemplate[];
}) {
  const [pending, startTransition] = useTransition();
  const [states, setStates] = useState<Record<string, CardState>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [picked, setPicked] = useState(templates[0]?.id ?? '');

  const setState = (id: string, state: CardState): void =>
    setStates((prev) => ({ ...prev, [id]: state }));

  const apply = (id: string): void => {
    setBusyId(id);
    startTransition(async () => {
      const result = await applyServerTemplateAction(guildId, id);
      setBusyId(null);
      setState(
        id,
        result.ok
          ? { status: 'done', message: 'Building in your server. Check Discord in a moment.' }
          : { status: 'error', message: result.error ?? 'Something went wrong.' },
      );
    });
  };

  const template = templates.find((t) => t.id === picked) ?? templates[0];
  if (!template) return null;
  const categories = template.categories.length;
  const channels = templateChannelCount(template) - categories;
  const state = states[template.id] ?? { status: 'idle' };
  const isBusy = pending && busyId === template.id;

  return (
    <Card className="pg-setup overflow-hidden">
      <div className="picks" role="group" aria-label="Starter layouts">
        {templates.map((t) => (
          <button
            key={t.id}
            type="button"
            className="pick"
            aria-pressed={t.id === template.id}
            onClick={() => setPicked(t.id)}
          >
            <b>
              <span aria-hidden>{t.emoji}</span> {t.name}
            </b>
            <small>{t.description}</small>
          </button>
        ))}
      </div>

      <div className="preview">
        <div className="server">
          <div className="server-h">
            <h2>{template.name}</h2>
            <span>
              {channels} channels, {categories} categories, {template.roles.length} roles
            </span>
          </div>
          {/* Keyed so the channels drop in again for each layout. */}
          <div className="tree" key={template.id}>
            {template.categories.map((category) => (
              <div key={category.name}>
                <h3>{category.name}</h3>
                <ul>
                  {category.channels.map((channel, i) => {
                    const Icon = channel.type === 'voice' ? Volume2 : Hash;
                    return (
                      <li key={channel.name} style={{ animationDelay: `${i * 35}ms` }}>
                        <Icon aria-hidden className="h-4 w-4 shrink-0" />
                        {channel.name}
                        {channel.type === 'voice' && <span className="sr-only"> (voice)</span>}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        </div>

        <ul className="roles" aria-label="Roles">
          {template.roles.map((role) => (
            <li key={role.name}>
              <i
                aria-hidden
                style={{
                  background: `#${(role.color ?? 0x99aab5).toString(16).padStart(6, '0')}`,
                }}
              />
              {role.name}
            </li>
          ))}
        </ul>
        <p className="n-hint">Also turns on {template.modules.map(prettyModule).join(', ')}.</p>

        <div className="flex flex-wrap items-center gap-3">
          {state.status === 'armed' ? (
            <>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => apply(template.id)}
                className={buttonClass('primary')}
              >
                <Sparkles aria-hidden className="h-4 w-4" />
                {isBusy ? 'Building…' : 'Confirm and build it'}
              </button>
              <button
                type="button"
                onClick={() => setState(template.id, { status: 'idle' })}
                className={buttonClass('ghost')}
              >
                Cancel
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={isBusy || state.status === 'done'}
              onClick={() => setState(template.id, { status: 'armed' })}
              className={buttonClass('secondary')}
            >
              Apply template
            </button>
          )}
          {state.message && (
            <span
              role="status"
              className={`text-sm ${state.status === 'error' ? 'text-[var(--color-danger)]' : 'text-[var(--color-success)]'}`}
            >
              {state.message}
            </span>
          )}
        </div>
      </div>
    </Card>
  );
}
