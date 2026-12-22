'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Folder, Hash, Search, Volume2, X } from 'lucide-react';
import type { ChannelOption, RoleOption } from '../../lib/discord-guild';
import { TokenListInput } from './token-list-input';

export interface PickerOption {
  id: string;
  label: string;
  /** Role color (decimal RGB); 0 / undefined → default grey dot. */
  color?: number;
  /** Discord channel type → picks the channel icon. */
  channelType?: number;
}

const VOICE_TYPES = new Set([2, 13]);
const CATEGORY_TYPE = 4;
const DEFAULT_ROLE_COLOR = '#99aab5';

function colorHex(color?: number): string {
  if (!color) return DEFAULT_ROLE_COLOR;
  return `#${color.toString(16).padStart(6, '0')}`;
}

function OptionGlyph({ option }: { option: PickerOption }): React.ReactNode {
  if (option.channelType !== undefined) {
    if (VOICE_TYPES.has(option.channelType)) return <Volume2 className="h-3.5 w-3.5 text-[var(--color-fg-subtle)]" />;
    if (option.channelType === CATEGORY_TYPE) return <Folder className="h-3.5 w-3.5 text-[var(--color-fg-subtle)]" />;
    return <Hash className="h-3.5 w-3.5 text-[var(--color-fg-subtle)]" />;
  }
  return (
    <span
      className="h-2.5 w-2.5 shrink-0 rounded-full"
      style={{ backgroundColor: colorHex(option.color) }}
    />
  );
}

const triggerClass =
  'flex w-full items-center gap-2 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface-sunken)] px-3 py-2 text-sm text-[var(--color-fg)] outline-none transition-[border-color,box-shadow] hover:border-[var(--color-line-strong)] focus:border-[var(--color-accent)] focus:ring-3 focus:ring-[var(--color-accent-soft)]';

