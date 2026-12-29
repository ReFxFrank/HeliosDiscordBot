'use client';

import { useEffect, useState } from 'react';
import {
  addLines,
  type McConsoleAnswer,
  type McConsoleCommand,
  type McConsoleLine,
} from '../../lib/minecraft-console';

const POLL_MS = 1_000;
/** After an answer that wasn't one: nothing gets better by asking every second. */
const TROUBLE_MS = 5_000;
const ANSWER_MS = 8_000;

/**
 * - loading: no answer yet.
 * - ok: the lines are current.
 * - trouble: the last try got no lines.
 * - shut: signed out, or not an admin any more.
 */
export type ConsoleContact = 'loading' | 'ok' | 'trouble' | 'shut';

interface Heard {
  answer: (answer: McConsoleAnswer) => void;
  trouble: () => void;
  shut: () => void;
}

/**
 * Asks for the console's lines every second, until the returned function is
 * called. A tab in the background asks nothing, and asks again when it's back.
 */
export function followConsole(guildId: string, heard: Heard): () => void {
  let gone = false;
  let after = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: AbortController | null = null;

  const run = async () => {
    clearTimeout(timer);
    running?.abort();
    running = null;
    if (document.hidden) return; // coming back asks again
    const mine = new AbortController();
    running = mine;
    const late = setTimeout(() => mine.abort(), ANSWER_MS);
    let wait = TROUBLE_MS;
    try {
      const answer = await fetch(`/api/servers/${guildId}/minecraft/console?after=${after}`, {
        cache: 'no-store',
        signal: mine.signal,
      });
      const next = answer.ok ? ((await answer.json()) as McConsoleAnswer) : null;
      if (gone || running !== mine) return;
      if (next) {
        after = next.last;
        heard.answer(next);
        wait = POLL_MS;
      } else if (answer.status === 401 || answer.status === 404) {
        after = 0;
        heard.shut();
      } else {
        heard.trouble();
      }
    } catch {
      if (gone || running !== mine) return;
      heard.trouble();
    } finally {
      clearTimeout(late);
    }
    timer = setTimeout(() => void run(), wait);
  };

  const seen = () => void run();
  void run();
  document.addEventListener('visibilitychange', seen);
  return () => {
    gone = true;
    clearTimeout(timer);
    running?.abort();
    document.removeEventListener('visibilitychange', seen);
  };
}

/**
 * The console's lines while it's open: the game server stops sending 15
 * seconds after the last time somebody asked. `demo` shows made-up lines and
 * never asks.
 */
export function useConsole(guildId: string, demo: McConsoleAnswer | null) {
  const [lines, setLines] = useState<readonly McConsoleLine[]>(() =>
    demo ? addLines([], demo) : [],
  );
  const [commands, setCommands] = useState<readonly McConsoleCommand[]>(demo?.commands ?? []);
  const [contact, setContact] = useState<ConsoleContact>(demo ? 'ok' : 'loading');
  const asks = demo === null;

  useEffect(() => {
    if (!asks) return;
    return followConsole(guildId, {
      answer: (next) => {
        setLines((have) => addLines(have, next));
        if (next.commands) setCommands(next.commands);
        setContact('ok');
      },
      trouble: () => setContact((was) => (was === 'shut' ? was : 'trouble')),
      shut: () => {
        // Not theirs to see any more, so what's on screen goes too.
        setLines([]);
        setCommands([]);
        setContact('shut');
      },
    });
  }, [guildId, asks]);

  return { lines, commands, contact };
}
