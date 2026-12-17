'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { ChevronsUpDown, LayoutGrid } from 'lucide-react';
import { guildIconUrl, type ManageableGuild } from '../lib/discord';
import { useDashboardPath } from './dashboard-links';

function GuildIcon({
  id,
  icon,
  name,
  size,
  className,
}: {
  id: string;
  icon: string | null;
  name: string;
  size: number;
  className: string;
}) {
  const url = guildIconUrl(id, icon, size * 2);
  if (url) {
    return <img src={url} alt="" className={className} />;
  }
  return (
    <span
      className={`${className} flex items-center justify-center bg-[var(--color-surface-raised)] text-xs font-semibold text-[var(--color-fg-secondary)]`}
    >
      {name.slice(0, 2).toUpperCase()}
    </span>
  );
}

export function ServerSwitcher({
  currentId,
  current,
  guilds,
}: {
  currentId: string;
  current: { name: string; icon: string | null };
  guilds: ManageableGuild[];
}) {
  const [open, setOpen] = useState(false);
  const dash = useDashboardPath();
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onDocClick(event: MouseEvent): void {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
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

  // Other manageable guilds the user can switch to (exclude the current one).
  const others = useMemo(() => guilds.filter((g) => g.id !== currentId), [guilds, currentId]);

  return (
    <div ref={containerRef} className="relative w-full min-w-0">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        className="flex w-full min-w-0 items-center gap-2.5 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] py-1.5 pl-1.5 pr-2 text-left transition-colors hover:border-[var(--color-line-strong)] hover:bg-[var(--color-surface-raised)]"
      >
        <GuildIcon
          id={currentId}
          icon={current.icon}
          name={current.name}
          size={32}
          className="h-8 w-8 shrink-0 rounded-md"
        />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-semibold leading-tight text-[var(--color-fg)]">
            {current.name}
          </span>
          <span className="text-xs leading-tight text-[var(--color-fg-subtle)]">Server</span>
        </span>
        <ChevronsUpDown className="h-4 w-4 shrink-0 text-[var(--color-fg-subtle)]" />
      </button>

      {open && (
        <div className="absolute left-0 right-0 z-30 mt-1.5 min-w-60 overflow-hidden rounded-lg border border-[var(--color-line)] bg-[var(--color-base-elevated)] shadow-[0_16px_40px_-16px_rgb(0_0_0/0.8)]">
          {others.length > 0 && (
            <div className="max-h-72 overflow-y-auto p-1">
              {others.map((guild) => (
                <Link
                  key={guild.id}
                  href={dash(guild.id)}
                  onClick={() => setOpen(false)}
                  className="flex items-center gap-2.5 rounded-md px-2 py-1.5 text-sm text-[var(--color-fg-secondary)] transition-colors hover:bg-[var(--color-surface-raised)] hover:text-[var(--color-fg)]"
                >
                  <GuildIcon
                    id={guild.id}
                    icon={guild.icon}
                    name={guild.name}
                    size={24}
                    className="h-6 w-6 shrink-0 rounded-md"
                  />
                  <span className="min-w-0 truncate">{guild.name}</span>
                </Link>
              ))}
            </div>
          )}
          <div className="border-t border-[var(--color-line-soft)] p-1">
            <Link
              href="/servers"
              onClick={() => setOpen(false)}
              className="flex items-center gap-2.5 rounded-md px-2 py-1.5 text-sm font-medium text-[var(--color-fg-muted)] transition-colors hover:bg-[var(--color-surface-raised)] hover:text-[var(--color-fg)]"
            >
              <LayoutGrid className="h-4 w-4 shrink-0 text-[var(--color-fg-subtle)]" />
              All servers
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
