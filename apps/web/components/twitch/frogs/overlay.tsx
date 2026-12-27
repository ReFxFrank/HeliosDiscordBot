'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { frogBoxTiming } from '../../../lib/frog-box';
import { playFrogBox } from '../../../lib/frog-box-sound';
import {
  EMPTY_FROG_LINE,
  FROG_POLL_MS,
  FROG_POLL_TIMEOUT_MS,
  advanceFrogLine,
  frogLineWakeAt,
  frogPlayed,
  receiveFrogReply,
  skipFrogPlaying,
  type FrogLine,
  type FrogOverlayPoll,
  type FrogPlaying,
} from '../../../lib/frog-overlay';
import { streamAlertFontFamily } from '../../../lib/stream-alert-fonts';
import { StreamAlertStage } from '../stream-alerts/alert-view';
import { KeepPlaying } from '../stream-alerts/stickers';
import { FrogEventView } from './event-view';
import { FrogBoxStyles } from './motion';

/** A random id for this opened page: only one open copy reports how far it got. */
function newInstance(): string {
  // Not randomUUID: that one is missing on a plain http address.
  return Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}

/** Fetch the scenes' fonts now, so the first box doesn't start in another one. */
function warmFonts(): void {
  const wanted = [
    `600 40px ${streamAlertFontFamily('fredoka')}`,
    `700 40px ${streamAlertFontFamily('fredoka')}`,
    `800 40px ${streamAlertFontFamily('nunito')}`,
  ];
  for (const font of wanted) void document.fonts?.load(font).catch(() => {});
}

/** One scene, with its sound. */
function Playing({ playing }: { playing: FrogPlaying }) {
  const { event, quick, settings } = playing;
  useEffect(() => {
    if (event.type !== 'box') return;
    const { merged, frog } = event;
    const timing = frogBoxTiming({ quick, merged, rarity: frog.rarity });
    return playFrogBox(timing, { rarity: frog.rarity, merged, volume: settings.volume });
  }, [event, quick, settings]);
  return (
    <StreamAlertStage>
      <FrogEventView event={event} quick={quick} settings={settings} />
    </StreamAlertStage>
  );
}

/**
 * The frog box overlay's player: asks for new events once a second and draws
 * whatever the line (lib/frog-overlay.ts) says is on. The line moves on by the
 * clock, never by an animation ending, so a drawing that hangs can't hold it
 * up. Shows nothing at all while idle.
 */
export function FrogOverlay({ apiKey }: { apiKey: string }) {
  const [playing, setPlaying] = useState<FrogPlaying | null>(null);
  const line = useRef<FrogLine>(EMPTY_FROG_LINE);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  /** Take over the line's new state, draw it, and set the clock for the next step. */
  const show = useCallback((next: FrogLine) => {
    line.current = next;
    setPlaying(next.playing);
    clearTimeout(timer.current);
    const wakeAt = frogLineWakeAt(next);
    if (wakeAt === null) return;
    timer.current = setTimeout(
      () => show(advanceFrogLine(line.current, performance.now())),
      Math.max(0, wakeAt - performance.now()),
    );
  }, []);

  useEffect(() => {
    warmFonts();
    const instance = newInstance();
    let stopped = false;
    let polling = false;

    const poll = async () => {
      if (polling) return;
      polling = true;
      try {
        const body: FrogOverlayPoll = {
          after: line.current.after,
          played: frogPlayed(line.current, performance.now()),
          instance,
          // OBS puts this in every page it shows.
          obs: 'obsstudio' in window,
        };
        const res = await fetch(`/api/frog-box/${apiKey}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          cache: 'no-store',
          signal: AbortSignal.timeout(FROG_POLL_TIMEOUT_MS),
        });
        // A failed poll keeps the place, so nothing is skipped.
        if (!res.ok) return;
        const reply: unknown = await res.json();
        if (!stopped) show(receiveFrogReply(line.current, reply, performance.now()));
      } catch {
        // Offline for a moment: the next poll tries again, and what's waiting plays on.
      } finally {
        polling = false;
      }
    };

    const interval = setInterval(() => void poll(), FROG_POLL_MS);
    void poll();
    return () => {
      stopped = true;
      clearInterval(interval);
      clearTimeout(timer.current);
    };
  }, [apiKey, show]);

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        overflow: 'hidden',
        background: 'transparent',
        pointerEvents: 'none',
      }}
    >
      <FrogBoxStyles />
      {playing && (
        <KeepPlaying
          key={playing.event.id}
          onError={() => show(skipFrogPlaying(line.current, playing.event.id, performance.now()))}
        >
          <Playing playing={playing} />
        </KeepPlaying>
      )}
    </div>
  );
}
