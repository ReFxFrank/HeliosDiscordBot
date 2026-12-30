'use client';

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import Link from 'next/link';
import { ExternalLink, Moon, Search, X } from 'lucide-react';
import { useDashboardPath, useHomeGuildId } from '../dashboard-links';
import { Art } from '../pond/art';
import { BrandIcon } from '../pond/brand-icon';
import { findList, findPages } from './nav';
import { useDashStatus } from './status';
import { useDashPlace, type DashPlace } from './use-place';

const FIND = 'hopps-find';
/** Open the search from anywhere in the frame. */
export const openFind = () => window.dispatchEvent(new Event(FIND));

/** The bar over every dashboard page: find a page, how the stream is doing, and her site. */
export function Topbar({
  guildId,
  off,
  editor,
  site,
  preview,
}: {
  guildId: string;
  off: readonly string[];
  /** The video editor is for this person. */
  editor?: boolean;
  /** The public site, for the server that has one. */
  site: string | null;
  preview?: { mode?: DashPlace['side']; path?: string };
}) {
  const dash = useDashboardPath();
  const status = useDashStatus();
  const { side } = useDashPlace(preview);
  const [finding, setFinding] = useState(false);
  const back = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const open = () => {
      back.current = document.activeElement as HTMLElement | null;
      setFinding(true);
    };
    const key = (event: globalThis.KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        open();
      }
    };
    window.addEventListener(FIND, open);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener(FIND, open);
      window.removeEventListener('keydown', key);
    };
  }, []);
  const close = () => {
    setFinding(false);
    back.current?.focus({ preventScroll: true });
  };

  const lights = status?.chat
    ? [
        { name: 'Chat', on: status.chat.on, text: status.chat.on ? 'Chat' : 'Chat is off' },
        { name: 'OBS', ...status.obs },
        { name: 'VTube Studio', ...status.vts },
      ]
    : [];
  // While she is offline, OBS being closed is nothing to warn about.
  const wrong = lights.filter((light) => !light.on && (status?.live || light.name === 'Chat'));

  return (
    <header className="tb-wrap">
      <div className="tb">
        <button type="button" className="tb-find" onClick={openFind}>
          <Search aria-hidden className="i" size={17} />
          <span className="cut">Find a page</span>
          <span className="n-kbd" aria-hidden>
            Ctrl K
          </span>
        </button>
        {lights.length > 0 && (
          <>
            <Link
              className="tb-all"
              href={dash(guildId, '/twitch')}
              prefetch={false}
              data-ok={!wrong.length}
            >
              <BrandIcon n="lily" size={16} />
              {wrong.length === 0
                ? 'All good'
                : wrong.length === 1
                  ? wrong[0]?.text
                  : `${wrong.length} are off`}
            </Link>
            <ul className="tb-pads" aria-label="Connections">
              {lights.map((light) => (
                <li
                  key={light.name}
                  className="tb-pad"
                  data-ok={light.on ? 'true' : wrong.includes(light) ? 'false' : 'rest'}
                >
                  <BrandIcon n="lily" size={16} />
                  <span aria-hidden>
                    {light.on || wrong.includes(light) ? light.text : light.name}
                  </span>
                  <span className="sr">
                    {light.name}: {light.on ? 'connected' : 'not connected'}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
        {status?.chat && (
          <Link
            className="tb-live"
            href={dash(guildId, '/twitch')}
            prefetch={false}
            data-live={status.live}
          >
            {status.live ? (
              <>
                <span className="n-dot n-dot-live" />
                Live
                {status.liveSince && <Since at={status.liveSince} />}
              </>
            ) : (
              <>
                <Moon aria-hidden className="i" size={16} />
                Offline
              </>
            )}
          </Link>
        )}
        {site && (
          // A plain link: the homepage has its own Content-Security-Policy, which needs a full page load.
          <a className="n-btn n-btn-sm tb-view" href={site}>
            Your site
            <ExternalLink aria-hidden className="i" size={15} />
          </a>
        )}
      </div>
      {finding && <Find guildId={guildId} off={off} editor={editor} side={side} onClose={close} />}
    </header>
  );
}

function Since({ at }: { at: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const s = Math.max(0, Math.floor((now - at) / 1000));
  const two = (n: number) => String(n).padStart(2, '0');
  return (
    <span className="num">
      {Math.floor(s / 3600)}:{two(Math.floor(s / 60) % 60)}:{two(s % 60)}
    </span>
  );
}

function Find({
  guildId,
  off,
  editor,
  side,
  onClose,
}: {
  guildId: string;
  off: readonly string[];
  editor?: boolean;
  side: DashPlace['side'];
  onClose: () => void;
}) {
  const dash = useDashboardPath();
  const home = useHomeGuildId() === guildId;
  const [query, setQuery] = useState('');
  const [at, setAt] = useState(0);
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => box.current?.focus({ preventScroll: true }), []);

  const list = useMemo(() => findList(new Set(off), home, editor), [off, home, editor]);
  const hits = findPages(list, query, side);
  const keys = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (hits.length) {
        setAt((at + (event.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length);
      }
    } else if (event.key === 'Enter' && event.target === box.current) {
      event.preventDefault();
      // The link itself, so unsaved changes are asked about like any other press.
      document.getElementById(`tb-hit-${at}`)?.click();
    }
  };

  return (
    <div
      className="n-veil tb-veil"
      data-in="fade"
      role="dialog"
      aria-modal="true"
      aria-label="Find a page"
      onKeyDown={keys}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="tb-box" data-in="sheet">
        <Art n="peek" wear="glasses" w={92} />
        <div className="tb-q">
          <Search aria-hidden className="i" size={20} />
          <input
            ref={box}
            type="text"
            role="combobox"
            aria-expanded
            aria-controls="tb-hits"
            aria-activedescendant={hits[at] ? `tb-hit-${at}` : undefined}
            aria-label="Find a page"
            placeholder={
              side === 'twitch' ? 'Try “goal”, “voice” or “timer”' : 'Try “welcome” or “logs”'
            }
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setAt(0);
            }}
          />
          <button
            type="button"
            className="n-btn n-btn-ghost n-btn-icon"
            aria-label="Close"
            onClick={onClose}
          >
            <X aria-hidden className="i" size={19} />
          </button>
        </div>
        <div className="tb-hits" id="tb-hits" role="listbox" aria-label="Pages">
          {hits.map((hit, index) => {
            const Icon = hit.icon;
            return (
              <Link
                key={hit.path}
                id={`tb-hit-${index}`}
                role="option"
                aria-selected={index === at}
                className="tb-hit"
                href={dash(guildId, hit.path)}
                prefetch={false}
                onClick={onClose}
                onPointerMove={() => setAt(index)}
              >
                <span className="n-icon">
                  <Icon aria-hidden className="i" size={18} />
                </span>
                <span>{hit.label}</span>
                <span>
                  {hit.side === side ? hit.where : hit.side === 'discord' ? 'Discord' : 'Twitch'}
                </span>
              </Link>
            );
          })}
          {hits.length === 0 && (
            <p className="n-empty">
              <b>Nothing by that name</b>
              Try a shorter word.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
