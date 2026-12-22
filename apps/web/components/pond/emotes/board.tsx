'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Search } from 'lucide-react';
import type { EmoteGroup, EmoteSource, PublicEmote } from '../../../lib/twitch-emotes';
import { Art } from '../art';
import { BrandIcon } from '../brand-icon';
import { pond } from '../pond';
import { EmotePic, bigger } from './emote-pic';
import { Sticker } from './sticker';

const SOURCES: { id: EmoteSource | 'all'; title: string }[] = [
  { id: 'all', title: 'All' },
  { id: 'twitch', title: 'Twitch' },
  { id: '7tv', title: '7TV' },
  { id: 'bttv', title: 'BTTV' },
  { id: 'ffz', title: 'FFZ' },
];
/** Longer sheets simply change; gliding every sticker would stutter. */
const GLIDE_LIMIT = 60;
const CHAT_LIMIT = 10;
/** Emotes peeled one after another share a line, up to this many. */
const PER_LINE = 5;

const LOST = <Art n="frog" mood="wow" w={120} />;

type Bit = { id: number } & ({ text: string } | { emote: PublicEmote });
interface Line {
  id: number;
  peeled: boolean;
  bits: Bit[];
}

/** The emote lifts off its place and lands in the chat, at `to` on screen. Decoration only. */
function fly(
  flyer: HTMLImageElement,
  from: HTMLElement,
  to: { x: number; y: number },
  url: string,
) {
  const gsap = pond.gsap;
  const box = from.querySelector('.art-box');
  const peel = from.querySelector('.peel');
  const home = flyer.offsetParent;
  if (!gsap || pond.still() || !box || !peel || !home) return;
  const root = home.getBoundingClientRect();
  const a = box.getBoundingClientRect();
  const start = {
    x: a.left - root.left + a.width / 2 - 60,
    y: a.top - root.top + a.height / 2 - 60,
  };
  const end = { x: to.x - root.left - 60, y: to.y - root.top - 60 };

  flyer.src = url;
  gsap.killTweensOf([flyer, peel]);
  gsap
    .timeline()
    .set(flyer, {
      visibility: 'visible',
      x: start.x,
      y: start.y,
      scale: a.width / 120,
      rotation: -7,
    })
    .set(peel, { opacity: 0 })
    .to(flyer, { x: end.x, duration: 0.55, ease: 'power1.inOut' }, 0)
    .to(flyer, { y: Math.min(start.y, end.y) - 70, duration: 0.27, ease: 'power2.out' }, 0)
    .to(flyer, { y: end.y, duration: 0.28, ease: 'power2.in' }, 0.27)
    .to(flyer, { scale: 0.3, rotation: 14, duration: 0.55, ease: 'power2.in' }, 0)
    .set(flyer, { visibility: 'hidden' })
    // A new one is already under it.
    .fromTo(
      peel,
      { scale: 0.4, opacity: 0 },
      {
        scale: 1,
        opacity: 1,
        duration: 0.45,
        ease: 'back.out(2)',
        clearProps: 'transform,opacity',
      },
      0.6,
    );
}