export function EntitySelect({
  options,
  selected,
  onChange,
  multiple = false,
  placeholder = 'Select…',
  kind = 'role',
}: {
  options: PickerOption[];
  selected: string[];
  onChange: (ids: string[]) => void;
  multiple?: boolean;
  placeholder?: string;
  kind?: 'role' | 'channel';
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  // The menu is portaled to <body> so it escapes the settings cards' stacking
  // contexts (their backdrop-filter would otherwise paint later cards on top of
  // an in-flow dropdown). `coords` anchors the fixed-position menu to the trigger.
  const [coords, setCoords] = useState<{ top: number; left: number; width: number } | null>(null);

  useEffect(() => {
    if (!open) return;
    function onDocClick(event: MouseEvent): void {
      const target = event.target as Node;
      if (containerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setOpen(false);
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

  // Keep the portaled menu pinned to the trigger while open (and on scroll/resize).
  useEffect(() => {
    if (!open) {
      setCoords(null);
      return;
    }
    function place(): void {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (rect) setCoords({ top: rect.bottom + 6, left: rect.left, width: rect.width });
    }
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [open]);

  const byId = useMemo(() => new Map(options.map((o) => [o.id, o])), [options]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? options.filter((o) => o.label.toLowerCase().includes(q)) : options;
  }, [options, query]);

  // Graceful fallback when the bot token isn't available, so the field still works.
  if (options.length === 0) {
    return (
      <TokenListInput
        className={`${triggerClass} font-mono`}
        value={selected}
        onChange={onChange}
        maxItems={multiple ? undefined : 1}
        placeholder={`${kind === 'role' ? 'Role' : 'Channel'} ID${multiple ? 's (comma-separated)' : ''}`}
      />
    );
  }

  function toggle(id: string): void {
    if (multiple) {
      onChange(selected.includes(id) ? selected.filter((s) => s !== id) : [...selected, id]);
    } else {
      onChange(selected[0] === id ? [] : [id]);
      setOpen(false);
    }
  }

  const selectedOptions = selected.map((id) => byId.get(id) ?? { id, label: id });
  const single = selectedOptions[0];

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        className={triggerClass}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="flex flex-1 flex-wrap items-center gap-1.5 text-left">
          {selectedOptions.length === 0 ? (
            <span className="text-[var(--color-fg-faint)]">{placeholder}</span>
          ) : multiple ? (
            selectedOptions.map((o) => (
              <span
                key={o.id}
                className="inline-flex items-center gap-1.5 rounded-md border border-[var(--color-line)] bg-[var(--color-surface-raised)] px-1.5 py-0.5 text-xs text-[var(--color-fg-secondary)]"
              >
                <OptionGlyph option={o} />
                <span className="max-w-[160px] truncate">{o.label}</span>
                <X
                  className="h-3 w-3 text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]"
                  onClick={(e) => {
                    e.stopPropagation();
                    onChange(selected.filter((s) => s !== o.id));
                  }}
                />
              </span>
            ))
          ) : single ? (
            <span className="inline-flex items-center gap-1.5">
              <OptionGlyph option={single} />
              {single.label}
            </span>
          ) : null}
        </span>
        <ChevronDown className="h-4 w-4 shrink-0 text-[var(--color-fg-subtle)]" />
      </button>

      {open &&
        coords &&
        createPortal(
          <div
            ref={menuRef}
            style={{ position: 'fixed', top: coords.top, left: coords.left, width: coords.width }}
            className="z-50 overflow-hidden rounded-lg border border-[var(--color-line)] bg-[var(--color-base-elevated)] shadow-[0_16px_40px_-16px_rgb(0_0_0/0.8)]"
          >
            <div className="flex items-center gap-2 border-b border-[var(--color-line-soft)] px-3 py-2">
              <Search className="h-4 w-4 text-[var(--color-fg-subtle)]" />
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={`Search ${kind === 'role' ? 'roles' : 'channels'}…`}
                className="w-full bg-transparent text-sm text-[var(--color-fg)] outline-none placeholder:text-[var(--color-fg-faint)]"
              />
            </div>
            <div className="max-h-60 overflow-y-auto p-1">
              {filtered.length === 0 ? (
                <p className="px-3 py-2 text-sm text-[var(--color-fg-muted)]">No matches.</p>
              ) : (
                filtered.map((option) => {
                  const isSelected = selected.includes(option.id);
                  return (
                    <button
                      type="button"
                      key={option.id}
                      onClick={() => toggle(option.id)}
                      className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-[var(--color-fg-secondary)] hover:bg-[var(--color-surface-raised)] hover:text-[var(--color-fg)]"
                    >
                      <OptionGlyph option={option} />
                      <span className="flex-1 truncate">{option.label}</span>
                      {isSelected && <Check className="h-4 w-4 text-[var(--color-accent)]" />}
                    </button>
                  );
                })
              )}
            </div>
          </div>,
          // Inside the page's own look when there is one, for its fonts.
          document.querySelector('.n-app') ?? document.body,
        )}
    </div>
  );
}

// ── Typed wrappers (map Discord entities → picker options) ───────────────────

const TEXT_CHANNEL_TYPES = [0, 5, 15];
const VOICE_CHANNEL_TYPES_ARR = [2, 13];
const CATEGORY_CHANNEL_TYPES_ARR = [4];

/** Role picker. Pass `selected` as an array (use `[value]` / `ids[0]` for single). */
export function RoleSelect({
  roles,
  selected,
  onChange,
  multiple = false,
  placeholder,
}: {
  roles: RoleOption[];
  selected: string[];
  onChange: (ids: string[]) => void;
  multiple?: boolean;
  placeholder?: string;
}) {
  return (
    <EntitySelect
      kind="role"
      multiple={multiple}
      placeholder={placeholder ?? (multiple ? 'Add roles…' : 'Select a role…')}
      options={roles.map((r) => ({ id: r.id, label: r.name, color: r.color }))}
      selected={selected}
      onChange={onChange}
    />
  );
}

/** Channel picker. `only` narrows to text, voice, or category channels. */
export function ChannelSelect({
  channels,
  selected,
  onChange,
  multiple = false,
  placeholder,
  only,
}: {
  channels: ChannelOption[];
  selected: string[];
  onChange: (ids: string[]) => void;
  multiple?: boolean;
  placeholder?: string;
  only?: 'text' | 'voice' | 'category';
}) {
  const list =
    only === 'text'
      ? channels.filter((c) => TEXT_CHANNEL_TYPES.includes(c.type))
      : only === 'voice'
        ? channels.filter((c) => VOICE_CHANNEL_TYPES_ARR.includes(c.type))
        : only === 'category'
          ? channels.filter((c) => CATEGORY_CHANNEL_TYPES_ARR.includes(c.type))
          : channels;
  return (
    <EntitySelect
      kind="channel"
      multiple={multiple}
      placeholder={placeholder ?? (multiple ? 'Add channels…' : 'Select a channel…')}
      options={list.map((c) => ({ id: c.id, label: c.name, channelType: c.type }))}
      selected={selected}
      onChange={onChange}
    />
  );
}
