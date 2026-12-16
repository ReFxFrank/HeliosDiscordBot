'use client';

import { useMemo, useRef, useState } from 'react';
import { Check, Copy, Search, Shield } from 'lucide-react';
import type { PublicCommand, PublicSection } from '../../../lib/twitch-public-commands';

const ALL = 'all';

function matches(command: PublicCommand, needle: string): boolean {
  if (!needle) return true;
  const haystack = [
    command.name,
    ...command.aliases,
    ...command.parts.map((p) => (p.kind === 'text' ? p.text : p.label)),
  ]
    .join(' ')
    .toLowerCase();
  return haystack.includes(needle);
}

function CopyName({ name }: { name: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copy = () => {
    void navigator.clipboard
      ?.writeText(`!${name}`)
      .then(() => {
        setCopied(true);
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => setCopied(false), 1400);
      })
      .catch(() => undefined);
  };
  return (
    <button type="button" className="tcmd-name" onClick={copy} title={`Copy !${name}`}>
      <span>!{name}</span>
      {copied ? (
        <Check aria-hidden className="tcmd-copy-icon tcmd-copied" />
      ) : (
        <Copy aria-hidden className="tcmd-copy-icon" />
      )}
      <span className="sr-only" aria-live="polite">
        {copied ? 'Copied' : ''}
      </span>
    </button>
  );
}

/** http(s) addresses only; trailing punctuation stays outside the link. */
const URL_PATTERN = /(https?:\/\/[^\s<>"']+[^\s<>"'.,!?;:)\]])/g;

/** Plain text with its web addresses as links (new tab), like chat shows them. */
function LinkedText({ text }: { text: string }) {
  const pieces = text.split(URL_PATTERN);
  return (
    <span>
      {pieces.map((piece, i) =>
        i % 2 === 1 ? (
          <a key={i} href={piece} target="_blank" rel="noopener noreferrer nofollow ugc">
            {piece}
          </a>
        ) : (
          piece
        ),
      )}
    </span>
  );
}

function CommandRow({ command }: { command: PublicCommand }) {
  return (
    <li className="tcmd-row">
      <div className="tcmd-head">
        <CopyName name={command.name} />
        {command.usage && <span className="tcmd-usage">{command.usage}</span>}
        {command.permission && (
          <span className={`tcmd-badge${command.staff ? ' tcmd-badge-staff' : ''}`}>
            {command.staff && <Shield aria-hidden className="tcmd-badge-icon" />}
            {command.permission}
          </span>
        )}
      </div>
      <p className="tcmd-desc">
        {command.parts.map((part, i) =>
          part.kind === 'text' ? (
            <LinkedText key={i} text={part.text} />
          ) : (
            <span key={i} className="tcmd-var">
              {part.label}
            </span>
          ),
        )}
      </p>
      {(command.aliases.length > 0 || command.notes.length > 0) && (
        <p className="tcmd-meta">
          {command.aliases.length > 0 && (
            <span>Also {command.aliases.map((a) => `!${a}`).join(', ')}</span>
          )}
          {command.notes.map((note) => (
            <span key={note}>{note}</span>
          ))}
        </p>
      )}
    </li>
  );
}

/** Search, category tabs and the command lists of the public commands page. */
export function CommandsBrowser({ sections }: { sections: PublicSection[] }) {
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<string>(ALL);
  const needle = query.trim().toLowerCase().replace(/^!/, '');
  const total = sections.reduce((n, s) => n + s.commands.length, 0);

  const shown = useMemo(
    () =>
      sections
        .filter((s) => tab === ALL || s.id === tab)
        .map((s) => ({ ...s, commands: s.commands.filter((c) => matches(c, needle)) }))
        .filter((s) => s.commands.length > 0),
    [sections, tab, needle],
  );
  const count = shown.reduce((n, s) => n + s.commands.length, 0);

  return (
    <>
      <div className="tcmd-toolbar">
        <label className="tcmd-search">
          <Search aria-hidden className="tcmd-search-icon" />
          <span className="sr-only">Search commands</span>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Search ${total} commands…`}
            autoComplete="off"
            spellCheck={false}
          />
        </label>
        <nav className="tcmd-tabs" aria-label="Command categories">
          {[{ id: ALL, title: 'All' }, ...sections].map((s) => (
            <button
              key={s.id}
              type="button"
              className="tlb-tab"
              aria-current={tab === s.id ? 'page' : undefined}
              onClick={() => setTab(s.id)}
            >
              {s.title}
            </button>
          ))}
        </nav>
      </div>

      {shown.length === 0 ? (
        <div className="tlb-panel tlb-empty" role="status">
          No commands match “{query.trim()}”
          {tab !== ALL ? ' in this category' : ''}.
        </div>
      ) : (
        <>
          {needle && (
            <p className="tlb-count" aria-live="polite">
              {count} {count === 1 ? 'command' : 'commands'} found
            </p>
          )}
          {shown.map((section) => (
            <section
              key={section.id}
              className="tlb-panel tcmd-section"
              aria-labelledby={`tcmd-${section.id}`}
            >
              <h2 id={`tcmd-${section.id}`} className="tcmd-section-title">
                {section.title}
                <span className="tcmd-section-count">{section.commands.length}</span>
              </h2>
              <ul className="tcmd-list">
                {section.commands.map((command) => (
                  <CommandRow key={command.key} command={command} />
                ))}
              </ul>
            </section>
          ))}
        </>
      )}
    </>
  );
}
