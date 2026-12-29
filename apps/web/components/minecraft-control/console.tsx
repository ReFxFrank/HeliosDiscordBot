'use client';

import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { ArrowDown, CornerDownLeft, SquareTerminal } from 'lucide-react';
import {
  MC_LINE_FILTERS,
  ONE_COMMAND,
  commandProblem,
  filterLines,
  hasLineBreak,
  isBareCommand,
  riskNotes,
  riskyWords,
  type McConsoleAnswer,
  type McConsoleCommand,
  type McConsoleLine,
  type McLineFilter,
} from '../../lib/minecraft-console';
import type { McActionResult, McServerState, McStatus } from '../../lib/minecraft-control';
import { STATUS_LABEL, commandNote } from '../../lib/minecraft-control-text';
import { buttonClass } from '../ui/button';
import { ConsoleDialog } from './dialogs';
import { SAME_TRY_MS, isSettled, type Send } from './press';
import { useConsole, type ConsoleContact } from './use-console';

/** How far from the end still counts as being there. */
const NEAR_PX = 24;
/** Without a word about it for this long, a command no longer holds up the next one. */
const FORGET_MS = 90_000;
const TYPED_MAX = 100;
/** What was typed in this tab, for the arrow keys. In memory only, and gone with the tab. */
const typedHere: string[] = [];

const isWaiting = (status: McStatus) => status === 'queued' || status === 'sent';

interface ConsoleProps {
  guildId: string;
  /** How the server is by a fresh report, or null without one. */
  state: McServerState | null;
  /** The dashboard itself answers. */
  reachable: boolean;
  post: Send;
  demo: McConsoleAnswer | null;
}

/** Closed until somebody opens it: only then does the game server send its lines. */
export function Console(props: ConsoleProps) {
  const [open, setOpen] = useState(false);
  return (
    <section className="n-card" aria-labelledby="mc-console">
      <div className="n-card-h">
        <h2 id="mc-console" className="n-h2">
          Console
        </h2>
        <button
          type="button"
          className={buttonClass('secondary', 'sm')}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <SquareTerminal size={16} aria-hidden />
          {open ? 'Close' : 'Open'}
        </button>
      </div>
      {open ? (
        <OpenConsole {...props} />
      ) : (
        <p className="n-hint mc-console-shut">
          Chat, joins, commands and problems as they happen, and a line to type commands.
        </p>
      )}
    </section>
  );
}

export function OpenConsole({ guildId, state, reachable, post, demo }: ConsoleProps) {
  const { lines, commands, contact } = useConsole(guildId, demo);
  const [filter, setFilter] = useState<McLineFilter>('all');
  const shown = useMemo(() => filterLines(lines, filter), [lines, filter]);
  return (
    <div className="mc-console">
      <div className="n-seg" role="group" aria-label="Which lines">
        {MC_LINE_FILTERS.map(({ id, text }) => (
          <button key={id} type="button" aria-pressed={id === filter} onClick={() => setFilter(id)}>
            {text}
          </button>
        ))}
      </div>
      <Lines key={filter} lines={shown} contact={contact} />
      <CommandLine
        state={state}
        reachable={reachable && contact !== 'shut'}
        commands={commands}
        post={post}
      />
    </div>
  );
}

const two = (n: number) => String(n).padStart(2, '0');

/** One line, as text whatever is in it: players choose the words. */
const Line = memo(function Line({ line }: { line: McConsoleLine }) {
  const at = new Date(line.t);
  return (
    <>
      {line.gap && <li className="mc-gap">Some lines are missing here</li>}
      <li data-k={line.k} data-n={line.n}>
        <time dateTime={at.toISOString()} title={at.toLocaleString('en-US')}>
          {two(at.getHours())}:{two(at.getMinutes())}:{two(at.getSeconds())}
        </time>
        <span>{line.s}</span>
      </li>
    </>
  );
});

const EMPTY: Record<ConsoleContact, string> = {
  loading: 'Asking the game server for its last lines…',
  ok: 'No lines yet. The first ones can take a few seconds.',
  trouble: 'The lines can’t be read right now. This keeps trying.',
  shut: 'You can’t see the console any more. Reload the page.',
};

/** How far below the top of the box a line starts, with the fractions offsetTop leaves out. */
const below = (box: HTMLElement, line: HTMLElement) =>
  line.getBoundingClientRect().top - box.getBoundingClientRect().top;
