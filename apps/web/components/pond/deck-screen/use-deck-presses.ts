'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { deckActionNeedsConfirm, type TwitchDeckButton } from '@refx/shared';
import {
  DECK_ARM_MS,
  DECK_RESULT_WAIT_MS,
  deckResultFor,
  type DeckLive,
  type DeckPressResult,
} from '../../../lib/frog-deck';

/**
 * Pressing a Frog Deck, for every place that shows one: Go Live and End
 * Stream arm on the first tap and only fire on a second tap within three
 * seconds, a button that is still on its way can't be pressed again, and each
 * press gets a short note, updated with OBS's own answer when the overlay
 * reports it. The press itself goes through `onPress` (a server action, or a
 * local answer in the previews).
 */

export type DeckTone = 'good' | 'warn' | 'bad';

export interface DeckNote {
  key: number;
  tone: DeckTone;
  text: string;
  /** The button it is about, if any. */
  buttonId: string | null;
  /** Grows with every new note and every changed one, so the freshest can be told. */
  turn: number;
}

/** A second tap sooner than this is a bounce or a double click, not an answer. */
const ARM_SETTLE_MS = 600;
const NOTE_MS = 4_000;
const showFor = (tone: DeckTone) => (tone === 'bad' ? NOTE_MS * 1.5 : NOTE_MS);

/** For a key's onKeyDown: holding Enter must not count as the second tap. */
export function ignoreHeldKey(event: { repeat: boolean; preventDefault: () => void }) {
  if (event.repeat) event.preventDefault();
}

export function useDeckPresses(
  live: DeckLive | null,
  onPress?: (button: TwitchDeckButton, confirm: boolean) => Promise<DeckPressResult>,
) {
  const [armed, setArmed] = useState<string | null>(null);
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [notes, setNotes] = useState<DeckNote[]>([]);
  const waiting = useRef(new Map<string, { key: number; until: number }>());
  const next = useRef(1);
  const armedAt = useRef(0);
  const armTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const noteTimers = useRef(new Map<number, ReturnType<typeof setTimeout>>());

  const dismissLater = useCallback((key: number, ms: number) => {
    const timers = noteTimers.current;
    clearTimeout(timers.get(key));
    timers.set(
      key,
      setTimeout(() => {
        timers.delete(key);
        setNotes((list) => list.filter((note) => note.key !== key));
      }, ms),
    );
  }, []);

  /** Tell the presser something, about a button or not. */
  const say = useCallback(
    (tone: DeckTone, text: string, buttonId: string | null = null): number => {
      const key = next.current++;
      // One note per button, so no press goes unanswered.
      setNotes((list) => [
        ...list.filter((note) => note.buttonId !== buttonId),
        { key, tone, text, buttonId, turn: key },
      ]);
      dismissLater(key, showFor(tone));
      return key;
    },
    [dismissLater],
  );

  useEffect(() => {
    const timers = noteTimers.current;
    return () => {
      clearTimeout(armTimer.current);
      for (const timer of timers.values()) clearTimeout(timer);
    };
  }, []);

  // OBS's own answer to a press, once the overlay reports it.
  useEffect(() => {
    if (!live) return;
    const now = Date.now();
    for (const [pressId, entry] of waiting.current) {
      const result = deckResultFor(live, pressId);
      if (result) {
        waiting.current.delete(pressId);
        const tone: DeckTone = result.ok ? 'good' : 'bad';
        const turn = next.current++;
        setNotes((list) =>
          list.map((note) =>
            note.key === entry.key
              ? { ...note, tone, text: result.message || note.text, turn }
              : note,
          ),
        );
        dismissLater(entry.key, showFor(tone));
      } else if (now > entry.until) {
        waiting.current.delete(pressId);
      }
    }
  }, [live, dismissLater]);

  const arm = (id: string | null) => {
    clearTimeout(armTimer.current);
    armedAt.current = Date.now();
    setArmed(id);
    if (id) armTimer.current = setTimeout(() => setArmed(null), DECK_ARM_MS);
  };

  const press = async (button: TwitchDeckButton) => {
    if (!onPress || busy.has(button.id)) return;
    const confirmable = deckActionNeedsConfirm(button.action);
    if (confirmable && armed !== button.id) {
      arm(button.id);
      return;
    }
    if (confirmable && Date.now() - armedAt.current < ARM_SETTLE_MS) return;
    arm(null);
    setBusy((set) => new Set(set).add(button.id));
    let result: DeckPressResult;
    try {
      result = await onPress(button, confirmable);
    } catch {
      result = { ok: false, message: 'Couldn’t reach the dashboard. Check your connection.' };
    } finally {
      setBusy((set) => {
        const left = new Set(set);
        left.delete(button.id);
        return left;
      });
    }
    if (result.reason === 'confirm') {
      arm(button.id);
      return;
    }
    const key = say(!result.ok ? 'bad' : result.warn ? 'warn' : 'good', result.message, button.id);
    if (result.ok && result.pressId) {
      waiting.current.set(result.pressId, { key, until: Date.now() + DECK_RESULT_WAIT_MS });
      // Keep it up while OBS answers.
      dismissLater(key, DECK_RESULT_WAIT_MS);
    }
  };

  return { armed, busy, notes, press, say };
}

/** The note that is newest or changed last. */
export function latestNote(notes: readonly DeckNote[]): DeckNote | null {
  return notes.reduce<DeckNote | null>((a, b) => (a && a.turn > b.turn ? a : b), null);
}
