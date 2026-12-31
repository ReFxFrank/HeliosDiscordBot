'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Search } from 'lucide-react';
import type { PublicCommand, PublicSection } from '../../../lib/twitch-public-commands';
import { Art } from '../art';
import { pond } from '../pond';
import { PracticeChat, type ChatMessage } from './chat';
import {
  ALL_ID,
  CHECK_IN_KEY,
  START_ID,
  byWord,
  matches,
  priceAndNotes,
  startSection,
} from './model';
import { CommandRow } from './row';

/** Longer lists simply change; gliding every row would stutter. */
const GLIDE_LIMIT = 60;
const CHAT_LIMIT = 30;
const TIP_NAMES = ['hydrate', 'bonk', '8ball', 'dadjoke', 'uptime'];

const LOST = <Art n="frog" mood="wow" w={130} />;
const PEEK = <Art n="peek" wear="glasses" />;

/** What goes on the clipboard; false when the browser won't allow it. */
function copyText(text: string): Promise<boolean> {
  const write = navigator.clipboard?.writeText(text);
  return write
    ? write.then(
        () => true,
        () => false,
      )
    : Promise.resolve(false);
}

/** While Hopps thinks: a fly for the tongue to catch, or a coin when it costs something. */
function playThinking(chat: HTMLElement, command: PublicCommand, paid: boolean) {
  const gsap = pond.gsap;
  const frog = chat.querySelector<SVGElement>('.hopps');
  const bit = chat.querySelector<HTMLElement>(paid ? '.cm-coin' : '.cm-fly');
  if (!gsap || pond.still() || !frog || !bit) return;
  const width = chat.offsetWidth;

  if (command.key.startsWith('model:') || /^default:(bonk|barrage)$/.test(command.key)) {
    const items = [...chat.querySelectorAll<HTMLElement>('.cm-item')];
    items.slice(0, command.key === 'default:barrage' ? 4 : 1).forEach((item, i) => {
      gsap.killTweensOf(item);
      gsap
        .timeline({ delay: i * 0.16 })
        .set(item, { opacity: 1, x: width - 50, y: 70, rotation: 0 })
        .to(item, { x: 112, duration: 0.34, ease: 'none' }, 0)
        .to(item, { y: -6, duration: 0.17, ease: 'power2.out' }, 0)
        .to(item, { y: 34, duration: 0.17, ease: 'power2.in' }, 0.17)
        .to(item, { rotation: -320, duration: 0.34, ease: 'none' }, 0)
        .fromTo(
          frog,
          { rotation: -12, x: -8, transformOrigin: '50% 100%' },
          { rotation: 0, x: 0, duration: 0.7, ease: 'elastic.out(1, 0.35)' },
          0.33,
        )
        .to(item, { x: 190, y: 140, rotation: -200, opacity: 0, duration: 0.36 }, 0.34);
    });
    return;
  }

  gsap.killTweensOf(bit);
  gsap
    .timeline()
    .set(bit, { opacity: 1, scale: 1, x: width - 40, y: 96 })
    .to(bit, { x: width * 0.72, y: 20, duration: 0.24, ease: 'sine.out' })
    .to(bit, { x: width * 0.55, y: 56, duration: 0.22, ease: 'sine.inOut' })
    .call(() => {
      pond.snap(chat, frog, bit.firstElementChild, {
        eat: true,
        done: () => void gsap.set(bit, { opacity: 0 }),
      });
    });
}

/** The command's name crosses from where it was pressed to the chat. Decoration only. */
function flyWord(pill: HTMLElement, chat: HTMLElement, from: Element, word: string): boolean {
  const gsap = pond.gsap;
  const log = chat.querySelector('.cm-body');
  const home = pill.offsetParent;
  if (!gsap || pond.still() || !log || !home) return false;
  const to = log.getBoundingClientRect();
  if (to.top > window.innerHeight - 60 || to.bottom < 60) return false;
  const box = home.getBoundingClientRect();
  const start = from.getBoundingClientRect();
  pill.textContent = word;
  const x = to.right - box.left - pill.offsetWidth - 22;
  const y = to.bottom - box.top - 70;
  gsap.killTweensOf(pill);
  gsap
    .timeline({ onComplete: () => void gsap.set(pill, { opacity: 0 }) })
    .set(pill, { x: start.left - box.left, y: start.top - box.top, opacity: 1, rotation: 0 })
    .to(pill, { x, duration: 0.46, ease: 'sine.inOut' }, 0)
    .to(pill, { y: Math.min(start.top - box.top, y) - 60, duration: 0.23, ease: 'power2.out' }, 0)
    .to(pill, { y, duration: 0.23, ease: 'power2.in' }, 0.23)
    .to(pill, { rotation: 6, duration: 0.23, yoyo: true, repeat: 1, ease: 'sine.inOut' }, 0);
  return true;
}

