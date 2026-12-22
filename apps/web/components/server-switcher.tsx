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
        aria-haspopup="true"
        aria-expanded={open}
        className="sb-server"
      >
        <GuildIcon
          id={currentId}
          icon={current.icon}
          name={current.name}
          size={34}
          className="h-[34px] w-[34px] shrink-0 rounded-[10px]"
        />
        <span className="x-grow">
          <b className="cut">{current.name}</b>
          <small>Server</small>
        </span>
        <ChevronsUpDown aria-hidden className="i" size={17} />
      </button>

      {open && (
        <div className="sb-menu-list" data-in="pop">
          {others.length > 0 && (
            <div>
              {others.map((guild) => (
                <Link
                  key={guild.id}
                  href={dash(guild.id)}
                  prefetch={false}
                  onClick={() => setOpen(false)}
                >
                  <GuildIcon
                    id={guild.id}
                    icon={guild.icon}
                    name={guild.name}
                    size={26}
                    className="h-[26px] w-[26px] shrink-0 rounded-lg"
                  />
                  <span className="cut">{guild.name}</span>
                </Link>
              ))}
            </div>
          )}
          <Link
            href="/servers"
            prefetch={false}
            onClick={() => setOpen(false)}
            className={others.length > 0 ? 'sb-menu-all' : undefined}
          >
            <LayoutGrid aria-hidden className="i" size={17} />
            All servers
          </Link>
        </div>
      )}
    </div>
  );
}
