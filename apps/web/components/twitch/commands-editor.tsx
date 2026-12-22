'use client';

import { useState } from 'react';
import { Plus } from 'lucide-react';
import {
  TWITCH_COMMANDS_MAX,
  TWITCH_PERMISSION_LABELS,
  TWITCH_RESPONSE_TYPES,
  TWITCH_RESPONSE_TYPE_LABELS,
  twitchChatConfigProblems,
  type TwitchChatConfig,
  type TwitchCommand,
} from '@refx/shared';
import { Field, inputClass, monoInputClass } from '../ui/form';
import { buttonClass } from '../ui/button';
import { EmptyState } from '../ui/empty-state';
import { TokenListInput } from '../ui/token-list-input';
import {
  Badge,
  NumberInput,
  PermissionSelect,
  TemplateInput,
  ToggleRow,
  newId,
  useSection,
} from './ui';
import { Segmented, Shelf } from './shelf';

function blankCommand(): TwitchCommand {
  return {
    id: newId('cmd'),
    name: '',
    aliases: [],
    response: '',
    permission: 'everyone',
    responseType: 'say',
    cooldown: 5,
    userCooldown: 15,
    whenLive: true,
    whenOffline: true,
    hidden: false,
    whisperOnCooldown: false,
    expiresAt: null,
    expireAction: 'disable',
    enabled: true,
    createdBy: null,
  };
}

/** ISO ↔ the value a datetime-local input wants (local time). */
function toLocalInput(iso: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
}