/** The first line in view and where it is, to put it back there later. */
const firstSeen = (box: HTMLElement) => {
  const lines = [...box.querySelectorAll<HTMLElement>('li[data-n]')];
  const line = lines.find((one) => below(box, one) + one.offsetHeight > 0);
  return line ? { n: line.dataset.n, below: below(box, line) } : null;
};

/**
 * The box itself. It follows the end only while the person is there; anywhere
 * else the line they're reading stays where it is, also when the oldest lines
 * go. By hand, because Safari doesn't do that by itself.
 */
function Lines({ lines, contact }: { lines: readonly McConsoleLine[]; contact: ConsoleContact }) {
  const box = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const lastSeen = useRef(0);
  /** The line being read, and where in the box it started when the person last scrolled. */
  const held = useRef<ReturnType<typeof firstSeen>>(null);
  /** Where this put the box itself: that's not the person scrolling. */
  const put = useRef(-1);
  const [behind, setBehind] = useState(false);
  const last = lines.at(-1)?.n ?? 0;

  const toEnd = () => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
    atEnd.current = true;
    setBehind(false);
  };
  useLayoutEffect(() => {
    const newer = last > lastSeen.current;
    lastSeen.current = last;
    const at = box.current;
    if (!at) return;
    if (atEnd.current) {
      at.scrollTop = at.scrollHeight;
      return;
    }
    const keep = held.current;
    const line = keep && at.querySelector<HTMLElement>(`li[data-n="${keep.n}"]`);
    if (line) {
      at.scrollTop += below(at, line) - keep.below;
      put.current = at.scrollTop;
    } else {
      held.current = firstSeen(at); // the line they were at is one of the oldest, and gone
    }
    if (newer) setBehind(true);
  }, [last]);

  return (
    <div className="mc-lines-frame">
      <div
        ref={box}
        className="mc-lines"
        role="log"
        aria-live="off"
        aria-label="Console lines"
        tabIndex={0}
        onScroll={({ currentTarget: at }) => {
          atEnd.current = at.scrollHeight - at.scrollTop - at.clientHeight <= NEAR_PX;
          if (atEnd.current) return setBehind(false);
          if (at.scrollTop !== put.current) held.current = firstSeen(at);
        }}
      >
        {lines.length === 0 ? (
          <p className="mc-lines-none">{EMPTY[contact]}</p>
        ) : (
          <ol>
            {lines.map((line) => (
              <Line key={line.n} line={line} />
            ))}
          </ol>
        )}
      </div>
      {behind && (
        <button type="button" className={buttonClass('primary', 'sm', 'mc-newer')} onClick={toEnd}>
          <ArrowDown size={15} aria-hidden />
          New lines
        </button>
      )}
      {contact === 'trouble' && lines.length > 0 && (
        <p className="mc-lines-stale" role="status">
          {EMPTY.trouble}
        </p>
      )}
    </div>
  );
}

interface Press {
  id: string;
  command: string;
  at: number;
}