/** Search, source tabs, the sticker sheet and the practice chat of the froggo emotes page. */
export function EmotesBoard({ groups }: { groups: EmoteGroup[] }) {
  const [query, setQuery] = useState('');
  const [source, setSource] = useState<EmoteSource | 'all'>('all');
  const [copied, setCopied] = useState<{ id: string; name: string } | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [typed, setTyped] = useState('');
  const [mini, setMini] = useState(false);

  const root = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const flyer = useRef<HTMLImageElement>(null);
  const talk = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const nextId = useRef(0);
  const uncopy = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const hide = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(
    () => () => {
      clearTimeout(uncopy.current);
      clearTimeout(hide.current);
    },
    [],
  );

  const total = useMemo(() => groups.reduce((n, g) => n + g.emotes.length, 0), [groups]);
  /** By the name typed in chat; the first listed wins, as on the sheet. */
  const byName = useMemo(() => {
    const map = new Map<string, PublicEmote>();
    for (const emote of groups.flatMap((g) => g.emotes)) {
      if (!map.has(emote.name)) map.set(emote.name, emote);
    }
    return map;
  }, [groups]);
  const sources = SOURCES.filter((s) => s.id === 'all' || groups.some((g) => g.source === s.id));

  const needle = query.trim().toLowerCase();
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
  const count = shown.reduce((n, g) => n + g.emotes.length, 0);

  const peel = useCallback((emote: PublicEmote, id: string, from: HTMLElement) => {
    void navigator.clipboard?.writeText(emote.name).then(
      () => {
        clearTimeout(uncopy.current);
        setCopied({ id, name: emote.name });
        uncopy.current = setTimeout(() => setCopied(null), 1400);
      },
      () => undefined,
    );

    const bit = { id: nextId.current++, emote };
    const line = nextId.current++;
    setLines((list) => {
      const last = list.at(-1);
      return last?.peeled && last.bits.length < PER_LINE
        ? [...list.slice(0, -1), { ...last, bits: [...last.bits, bit] }]
        : [...list, { id: line, peeled: true, bits: [bit] }].slice(-CHAT_LIMIT);
    });

    // On a phone the chat is far below: a small bar comes up for the emote to land in.
    const chat = talk.current?.getBoundingClientRect();
    const far =
      window.innerWidth <= 1080 &&
      !!chat &&
      (chat.top > window.innerHeight - 70 || chat.bottom < 70);
    clearTimeout(hide.current);
    setMini(far);
    if (far) hide.current = setTimeout(() => setMini(false), 4600);

    const dock = far ? root.current?.querySelector('.dock')?.getBoundingClientRect() : null;
    const to = dock
      ? { x: dock.left + dock.width / 2 + 70, y: dock.bottom - 29 }
      : chat && { x: chat.left + 90, y: chat.bottom - 28 };
    if (flyer.current && to) fly(flyer.current, from, to, bigger(emote.url));
  }, []);

  const send = (event: FormEvent) => {
    event.preventDefault();
    const words = typed.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) return input.current?.focus();
    const bits: Bit[] = [];
    for (const word of words) {
      const emote = byName.get(word);
      const before = bits.at(-1);
      if (emote) bits.push({ id: nextId.current++, emote });
      else if (before && 'text' in before) before.text += ` ${word}`;
      else bits.push({ id: nextId.current++, text: word });
    }
    const line = { id: nextId.current++, peeled: false, bits };
    setLines((list) => [...list, line].slice(-CHAT_LIMIT));
    setTyped('');
  };

  const pick = (id: EmoteSource | 'all') => {
    const size = groups
      .filter((g) => id === 'all' || g.source === id)
      .reduce((n, g) => n + g.emotes.length, 0);
    if (Math.max(size, count) > GLIDE_LIMIT) setSource(id);
    else pond.resort(root.current, '.stick', () => setSource(id));
  };

  const last = lines.at(-1);

  return (
    <div className="x-table" ref={root}>
      <div className="d-wrap desk">
        <section className="sheet" aria-label="The emotes">
          <Hang />
          <div className="bar">
            <div className="look">
              <Search aria-hidden className="i" size={22} />
              <input
                className="d-input"
                type="search"
                ref={search}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={`Search ${total} ${total === 1 ? 'emote' : 'emotes'}…`}
                aria-label="Search emotes"
                autoComplete="off"
                spellCheck={false}
              />
            </div>
            {sources.length > 2 && (
              <div className="d-tabs" role="group" aria-label="Emote sources">
                <span className="marker d-marker" data-marker="on" aria-hidden="true" />
                {sources.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className="d-tab"
                    aria-pressed={source === s.id}
                    onClick={() => pick(s.id)}
                  >
                    {s.title}
                  </button>
                ))}
              </div>
            )}
          </div>
          <p className="sr" role="status">
            {copied
              ? `Copied ${copied.name}`
              : needle && count > 0
                ? `${count} ${count === 1 ? 'emote' : 'emotes'} found`
                : ''}
          </p>
          {shown.map((group) => (
            <section key={group.id} className="band" aria-labelledby={`temo-${group.id}`}>
              <div className="b-say">
                <h2 id={`temo-${group.id}`}>{group.title}</h2>
                <p>{group.note}</p>
                <span className="d-chip d-chip-sage">
                  {group.emotes.length} {group.emotes.length === 1 ? 'emote' : 'emotes'}
                </span>
              </div>
              <div className={group.source === 'twitch' ? 'stickers' : 'stickers is-small'}>
                {group.emotes.map((emote, i) => {
                  const id = `${group.id}:${emote.name}:${emote.url}`;
                  return (
                    <Sticker
                      key={id}
                      id={id}
                      index={i}
                      emote={emote}
                      big={group.source === 'twitch'}
                      copied={copied?.id === id}
                      onPeel={peel}
                    />
                  );
                })}
              </div>
            </section>
          ))}
          {shown.length === 0 && (
            <div className="none" role="status">
              {LOST}
              <p>No emotes match “{query.trim()}”.</p>
              <button
                type="button"
                className="d-btn d-btn-paper d-btn-sm"
                onClick={() => {
                  setQuery('');
                  setSource('all');
                  // The button is about to go: keep the keyboard somewhere useful.
                  search.current?.focus();
                }}
              >
                Show all of them
              </button>
            </div>
          )}
        </section>

        <aside className="chat-side" aria-label="Try them in chat">
          <div className="chat on-dark">
            <div className="chat-h">
              <BrandIcon n="twitch" size={20} />
              <h2>Try them in chat</h2>
            </div>
            <div className="talk" ref={talk} role="log" aria-label="Practice chat">
              {lines.length === 0 && (
                <p className="talk-empty">
                  Peel an emote and it lands here. Type its name in a message to see it too.
                </p>
              )}
              {lines.map((line) => (
                <p key={line.id}>
                  <b>You</b>:{' '}
                  {line.bits.map((bit) =>
                    'text' in bit ? (
                      <span key={bit.id}>{bit.text} </span>
                    ) : (
                      <span
                        key={bit.id}
                        className="em"
                        role="img"
                        aria-label={bit.emote.name}
                        title={bit.emote.name}
                        data-in="pop"
                        style={line.peeled ? { ['--d' as string]: '0.5s' } : undefined}
                      >
                        <EmotePic emote={bit.emote} size={36} />
                      </span>
                    ),
                  )}
                </p>
              ))}
            </div>
            <form className="chat-in" onSubmit={send}>
              <input
                ref={input}
                type="text"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                placeholder="Say something"
                aria-label="Type a practice chat message"
                autoComplete="off"
                spellCheck={false}
                maxLength={200}
              />
              <button type="submit" className="d-btn d-btn-sage d-btn-sm">
                Chat
              </button>
            </form>
          </div>
          <p className="chat-note">Just a practice chat. Nothing is sent to Twitch.</p>
        </aside>
      </div>

      <div className="dock">
        <button
          type="button"
          className="mini"
          data-on={mini}
          onClick={() => {
            setMini(false);
            input.current?.scrollIntoView({
              block: 'center',
              behavior: pond.still() ? 'auto' : 'smooth',
            });
            input.current?.focus({ preventScroll: true });
          }}
        >
          <BrandIcon n="twitch" size={20} />
          Try them in chat
          <span className="mini-row" aria-hidden="true">
            {last?.peeled &&
              last.bits.map(
                (bit) => 'emote' in bit && <EmotePic key={bit.id} emote={bit.emote} size={27} />,
              )}
          </span>
        </button>
      </div>
      <img className="flyer" ref={flyer} alt="" aria-hidden="true" width={120} height={120} />
    </div>
  );
}

/** The tab the sheet would hang from in a shop. */
export function Hang() {
  return (
    <span className="hang" aria-hidden="true">
      <svg viewBox="0 0 190 44">
        <path
          d="M4 46 C18 44 20 34 22 22 C24 8 32 3 46 3 H144 C158 3 166 8 168 22 C170 34 172 44 186 46 Z"
          fill="#fffaf0"
        />
        <path
          d="M4 43 C18 42 20 34 22 22 C24 8 32 3 46 3 H144 C158 3 166 8 168 22 C170 34 172 42 186 43"
          fill="none"
          stroke="#4a2c24"
          strokeWidth="3.4"
        />
        <path
          d="M66 22 H84 a11 11 0 0 1 22 0 H124 a5 5 0 0 1 0 10 H66 a5 5 0 0 1 0 -10 Z"
          fill="#cbe0b8"
          stroke="#4a2c24"
          strokeWidth="3.4"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  );
}