export function CommandsEditor({ guildId, config }: { guildId: string; config: TwitchChatConfig }) {
  const {
    value: commands,
    update,
    bar,
  } = useSection(guildId, 'commands', config.commands, (next) => {
    const problems = twitchChatConfigProblems({ ...config, commands: next });
    return problems[0] ?? null;
  });
  const [open, setOpen] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  const patch = (id: string, change: Partial<TwitchCommand>) =>
    update((list) => list.map((c) => (c.id === id ? { ...c, ...change } : c)));

  const shown = commands.filter((c) => {
    const q = search.trim().toLowerCase().replace(/^!/, '');
    return (
      !q ||
      c.name.includes(q) ||
      c.aliases.some((a) => a.includes(q)) ||
      c.response.toLowerCase().includes(q)
    );
  });

  const command = commands.find((c) => c.id === open) ?? shown[0];
  const row = (c: TwitchCommand) => ({
    id: c.id,
    title: `!${c.name || '…'}`,
    subtitle: c.response,
    enabled: c.enabled,
    badge: (
      <>
        {c.permission !== 'everyone' && <Badge>{TWITCH_PERMISSION_LABELS[c.permission]}</Badge>}
        {c.hidden && <Badge>hidden</Badge>}
      </>
    ),
  });

  return (
    <div className="flex flex-col gap-4">
      <Shelf
        items={shown.map(row)}
        selected={command && row(command)}
        onSelect={setOpen}
        onEnabled={(id, enabled) => patch(id, { enabled })}
        onRemove={(id) => update((list) => list.filter((c) => c.id !== id))}
        heading={
          command && (
            <>
              <i>!</i>
              {command.name || '…'}
            </>
          )
        }
        top={
          <>
            {commands.length < TWITCH_COMMANDS_MAX && (
              <button
                type="button"
                onClick={() => {
                  const next = blankCommand();
                  update((list) => [next, ...list]);
                  setOpen(next.id);
                  setSearch('');
                }}
                className={buttonClass('primary', 'md')}
              >
                <Plus className="h-4 w-4" aria-hidden /> New command
              </button>
            )}
            <input
              className={inputClass}
              type="search"
              aria-label="Search commands"
              placeholder="Search commands"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <span className="n-hint">
              {commands.length} of {TWITCH_COMMANDS_MAX}
            </span>
          </>
        }
        foot={
          <>
            Mods can do this from chat too: <code>!addcmd</code> <code>!editcmd</code>{' '}
            <code>!delcmd</code> and <code>!cmd</code> (alias, cooldown, level), with options like{' '}
            <code>-ul=mod -cd=30 -type=reply</code>.
          </>
        }
        empty={
          commands.length === 0 ? (
            <EmptyState
              title="No commands yet"
              description="Make !discord, !socials, !schedule… here, or with !addcmd in chat."
            />
          ) : (
            <EmptyState title="No command matches that" description="Try another word." />
          )
        }
      >
        {command && (
          <>
            <Field label="Response">
              <TemplateInput
                value={command.response}
                onChange={(response) => patch(command.id, { response })}
                placeholder="Join the Discord: https://discord.gg/…"
                extraVariables="$(user) $(touser) $(count)"
              />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Command" hint="What chatters type, without the !">
                <input
                  className={monoInputClass}
                  value={command.name}
                  maxLength={31}
                  placeholder="discord"
                  onChange={(e) =>
                    patch(command.id, {
                      name: e.target.value.replace(/\s/g, '').replace(/^!+/, '').toLowerCase(),
                    })
                  }
                />
              </Field>
              <Field label="Aliases" hint="Other names for it, comma-separated.">
                <TokenListInput
                  value={command.aliases}
                  onChange={(aliases) => patch(command.id, { aliases })}
                  placeholder="dc, disc"
                  maxItems={10}
                />
              </Field>
            </div>
            <Segmented
              label="Response type"
              value={command.responseType}
              options={TWITCH_RESPONSE_TYPES.map(
                (t) => [t, TWITCH_RESPONSE_TYPE_LABELS[t].split(' (')[0]!] as const,
              )}
              hint={TWITCH_RESPONSE_TYPE_LABELS[command.responseType]}
              onChange={(responseType) => patch(command.id, { responseType })}
            />
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Who can use it">
                <PermissionSelect
                  value={command.permission}
                  onChange={(permission) => patch(command.id, { permission })}
                />
              </Field>
              <Field label="Cooldown (s)" hint="Whole chat. Mods skip it.">
                <NumberInput
                  value={command.cooldown}
                  min={0}
                  max={86_400}
                  onChange={(cooldown) => patch(command.id, { cooldown })}
                />
              </Field>
              <Field label="User cooldown (s)">
                <NumberInput
                  value={command.userCooldown}
                  min={0}
                  max={86_400}
                  onChange={(userCooldown) => patch(command.id, { userCooldown })}
                />
              </Field>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <ToggleRow
                title="Works while live"
                checked={command.whenLive}
                onChange={(whenLive) => patch(command.id, { whenLive })}
              />
              <ToggleRow
                title="Works while offline"
                checked={command.whenOffline}
                onChange={(whenOffline) => patch(command.id, { whenOffline })}
              />
              <ToggleRow
                title="Hidden from !commands"
                description="Still works when typed."
                checked={command.hidden}
                onChange={(hidden) => patch(command.id, { hidden })}
              />
              <ToggleRow
                title="Whisper during cooldown"
                description="Someone who hits the cooldown gets it privately."
                checked={command.whisperOnCooldown}
                onChange={(whisperOnCooldown) => patch(command.id, { whisperOnCooldown })}
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Expires" hint="Optional. Blank never expires.">
                <input
                  type="datetime-local"
                  className={inputClass}
                  value={toLocalInput(command.expiresAt)}
                  onChange={(e) =>
                    patch(command.id, {
                      expiresAt: e.target.value ? new Date(e.target.value).toISOString() : null,
                    })
                  }
                />
              </Field>
              <Field label="When it expires">
                <select
                  className={inputClass}
                  value={command.expireAction}
                  onChange={(e) =>
                    patch(command.id, {
                      expireAction: e.target.value as TwitchCommand['expireAction'],
                    })
                  }
                >
                  <option value="disable">Turn it off</option>
                  <option value="delete">Delete it</option>
                </select>
              </Field>
            </div>
            {command.createdBy && (
              <p className="text-xs text-[var(--color-fg-muted)]">
                Made in chat by {command.createdBy}.
              </p>
            )}
          </>
        )}
      </Shelf>
      {bar}
    </div>
  );
}
