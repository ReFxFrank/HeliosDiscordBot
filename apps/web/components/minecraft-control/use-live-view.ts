'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { McView } from '../../lib/minecraft-control';

const POLL_MS = 2_000;
const ANSWER_MS = 8_000;
/** Without an answer for this long, what's on screen says nothing about now. */
const STALE_MS = 12_000;
/** After coming back to old data, how long before a missing answer is worth a word. */
const PATIENCE_MS = 4_000;

/**
 * - ok: the view on screen is current.
 * - checking: it's old, because the page was in the background or came back
 *   out of the browser's history. The next answer is on its way.
 * - unreadable: the dashboard answers, but can't look anything up.
 * - lost: no answers.
 * - gone: signed in, but without access to this server any more.
 */
export type Contact = 'ok' | 'checking' | 'unreadable' | 'lost' | 'signedout' | 'gone';

/**
 * How far the website's clock is from this browser's, from its last answer.
 * Kept outside the page, so a page brought back by the Back button (with the
 * data it had when it was left) can tell how old that data is.
 */
let websiteOffset: number | null = null;

const ageOf = (view: McView) =>
  websiteOffset === null ? 0 : Date.now() + websiteOffset - view.now;

/**
 * The page's live data: asked for every 2 seconds while the tab is in view,
 * with a clock that runs on the website's time. `demo` keeps the first view
 * and never asks (previews).
 */
export function useLiveView(guildId: string, first: McView, demo: boolean) {
  const [view, setView] = useState(first);
  /** The last report there was, for which controls to show when the current view has none. */
  const [known, setKnown] = useState(first.snapshot);
  const [contact, setContact] = useState<Contact>(() =>
    !demo && ageOf(first) > STALE_MS ? 'checking' : 'ok',
  );
  /** The website's clock. The first render shows the server's own, so both draw the same page. */
  const [now, setNow] = useState(first.now);
  /** When the dashboard last answered at all, by this browser's clock. */
  const lastAnswer = useRef(0);
  const ask = useRef<() => void>(() => undefined);

  useEffect(() => {
    if (demo) return;
    let gone = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let running: AbortController | null = null;

    /** What's on screen is old: say nothing about now until the next answer. */
    const doubt = () => {
      lastAnswer.current = Date.now() - STALE_MS + PATIENCE_MS;
      setContact((was) => (was === 'signedout' || was === 'gone' ? was : 'checking'));
    };

    const run = async () => {
      clearTimeout(timer);
      if (document.hidden) return; // coming back asks again
      running?.abort();
      const mine = new AbortController();
      running = mine;
      const late = setTimeout(() => mine.abort(), ANSWER_MS);
      try {
        const answer = await fetch(`/api/servers/${guildId}/minecraft`, {
          cache: 'no-store',
          signal: mine.signal,
        });
        const next = answer.ok ? ((await answer.json()) as McView) : null;
        if (gone || running !== mine) return;
        if (next || answer.status === 503) lastAnswer.current = Date.now();
        if (next) {
          websiteOffset = next.now - Date.now();
          setNow(next.now);
          setView(next);
          if (next.snapshot) setKnown(next.snapshot);
          setContact('ok');
        } else if (answer.status === 401 || answer.status === 404) {
          setContact(answer.status === 401 ? 'signedout' : 'gone');
        } else if (answer.status === 503) {
          setContact('unreadable');
        }
      } catch {
        // No answer this time: the clock below notices when it lasts.
      } finally {
        clearTimeout(late);
      }
      if (!gone && running === mine) timer = setTimeout(() => void run(), POLL_MS);
    };

    const clock = setInterval(() => {
      if (document.hidden) return; // nobody asks meanwhile, so silence means nothing
      if (websiteOffset !== null) setNow(Date.now() + websiteOffset);
      if (Date.now() - lastAnswer.current > STALE_MS) {
        setContact((was) => (was === 'signedout' || was === 'gone' ? was : 'lost'));
      }
    }, 500);
    const back = () => {
      if (document.hidden) return;
      if (Date.now() - lastAnswer.current > STALE_MS) doubt();
      void run();
    };

    ask.current = () => void run();
    if (ageOf(first) > STALE_MS) {
      doubt();
      void run();
    } else {
      websiteOffset = first.now - Date.now();
      lastAnswer.current = Date.now();
      timer = setTimeout(() => void run(), POLL_MS);
    }
    document.addEventListener('visibilitychange', back);
    return () => {
      gone = true;
      clearTimeout(timer);
      clearInterval(clock);
      running?.abort();
      document.removeEventListener('visibilitychange', back);
    };
    // `first` only matters on arrival: every answer after that replaces it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guildId, demo]);

  return {
    view,
    known: view.snapshot ?? known,
    contact,
    now,
    refresh: useCallback(() => ask.current(), []),
  };
}
