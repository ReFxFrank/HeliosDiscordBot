'use client';

import { useEffect, useRef, useState, useTransition, type CSSProperties } from 'react';
import { useRouter } from 'next/navigation';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Minus,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import type { TwitchChatConfig } from '@refx/shared';
import {
  addToCounter,
  deleteCounter,
  deleteQuoteAction,
  saveCounter,
  saveQuote,
  setCounterResetEachStream,
} from '../../lib/twitch-chat-actions';
import { defaultCounterLabel } from '../../lib/counter-overlay';
import { Field, inputClass, monoInputClass } from '../ui/form';
import { useUnsavedGuard } from '../ui/unsaved';
import { Switch } from '../ui/switch';
import { PermissionSelect, useSection } from './ui';
import { OverlayLinkReset } from './overlay-link-field';
import { Segmented } from './shelf';
import { buttonClass } from '../ui/button';
import { EmptyState } from '../ui/empty-state';
import { Art } from '../pond/art';
import './data.css';

export interface QuoteItem {
  number: number;
  text: string;
  game: string | null;
  addedBy: string;
  createdAt: string;
}

/** Quotes on one spread of the scrapbook: four a side. */
const SPREAD = 8;

/** A clipping's paper, tape and tilt, by its number, so it looks the same every visit. */
const PAPERS = ['#fdeabf', '#fffaf0', '#e3eed3', '#f8ddd5'];
const TAPES = ['#c9b3e6', '#94bd78', '#e9a595', '#f2c766'];
const TILTS = ['-1.8deg', '1.2deg', '-0.8deg', '1.9deg', '-1.3deg'];
const clipStyle = (n: number) =>
  ({
    '--paper': PAPERS[n % PAPERS.length],
    '--tape': TAPES[(n * 3) % TAPES.length],
    '--r': TILTS[n % TILTS.length],
  }) as CSSProperties;