/** Search, groups, the list and the practice chat of the froggo commands page. */
export function CommandsBoard({
  sections,
  currency,
  intro,
  more,
}: {
  sections: PublicSection[];
  currency: string;
  /** The page's heading, drawn on the server. */
  intro: ReactNode;
  /** The doors under the chat, drawn on the server. */
  more: ReactNode;
}) {
  const start = useMemo(() => startSection(sections), [sections]);
  const all = useMemo(() => sections.flatMap((s) => s.commands), [sections]);
  const lookup = useMemo(() => byWord(sections), [sections]);
  const words = useMemo(() => all.filter((c) => !c.staff).map((c) => c.name), [all]);
  const tips = useMemo(() => {
    const checkIn = all.filter((c) => c.key === CHECK_IN_KEY && !c.staff).map((c) => c.name);
    const known = TIP_NAMES.filter((n) => words.includes(n));
    return [...new Set([...checkIn, ...known, ...words])].slice(0, 4);
  }, [all, words]);

  const [query, setQuery] = useState('');
  const [tab, setTab] = useState(start ? START_ID : ALL_ID);
  const [mods, setMods] = useState(false);
  const [copied, setCopied] = useState<{ key: string; name: string } | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([
    { id: 0, kind: 'hopps', text: 'Press any command and I’ll tell you what it does.' },
  ]);
  const [thinking, setThinking] = useState(false);
  const [last, setLast] = useState('');

  const root = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const chat = useRef<HTMLDivElement>(null);
  const pill = useRef<HTMLSpanElement>(null);
  const nextId = useRef(1);
  const pending = useRef<{ timer: ReturnType<typeof setTimeout>; run: () => void }[]>([]);
  const uncopy = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(
    () => () => {
      pending.current.forEach((p) => clearTimeout(p.timer));
      clearTimeout(uncopy.current);
    },
    [],
  );

  const add = useCallback((message: ChatMessage) => {
    setMessages((list) => [...list, message].slice(-CHAT_LIMIT));
  }, []);

  /** A command goes into the chat and onto the clipboard, and Hopps says what it does. */
  const say = useCallback(
    (raw: string, from: Element | null) => {
      // Whatever Hopps was still saying is said at once; a second press never waits.
      pending.current.splice(0).forEach((p) => {
        clearTimeout(p.timer);
        p.run();
      });
      const later = (ms: number, run: () => void) => {
        if (!ms || pond.still()) return run();
        const job = {
          run,
          timer: setTimeout(() => {
            pending.current = pending.current.filter((p) => p !== job);
            run();
          }, ms),
        };
        pending.current.push(job);
      };

      const [first = '', ...rest] = raw.trim().replace(/^!+/, '').split(/\s+/);
      const command = lookup.get(first.toLowerCase());
      const word = `!${first}`;
      const text = [word, ...rest].join(' ');
      const clipboard = command ? copyText(text) : null;
      const flying = from && pill.current && chat.current;
      const delay =
        flying && flyWord(pill.current!, chat.current!, from, text.slice(0, 60)) ? 460 : 0;

      later(delay, () => {
        add({ id: nextId.current++, kind: 'me', text });
        if (!command) {
          const near = first && words.find((w) => w.startsWith(first.toLowerCase().slice(0, 2)));
          const reply = `There’s no ${word} here.${near ? ` Did you mean !${near}?` : ''}`;
          add({ id: nextId.current++, kind: 'note', text: reply });
          setLast(reply);
          return;
        }
        setThinking(true);
        if (chat.current) {
          playThinking(chat.current, command, priceAndNotes(command, currency).cost !== null);
        }
      });
      if (!command) return;

      later(delay + 800, () => {
        const id = nextId.current++;
        setThinking(false);
        add({ id, kind: 'answer', command, word: text, copied: null });
        setLast(
          `${word}: ${command.parts.map((p) => (p.kind === 'text' ? p.text : p.label)).join('')}`,
        );
        void clipboard?.then((ok) =>
          setMessages((list) =>
            list.map((m) => (m.id === id && m.kind === 'answer' ? { ...m, copied: ok } : m)),
          ),
        );
      });
    },
    [add, currency, lookup, words],
  );

  const copy = useCallback((name: string, key: string) => {
    void copyText(`!${name}`).then((ok) => {
      if (!ok) return;
      clearTimeout(uncopy.current);
      setCopied({ key, name });
      uncopy.current = setTimeout(() => setCopied(null), 1600);
    });
  }, []);

  const needle = query.trim().toLowerCase().replace(/^!/, '');
  const shown = useMemo(() => {
    const picked =
      tab === START_ID && start && !needle
        ? [start]
        : sections.filter((s) => tab === ALL_ID || tab === START_ID || s.id === tab);
    return picked
      .map((s) => ({ ...s, commands: s.commands.filter((c) => matches(c, needle)) }))
      .filter((s) => s.commands.length > 0);
  }, [sections, start, tab, needle]);
  const count = shown.reduce((n, s) => n + s.commands.length, 0);
  const hasUsage = all.some((c) => c.usage);

  const pick = (id: string) => {
    const size =
      id === ALL_ID
        ? all.length
        : ([start, ...sections].find((s) => s?.id === id)?.commands.length ?? 0);
    if (Math.max(size, count) > GLIDE_LIMIT) setTab(id);
    else pond.resort(root.current, '.cm-row', () => setTab(id));
  };

  const groups = [
    ...(start ? [{ id: START_ID, title: start.title }] : []),
    { id: ALL_ID, title: `All ${all.length}` },
    ...sections.map((s) => ({ id: s.id, title: s.title })),
  ];

  return (
    <div ref={root}>
      <div className="d-wrap cm-grid">
        <header className="cm-say">{intro}</header>
        <section className="cm-side" aria-label="Try a command">
          {/* Its own box: the chat follows the scroll inside it and stops above the links. */}
          <div className="cm-follow">
            <PracticeChat
              ref={chat}
              messages={messages}
              thinking={thinking}
              currency={currency}
              words={words}
              tips={tips}
              onSay={say}
            />
          </div>
          {more}
        </section>
        <div className="cm-list">
          <label className="cm-find">
            <span className="sr">Search commands</span>
            <Search aria-hidden className="i" size={22} />
            <input
              className="d-input"
              type="search"
              ref={search}
              autoComplete="off"
              spellCheck={false}
              placeholder={`Search ${all.length} ${all.length === 1 ? 'command' : 'commands'}`}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <div className="cm-cats" role="group" aria-label="Command categories">
            {groups.map((g) => (
              <button
                key={g.id}
                type="button"
                className="cm-cat"
                data-press="1"
                aria-pressed={tab === g.id}
                onClick={() => pick(g.id)}
              >
                {g.title}
              </button>
            ))}
          </div>
          <p className="cm-key" aria-live="polite">
            {needle
              ? `${count} ${count === 1 ? 'command' : 'commands'} found`
              : hasUsage &&
                'A <word> in pointy brackets is needed. A [word] in square ones is up to you.'}
          </p>
          <p className="sr" role="status">
            {copied ? `Copied !${copied.name}` : ''}
          </p>
          {shown.map((section) => {
            const folds =
              tab === ALL_ID && !needle && section.commands.every((command) => command.staff);
            const open = !folds || mods;
            const heading = `cm-${section.id}`;
            return (
              <section key={section.id} className="cm-sec" aria-labelledby={heading}>
                <div className="cm-sec-h">
                  <h2 id={heading}>{section.title}</h2>
                  <span>{section.commands.length}</span>
                  {folds && (
                    <button
                      type="button"
                      className="d-btn d-btn-paper d-btn-sm"
                      aria-expanded={open}
                      onClick={() => setMods(!mods)}
                    >
                      {mods ? 'Hide mod tools' : 'Show mod tools'}
                    </button>
                  )}
                </div>
                {!open && <p className="cm-key">These only answer mods, so they’re tucked away.</p>}
                {open && (
                  <ul className="cm-rows">
                    {section.commands.map((command) => (
                      <CommandRow
                        key={command.key}
                        command={command}
                        currency={currency}
                        copied={copied?.key === command.key}
                        onSay={say}
                        onCopy={copy}
                      />
                    ))}
                  </ul>
                )}
              </section>
            );
          })}
          {shown.length === 0 && (
            <div className="cm-none" data-in="rise" role="status">
              {LOST}
              <b>
                No commands match “{query.trim()}”
                {tab === ALL_ID || tab === START_ID ? '' : ' in this category'}.
              </b>
              <button
                type="button"
                className="d-btn d-btn-paper d-btn-sm"
                onClick={() => {
                  setQuery('');
                  setTab(ALL_ID);
                  // The button is about to go: keep the keyboard somewhere useful.
                  search.current?.focus();
                }}
              >
                Show every command
              </button>
            </div>
          )}
        </div>
      </div>
      {last && (
        <button
          type="button"
          className="cm-last"
          aria-label={`Go to the practice chat. ${last}`}
          onClick={() => {
            chat.current?.scrollIntoView({
              behavior: pond.still() ? 'auto' : 'smooth',
              block: 'start',
            });
            chat.current?.querySelector<HTMLElement>('.cm-body')?.focus({ preventScroll: true });
          }}
        >
          {PEEK}
          <span>{last}</span>
        </button>
      )}
      <span className="cm-pill" aria-hidden="true" ref={pill} />
    </div>
  );
}
