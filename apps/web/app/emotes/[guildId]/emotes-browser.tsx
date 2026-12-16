'use client';

import { useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import type { EmoteGroup, EmoteSource, PublicEmote } from '../../../lib/twitch-emotes';

const SOURCES: { id: EmoteSource | 'all'; title: string }[] = [
  { id: 'all', title: 'All' },
  { id: 'twitch', title: 'Twitch' },
  { id: '7tv', title: '7TV' },
  { id: 'bttv', title: 'BTTV' },
  { id: 'ffz', title: 'FFZ' },
];

function EmoteTile({ emote }: { emote: PublicEmote }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copy = () => {
    void navigator.clipboard
      ?.writeText(emote.name)
      .then(() => {
        setCopied(true);
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => setCopied(false), 1200);
      })
      .catch(() => undefined);
  };
  return (
    <li>
      <button type="button" className="temo-tile" onClick={copy} title={`Copy ${emote.name}`}>
        <span className="temo-pic">
          <img src={emote.url} alt="" loading="lazy" decoding="async" />
        </span>
        <span className="temo-name">{copied ? 'Copied!' : emote.name}</span>
        <span className="sr-only" aria-live="polite">
          {copied ? `Copied ${emote.name}` : ''}
        </span>
      </button>
    </li>
  );
}

/** Search, source tabs and the emote grids of the public emotes page. */
export function EmotesBrowser({ groups }: { groups: EmoteGroup[] }) {
  const [query, setQuery] = useState('');
  const [source, setSource] = useState<EmoteSource | 'all'>('all');
  const needle = query.trim().toLowerCase();
  const total = groups.reduce((n, g) => n + g.emotes.length, 0);
  const sources = SOURCES.filter((s) => s.id === 'all' || groups.some((g) => g.source === s.id));

  const shown = useMemo(
    () =>
      groups
        .filter((g) => source === 'all' || g.source === source)
        .map((g) => ({
          ...g,
          emotes: needle ? g.emotes.filter((e) => e.name.toLowerCase().includes(needle)) : g.emotes,
        }))
        .filter((g) => g.emotes.length > 0),
    [groups, source, needle],
  );

  return (
    <>
      <div className="tcmd-toolbar">
        <label className="tcmd-search">
          <Search aria-hidden className="tcmd-search-icon" />
          <span className="sr-only">Search emotes</span>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Search ${total} emotes…`}
            autoComplete="off"
            spellCheck={false}
          />
        </label>
        {sources.length > 2 && (
          <nav className="tcmd-tabs" aria-label="Emote sources">
            {sources.map((s) => (
              <button
                key={s.id}
                type="button"
                className="tlb-tab"
                aria-current={source === s.id ? 'page' : undefined}
                onClick={() => setSource(s.id)}
              >
                {s.title}
              </button>
            ))}
          </nav>
        )}
      </div>

      {shown.length === 0 ? (
        <div className="tlb-panel tlb-empty" role="status">
          No emotes match “{query.trim()}”.
        </div>
      ) : (
        shown.map((group) => (
          <section
            key={group.id}
            className="tlb-panel tcmd-section"
            aria-labelledby={`temo-${group.id}`}
          >
            <h2 id={`temo-${group.id}`} className="tcmd-section-title">
              {group.title}
              <span className="tcmd-section-count">{group.emotes.length}</span>
            </h2>
            <p className="temo-note">{group.note}</p>
            <ul className="temo-grid">
              {group.emotes.map((emote) => (
                <EmoteTile key={`${group.id}:${emote.name}:${emote.url}`} emote={emote} />
              ))}
            </ul>
          </section>
        ))
      )}
    </>
  );
}