export function QuotesEditor({
  guildId,
  config,
  quotes,
}: {
  guildId: string;
  config: TwitchChatConfig;
  quotes: QuoteItem[];
}) {
  const { value: settings, update, bar } = useSection(guildId, 'quotes', config.quotes);
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  const [text, setText] = useState('');
  const [game, setGame] = useState('');
  const [search, setSearch] = useState('');
  const [turn, setTurn] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const written = quotes.find((quote) => quote.number === editing);
  useUnsavedGuard(
    editing !== null && (text !== (written?.text ?? '') || game !== (written?.game ?? '')),
  );
  /** The button that opened the writing desk gets the focus back. */
  const opener = useRef<HTMLElement | null>(null);

  const open = (quote?: QuoteItem) => {
    opener.current = document.activeElement as HTMLElement | null;
    setEditing(quote ? quote.number : 'new');
    setText(quote?.text ?? '');
    setGame(quote?.game ?? '');
    setError(null);
  };
  const close = () => {
    setEditing(null);
    opener.current?.focus();
  };
  const submit = () =>
    startTransition(async () => {
      const result = await saveQuote(guildId, {
        number: editing === 'new' || editing === null ? undefined : editing,
        text,
        game,
      });
      if (result.ok) {
        // A new quote is the newest, so turn to where it is.
        if (editing === 'new') {
          setSearch('');
          setTurn(0);
        }
        close();
      } else setError(result.error ?? 'Could not save.');
    });

  const shown = quotes.filter((q) => {
    const s = search.trim().toLowerCase();
    return !s || q.text.toLowerCase().includes(s) || String(q.number) === s.replace('#', '');
  });
  const spreads = Math.max(1, Math.ceil(shown.length / SPREAD));
  const at = Math.min(turn, spreads - 1);
  const here = shown.slice(at * SPREAD, (at + 1) * SPREAD);

  return (
    <div className="pg-quotes">
      <div className="book-h">
        <div className="mr-auto">
          <h2 className="n-h2">The scrapbook</h2>
          <p className="n-hint">
            {quotes.length} {quotes.length === 1 ? 'quote' : 'quotes'}, newest first
          </p>
        </div>
        <input
          className={inputClass}
          type="search"
          aria-label="Search quotes"
          placeholder="Search quotes"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setTurn(0);
          }}
        />
        <button type="button" onClick={() => open()} className={buttonClass('primary', 'md')}>
          <Plus className="h-4 w-4" aria-hidden /> Add quote
        </button>
      </div>

      {editing !== null && (
        <div key={editing} className="n-card write" data-in="rise">
          <div>
            <Field label={editing === 'new' ? 'New quote' : `Quote #${editing}`}>
              <textarea
                className={`${inputClass} resize-y`}
                autoFocus
                rows={3}
                maxLength={400}
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
            </Field>
            <Field label="Category" hint="Optional.">
              <input
                className={inputClass}
                value={game}
                onChange={(e) => setGame(e.target.value)}
              />
            </Field>
            {error && (
              <p role="alert" className="err">
                {error}
              </p>
            )}
            <div className="flex gap-2">
              <button
                type="button"
                disabled={pending}
                onClick={submit}
                className={buttonClass('primary', 'md')}
              >
                {pending ? 'Saving…' : 'Save'}
              </button>
              <button type="button" onClick={close} className={buttonClass('secondary', 'md')}>
                Cancel
              </button>
            </div>
          </div>
          <div className="desk" aria-hidden>
            <figure className="clip" style={clipStyle(editing === 'new' ? 0 : editing)}>
              <span className="tape" />
              <q>{text || '…'}</q>
              {game && <small>{game}</small>}
            </figure>
          </div>
        </div>
      )}

      {shown.length === 0 ? (
        <div className="n-card">
          <EmptyState
            compact
            title={quotes.length === 0 ? 'No quotes yet' : 'No quote matches that'}
            description={
              quotes.length === 0
                ? 'Add one here, or with !quote add in chat.'
                : 'Try another word or a number.'
            }
          />
        </div>
      ) : (
        <div className="book">
          <span className="book-frog" aria-hidden>
            <Art n="peek" wear="glasses" w={96} />
          </span>
          <div className="pages">
            {[0, 1].map((side) => (
              <div className="page" key={`${at}-${side}`}>
                {here.slice(side * (SPREAD / 2), (side + 1) * (SPREAD / 2)).map((quote) => (
                  <figure
                    className="clip"
                    data-in="pop"
                    key={quote.number}
                    style={clipStyle(quote.number)}
                  >
                    <span className="tape" aria-hidden />
                    <q>{quote.text}</q>
                    <small suppressHydrationWarning>
                      {[quote.game, quote.addedBy, new Date(quote.createdAt).toLocaleDateString()]
                        .filter(Boolean)
                        .join(' · ')}
                    </small>
                    <div className="clip-b">
                      <span className="no">#{quote.number}</span>
                      <span>
                        <button
                          type="button"
                          aria-label="Edit quote"
                          title={`Edit quote #${quote.number}`}
                          onClick={() => open(quote)}
                          className="ci"
                        >
                          <Pencil className="h-4 w-4" aria-hidden />
                        </button>
                        <button
                          type="button"
                          aria-label="Delete quote"
                          title={`Delete quote #${quote.number}`}
                          disabled={pending}
                          onClick={() => {
                            if (window.confirm(`Delete quote #${quote.number}?`)) {
                              startTransition(async () => {
                                await deleteQuoteAction(guildId, quote.number);
                              });
                            }
                          }}
                          className="ci"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden />
                        </button>
                      </span>
                    </div>
                  </figure>
                ))}
                <span className="folio" aria-hidden>
                  {at * 2 + side + 1}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="turns">
        {spreads > 1 && (
          <div>
            <button
              type="button"
              className={buttonClass('secondary', 'md')}
              aria-label="Earlier pages"
              aria-disabled={at === 0}
              onClick={() => setTurn(Math.max(0, at - 1))}
            >
              <ChevronLeft className="h-4 w-4" aria-hidden />
            </button>
            <span className="n-hint" role="status">
              Pages {at * 2 + 1} and {at * 2 + 2} of {spreads * 2}
            </span>
            <button
              type="button"
              className={buttonClass('secondary', 'md')}
              aria-label="Later pages"
              aria-disabled={at === spreads - 1}
              onClick={() => setTurn(Math.min(spreads - 1, at + 1))}
            >
              <ChevronRight className="h-4 w-4" aria-hidden />
            </button>
          </div>
        )}
        <p className="n-hint in-chat">
          In chat: <code>!quote</code> <code>!quote 12</code> <code>!quote frog</code>{' '}
          <code>!quote add</code>
        </p>
      </div>

      <div className="n-card who">
        <Field label="Who can add quotes" hint="Editing and deleting is mods only.">
          <PermissionSelect
            value={settings.addPermission}
            onChange={(addPermission) => update((prev) => ({ ...prev, addPermission }))}
          />
        </Field>
        {bar}
      </div>
    </div>
  );
}

export interface CounterItem {
  name: string;
  label: string;
  value: number;
  resetEachStream: boolean;
}

/** "cmd:!lurk" is a command's own use count; everything else goes by its name. */
const titleOf = (counter: CounterItem) =>
  counter.label.startsWith('cmd:') ? `uses of ${counter.label.slice(4)}` : counter.label;

/** A counter as drums of digits that roll to the new number. */
function Wheels({ value }: { value: number }) {
  const digits = String(Math.abs(value)).padStart(3, '0').split('');
  const first = digits.findIndex((d) => d !== '0');
  const lead = first < 0 ? digits.length - 1 : first;
  return (
    <span
      className="wheels"
      style={{ '--n': digits.length + (value < 0 ? 1 : 0) } as CSSProperties}
    >
      <span className="sr">{value}</span>
      {value < 0 && (
        <span className="wheel" aria-hidden>
          <span className="digit">-</span>
        </span>
      )}
      {digits.map((digit, i) => (
        // Keyed from the right, so the ones drum stays the ones drum as the number grows.
        <span key={digits.length - i} className={`wheel ${i < lead ? 'lead' : ''}`} aria-hidden>
          <span className="drum" style={{ translate: `0 ${Number(digit) * -10}%` }}>
            {Array.from({ length: 10 }, (_, d) => (
              <span key={d} className="digit">
                {d}
              </span>
            ))}
          </span>
        </span>
      ))}
    </span>
  );
}

const COLOURS = [
  ['ffffff', 'White'],
  ['f5c96a', 'Yellow'],
  ['a9cf8f', 'Green'],
  ['f4a6b4', 'Pink'],
  ['86c1f5', 'Blue'],
] as const;
const OUTLINES = [
  ['000000', 'Black'],
  ['4a2c24', 'Brown'],
  ['2e5a2c', 'Dark green'],
  ['ffffff', 'White'],
] as const;
const SIDES = [
  ['left', 'Left'],
  ['center', 'Middle'],
  ['right', 'Right'],
] as const;
/** The overlay's own defaults: only what differs goes into the link. */
const LOOK = { size: 64, color: 'ffffff', outline: '000000', align: 'left' as string };

function Dabs({
  label,
  colours,
  value,
  onChange,
}: {
  label: string;
  colours: readonly (readonly [string, string])[];
  value: string;
  onChange: (next: string) => void;
}) {
  return (
    <div className="n-field">
      <span className="n-label">{label}</span>
      <div className="dabs" role="group" aria-label={label}>
        {colours.map(([hex, name]) => (
          <button
            key={hex}
            type="button"
            className="dab"
            style={{ background: `#${hex}` }}
            aria-label={name}
            aria-pressed={value === hex}
            onClick={() => onChange(hex)}
          />
        ))}
      </div>
    </div>
  );
}

/**
 * The counter as OBS will draw it, with the look choices that travel in its
 * link, and the button that copies that link.
 */
function OnStream({
  counter,
  value,
  url,
  guildId,
}: {
  counter: CounterItem;
  value: number;
  url: string;
  guildId: string;
}) {
  const fallback = defaultCounterLabel(
    counter.label.startsWith('cmd:') ? counter.label.slice(4).replace(/^!+/, '') : counter.name,
  );
  const [words, setWords] = useState<Record<string, string>>({});
  const [look, setLook] = useState(LOOK);
  const [copied, setCopied] = useState(false);
  const label = words[counter.name] ?? fallback;

  const extra = [
    label !== fallback ? `&label=${encodeURIComponent(label)}` : '',
    ...(['size', 'color', 'outline', 'align'] as const).map((key) =>
      look[key] !== LOOK[key] ? `&${key}=${look[key]}` : '',
    ),
  ].join('');
  const link = `${url}?name=${encodeURIComponent(counter.name)}${extra}`;
  const stroke = Math.max(1, Math.round(look.size / 16));

  return (
    <div>
      <div className="line">
        <h3 className="n-h3">On your stream</h3>
        <span className="n-hint">
          {look.size > 72 ? 'Shown smaller here' : 'Shown at full size'}
        </span>
      </div>
      <div className="scene" style={{ justifyContent: look.align }} aria-hidden>
        <strong
          style={{
            fontSize: Math.min(look.size, 72),
            color: `#${look.color}`,
            WebkitTextStroke: `${Math.min(stroke, 5)}px #${look.outline}`,
          }}
        >
          {label} {value}
        </strong>
      </div>
      <Field label="Words before the number">
        <input
          className={inputClass}
          value={label}
          maxLength={60}
          onChange={(e) => setWords((w) => ({ ...w, [counter.name]: e.target.value }))}
        />
      </Field>
      <label className="n-field">
        <span className="n-label">Size: {look.size}</span>
        <input
          type="range"
          className="n-range"
          min={24}
          max={160}
          value={look.size}
          style={{ '--v': `${((look.size - 24) / 136) * 100}%` } as CSSProperties}
          onChange={(e) => setLook((l) => ({ ...l, size: Number(e.target.value) }))}
        />
      </label>
      <div className="look">
        <Dabs
          label="Colour"
          colours={COLOURS}
          value={look.color}
          onChange={(color) => setLook((l) => ({ ...l, color }))}
        />
        <Dabs
          label="Outline"
          colours={OUTLINES}
          value={look.outline}
          onChange={(outline) => setLook((l) => ({ ...l, outline }))}
        />
        <Segmented
          label="Side"
          value={look.align as (typeof SIDES)[number][0]}
          options={SIDES}
          onChange={(align) => setLook((l) => ({ ...l, align }))}
        />
      </div>
      <p className="n-hint">
        These choices go into the link, so copy it again after changing them.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          aria-label={`Copy the OBS overlay link for ${counter.name}`}
          onClick={() => {
            void navigator.clipboard.writeText(link).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            });
          }}
          className={buttonClass('primary', 'md')}
        >
          {copied ? (
            <Check className="h-4 w-4" aria-hidden />
          ) : (
            <Copy className="h-4 w-4" aria-hidden />
          )}
          {copied ? 'Copied' : 'Copy OBS link'}
        </button>
        {/* All counters share one key (the counter is picked by ?name=), so one reset covers them. */}
        <OverlayLinkReset guildId={guildId} purpose="counters" label="Reset counter links" />
      </div>
    </div>
  );
}

/** How often the counters page looks whether chat has counted. */
const COUNTERS_REFRESH_MS = 5000;

const UNREACHABLE = {
  ok: false,
  error: 'Couldn’t reach the dashboard. Try again in a moment.',
};

export function CountersEditor({
  guildId,
  counters,
  overlayUrl,
}: {
  guildId: string;
  counters: CounterItem[];
  /** The overlay link without ?name=; null when no link can be made. */
  overlayUrl: string | null;
}) {
  // What was typed or pressed, kept until the last save of it has answered.
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  /** Counts the changes to each draft, so an older save can't drop a newer one. */
  const edits = useRef<Record<string, number>>({});
  const [picked, setPicked] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  // Chat counts too: keep the numbers current.
  const router = useRouter();
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === 'visible') router.refresh();
    };
    const timer = setInterval(refresh, COUNTERS_REFRESH_MS);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [router]);

  const textOf = (c: CounterItem) => drafts[c.name] ?? String(c.value);
  const numberOf = (c: CounterItem) => Math.trunc(Number(textOf(c))) || 0;
  const draft = (c: CounterItem, text: string) => {
    edits.current[c.name] = (edits.current[c.name] ?? 0) + 1;
    setDrafts((d) => ({ ...d, [c.name]: text }));
  };

  const undraft = (name: string) =>
    setDrafts((d) => Object.fromEntries(Object.entries(d).filter(([key]) => key !== name)));

  const commit = (name: string, raw: string) => {
    // An emptied box isn't 0: go back to the saved number.
    if (!raw.trim()) {
      undraft(name);
      return;
    }
    const edit = edits.current[name];
    startTransition(async () => {
      const result = await saveCounter(guildId, name, Number(raw)).catch(() => UNREACHABLE);
      setError(result.ok ? null : (result.error ?? 'Could not save.'));
      if (result.ok && name === newName.trim().toLowerCase()) {
        setNewName('');
        setPicked(name);
      }
      // Show the saved number again, in the same paint as the refreshed page.
      startTransition(() => {
        if (edits.current[name] === edit) undraft(name);
      });
    });
  };
  /** The keys: added on the server, so a count from chat in between isn't lost. */
  const add = (c: CounterItem, delta: 1 | -1) => {
    draft(c, String(numberOf(c) + delta));
    const edit = edits.current[c.name];
    startTransition(async () => {
      const result = await addToCounter(guildId, c.name, delta).catch(() => UNREACHABLE);
      setError(result.ok ? null : (result.error ?? 'Could not save.'));
      startTransition(() => {
        if (edits.current[c.name] === edit) undraft(c.name);
      });
    });
  };
  const set = (c: CounterItem, next: number) => {
    draft(c, String(next));
    commit(c.name, String(next));
  };

  const named = counters.filter((c) => !c.name.startsWith('cmd:'));
  const commandCounts = counters.filter((c) => c.name.startsWith('cmd:'));
  const all = [...named, ...commandCounts];
  const counter = all.find((c) => c.name === picked) ?? all[0];
  const chatName = counter && !counter.name.startsWith('cmd:') ? counter.name : null;

  return (
    <div className="pg-counters">
      {error && (
        <p role="alert" className="err">
          {error}
        </p>
      )}
      <div className="shelf">
        {all.map((c) => (
          <div key={c.name} data-in="rise" className={`n-card count ${c === counter ? 'sel' : ''}`}>
            <button
              type="button"
              className="count-go"
              aria-pressed={c === counter}
              onClick={() => setPicked(c.name)}
            >
              <b>{titleOf(c)}</b>
              <Wheels value={numberOf(c)} />
            </button>
            <div className="keys">
              <button
                type="button"
                className="key key-pink"
                aria-label={`Take one from ${c.name}`}
                onClick={() => add(c, -1)}
              >
                <Minus className="h-5 w-5" aria-hidden />
              </button>
              <button
                type="button"
                className="key key-green"
                aria-label={`Add one to ${c.name}`}
                onClick={() => add(c, 1)}
              >
                <Plus className="h-5 w-5" aria-hidden />
              </button>
            </div>
          </div>
        ))}
        <form
          className="n-card newc"
          onSubmit={(e) => {
            e.preventDefault();
            const name = newName.trim().toLowerCase();
            if (pending || !name) return;
            // Adding one that exists would set it back to 0: show it instead.
            if (counters.some((c) => c.name === name)) {
              setPicked(name);
              setNewName('');
            } else commit(name, '0');
          }}
        >
          <Field label="New counter" hint="Letters, numbers, _ and -.">
            <input
              className={monoInputClass}
              value={newName}
              placeholder="deaths"
              onChange={(e) => setNewName(e.target.value)}
            />
          </Field>
          <button
            type="submit"
            disabled={pending || !newName.trim()}
            className={buttonClass('secondary', 'md')}
          >
            <Plus className="h-4 w-4" aria-hidden /> Add
          </button>
        </form>
      </div>

      {!counter ? (
        <div className="n-card">
          <EmptyState
            compact
            title="No counters yet"
            description="Use $(count deaths) in a command, or !count deaths +1."
          />
        </div>
      ) : (
        <div className={`n-card one ${overlayUrl ? '' : 'alone'}`}>
          <div>
            <div className="line">
              <h2 className="n-h2">{titleOf(counter)}</h2>
              <button
                type="button"
                aria-label={`Delete ${counter.name}`}
                disabled={pending}
                onClick={() => {
                  if (window.confirm(`Delete counter ${counter.name}?`)) {
                    startTransition(async () => {
                      await deleteCounter(guildId, counter.name);
                    });
                  }
                }}
                className={buttonClass('ghost', 'sm')}
              >
                <Trash2 className="h-4 w-4" aria-hidden /> Delete
              </button>
            </div>
            <div className="setter">
              <Field label="Set it to">
                <input
                  key={counter.name}
                  type="number"
                  className={inputClass}
                  value={textOf(counter)}
                  onChange={(e) => draft(counter, e.target.value)}
                  onBlur={(e) => {
                    if (e.target.value !== String(counter.value) || counter.name in drafts)
                      commit(counter.name, e.target.value);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commit(counter.name, e.currentTarget.value);
                  }}
                />
              </Field>
              <button
                type="button"
                onClick={() => {
                  if (window.confirm(`Set ${counter.name} back to 0?`)) set(counter, 0);
                }}
                className={buttonClass('secondary', 'md')}
              >
                <RotateCcw className="h-4 w-4" aria-hidden /> Back to 0
              </button>
            </div>
            <div className="line">
              <p>
                <b>Reset each stream</b>
                <span className="n-hint">Starts at 0 every time you go live.</span>
              </p>
              <Switch
                checked={counter.resetEachStream}
                label={`Reset ${counter.name} each stream`}
                onChange={(next) =>
                  startTransition(async () => {
                    const result = await setCounterResetEachStream(guildId, counter.name, next);
                    setError(result.ok ? null : (result.error ?? 'Could not save.'));
                  })
                }
              />
            </div>
            {chatName && (
              <dl className="says">
                {[
                  [`!count ${chatName}`, 'Says the number in chat'],
                  [`!count ${chatName} +1`, 'Or -1, =10, reset'],
                  [`$(count ${chatName})`, 'In a command: adds one and shows it'],
                  [`$(getcount ${chatName})`, 'In a command: just shows it'],
                ].map(([code, what]) => (
                  <div key={code}>
                    <dt>
                      <code>{code}</code>
                    </dt>
                    <dd className="n-hint">{what}</dd>
                  </div>
                ))}
              </dl>
            )}
          </div>
          {overlayUrl && (
            <OnStream
              counter={counter}
              value={numberOf(counter)}
              url={overlayUrl}
              guildId={guildId}
            />
          )}
        </div>
      )}

      {/* A leaked link must be resettable even when there is no counter to show. */}
      {(!counter || !overlayUrl) && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="n-hint">
            If a counter’s OBS link leaked, reset it. Every counter gets a new link.
          </span>
          <OverlayLinkReset guildId={guildId} purpose="counters" label="Reset counter links" />
        </div>
      )}
    </div>
  );
}