/** The line at the bottom. One command at a time, each with one id however often it's tried. */
function CommandLine({
  state,
  reachable,
  commands,
  post,
}: {
  state: McServerState | null;
  reachable: boolean;
  commands: readonly McConsoleCommand[];
  post: Send;
}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ask, setAsk] = useState<Press | null>(null);
  /** The last command from here that got through, with what was said about it then. */
  const [sent, setSent] = useState<(McConsoleCommand & { at: number }) | null>(null);
  /** A try without a clear answer: the same command again is the same press. */
  const unsure = useRef<Press | null>(null);
  /** Where the arrow keys are in what was typed, and what stood here before. */
  const back = useRef<{ index: number; draft: string } | null>(null);

  const own = sent && (commands.find((command) => command.id === sent.id) ?? sent);
  const newest = commands[0];
  const waiting =
    (newest !== undefined && isWaiting(newest.status)) ||
    (own !== null && own === sent && isWaiting(own.status) && Date.now() - sent.at < FORGET_MS);

  const off = !reachable
    ? 'The dashboard isn’t answering'
    : state === null
      ? 'No connection to the game server'
      : state === 'stopped' || state === 'stopping' || state === 'starting'
        ? 'The server is not running'
        : null;

  const write = (next: string) => {
    setText(next);
    setError(null);
  };

  /** The website has it: only now may the text go. */
  const accepted = ({ id, command }: Press, status: McStatus) => {
    unsure.current = null;
    setSent({ id, status, message: null, at: Date.now() });
    if (typedHere.at(-1) !== command) typedHere.push(command);
    if (typedHere.length > TYPED_MAX) typedHere.shift();
    back.current = null;
    // Whatever was typed while it was on its way stays.
    setText((now) => (now.trim() === command ? '' : now));
  };
  const run = async (press: Press): Promise<McActionResult> => {
    const { id, command } = press;
    unsure.current = { ...press, at: Date.now() };
    const result = await post({ action: 'console', id, command });
    if (result.ok) accepted(press, result.status);
    else if (isSettled(result)) unsure.current = null;
    return result;
  };
  // An answer got lost, but the list of own commands says it got through.
  useEffect(() => {
    const press = unsure.current;
    const found = press && !busy && !ask && commands.find((command) => command.id === press.id);
    if (!found) return;
    accepted(press, found.status);
    setError(null);
  }, [commands, busy, ask]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (off || busy || waiting || isBareCommand(text)) return;
    const problem = commandProblem(text);
    if (problem) return setError(problem);
    const command = text.trim();
    const last = unsure.current;
    const again = last?.command === command && Date.now() - last.at < SAME_TRY_MS;
    const press = { id: again ? last.id : crypto.randomUUID(), command, at: Date.now() };
    setError(null);
    if (riskyWords(command).length > 0) return setAsk(press);
    setBusy(true);
    void run(press).then((result) => {
      setBusy(false);
      if (!result.ok) setError(result.message);
    });
  };

  const arrows = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    if (event.key === 'ArrowUp') {
      const index = (back.current?.index ?? typedHere.length) - 1;
      const older = typedHere[index];
      if (older === undefined) return;
      back.current = { index, draft: back.current?.draft ?? text };
      write(older);
    } else if (back.current) {
      const index = back.current.index + 1;
      const newer = typedHere[index];
      write(newer ?? back.current.draft);
      back.current = newer === undefined ? null : { ...back.current, index };
    }
  };

  /** An input drops line breaks by itself, and would make one wrong command out of several. */
  const refuseLines = (pasted: string, stop: () => void) => {
    if (!hasLineBreak(pasted)) return;
    stop();
    setError(ONE_COMMAND);
  };

  /** Only what's wrong with the text itself keeps it from going: anything else can be tried again. */
  const wrong = isBareCommand(text) ? null : commandProblem(text);
  const problem = error ?? wrong;
  const outcome = own && !isWaiting(own.status) && own.status !== 'done' ? own : null;
  const label = outcome && STATUS_LABEL[outcome.status];
  const hint = off ?? (waiting ? 'Waiting for the game' : null);

  return (
    <>
      <form className="mc-type" onSubmit={submit}>
        <div className="mc-type-row">
          <span aria-hidden>/</span>
          <input
            className="n-input"
            aria-label="Command"
            value={text}
            disabled={off !== null}
            placeholder={hint ?? 'Type a command'}
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="send"
            aria-invalid={problem ? true : undefined}
            aria-describedby="mc-type-say"
            onChange={(event) => {
              back.current = null;
              write(event.target.value);
            }}
            onKeyDown={arrows}
            onPaste={(event) =>
              refuseLines(event.clipboardData.getData('text'), () => event.preventDefault())
            }
            onDrop={(event) =>
              refuseLines(event.dataTransfer.getData('text'), () => event.preventDefault())
            }
          />
          <button
            type="submit"
            className={buttonClass('primary')}
            disabled={off !== null || busy || waiting || isBareCommand(text) || wrong !== null}
          >
            <CornerDownLeft size={17} aria-hidden />
            Send
          </button>
        </div>
        <p id="mc-type-say" className={problem ? 'err' : 'n-hint'} aria-live="polite">
          {problem ??
            hint ??
            (label && outcome
              ? `Your last command: ${label.text}. ${commandNote(outcome) ?? ''}`
              : 'Goes to the game exactly as typed. The / at the start is optional.')}
        </p>
      </form>
      {ask && (
        <ConsoleDialog
          key={ask.id}
          command={ask.command}
          notes={riskNotes(riskyWords(ask.command))}
          live={off === null}
          onGo={() => run(ask)}
          onClose={() => setAsk(null)}
        />
      )}
    </>
  );
}
