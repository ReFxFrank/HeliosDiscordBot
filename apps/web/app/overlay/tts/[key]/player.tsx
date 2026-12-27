'use client';

import { useEffect, useRef, useState } from 'react';
import { TTS_GAP_MS } from '@refx/shared';
import { Art } from '../../../../components/pond/art';
import { KeepPlaying, STICKER } from '../../../../components/twitch/stream-alerts/stickers';
import { streamAlertFontFamily } from '../../../../lib/stream-alert-fonts';
import {
  TTS_DONE_RETRY_MS,
  TTS_OVERLAY_POLL_MS,
  TTS_STATE_POLL_MS,
  ttsHardStopMs,
  type TtsOverlayOptions,
} from '../../../../lib/twitch-tts';

interface Item {
  id: string;
  name: string;
  text: string;
  durationMs: number;
}

interface NextReply {
  paused: boolean;
  volume: number;
  maxSeconds: number;
  item: Item | null;
}

interface StateReply {
  playing: boolean;
  volume: number;
}

declare global {
  interface Window {
    /** Only present inside an OBS browser source. */
    obsstudio?: { pluginVersion?: string };
  }
}

/** Extra time for a clip to load before the safety stop counts from playback. */
const LOAD_SLACK_MS = 10_000;

/** Professor Hopps beside the bubble with what he's reading. The size option sets all of it. */
function SpokenSticker({
  item,
  size,
  align,
}: {
  item: Item;
  size: number;
  align: TtsOverlayOptions['align'];
}) {
  const line = Math.max(3, Math.round(size * 0.13));
  return (
    <div
      style={{
        maxWidth: '92%',
        display: 'flex',
        flexDirection: align === 'right' ? 'row-reverse' : 'row',
        alignItems: 'flex-end',
        gap: Math.round(size * 0.3),
        // The hard shadow counts as part of the bubble.
        paddingBottom: line * 2,
      }}
    >
      <div className="tts-hopps" aria-hidden style={{ flex: 'none', marginBottom: -line }}>
        <div className="tts-hopps-in">
          <Art n="frog" mood="wow" wear="glasses" w={Math.round(size * 3)} />
        </div>
      </div>
      <div
        style={{
          minWidth: 0,
          boxSizing: 'border-box',
          padding: `${Math.round(size * 0.36)}px ${Math.round(size * 0.7)}px ${Math.round(size * 0.44)}px`,
          borderRadius: Math.round(size * 0.85),
          background: STICKER.cream,
          border: `${line}px solid ${STICKER.outline}`,
          boxShadow: `0 ${line * 2}px 0 ${STICKER.outline}`,
          transformOrigin: align === 'right' ? '100% 100%' : '0% 100%',
          animation: 'tts-bubble 460ms 120ms cubic-bezier(.3,.7,.4,1) both',
        }}
      >
        <p
          style={{
            margin: 0,
            color: STICKER.text,
            fontFamily: streamAlertFontFamily('nunito'),
            fontSize: size,
            fontWeight: 600,
            lineHeight: 1.25,
            textAlign: align,
            overflowWrap: 'anywhere',
            display: '-webkit-box',
            WebkitBoxOrient: 'vertical',
            WebkitLineClamp: 5,
            overflow: 'hidden',
          }}
        >
          <span
            style={{
              fontFamily: streamAlertFontFamily('fredoka'),
              fontWeight: 700,
              color: STICKER.sageInk,
            }}
          >
            {item.name}:
          </span>{' '}
          {item.text}
        </p>
      </div>
    </div>
  );
}

const gain = (volume: number) => Math.min(Math.max((Number(volume) || 0) / 100, 0), 1);

/**
 * Reads queued messages aloud, one at a time. While idle it asks the server
 * for the next message every couple of seconds (and right away when OBS shows
 * the source); the server hands out one lease per channel. While playing it
 * checks in so a skip stops the audio at once and the lease doesn't run out.
 * A message it can't play (sound blocked until a click, OBS source not live)
 * goes straight back in line. Shows nothing at all while idle.
 */
export function TtsPlayer({
  apiKey,
  caption,
  size,
  color,
  position,
  align,
  ownColour = color.toLowerCase() !== '#ffffff',
}: {
  apiKey: string;
  /** The link asks for a colour, so the caption keeps the plain look that colour was picked for. */
  ownColour?: boolean;
} & TtsOverlayOptions) {
  const [shown, setShown] = useState<Item | null>(null);
  const [needsClick, setNeedsClick] = useState(false);
  const unlock = useRef<(() => void) | null>(null);

  useEffect(() => {
    let stopped = false;
    let phase: 'idle' | 'busy' | 'gap' = 'idle';
    let audio: HTMLAudioElement | null = null;
    let current: Item | null = null;
    let begun = false;
    let maxSeconds = 30;
    /** False after a browser refused sound, until someone clicks the button. */
    let unlocked = true;
    /** False while OBS says the source isn't in the program output (nobody would hear it). */
    let active = true;
    let hardStop: ReturnType<typeof setTimeout> | undefined;
    let gapTimer: ReturnType<typeof setTimeout> | undefined;
    let stateTimer: ReturnType<typeof setInterval> | undefined;

    const post = async <T,>(body: Record<string, unknown>): Promise<T | null> => {
      try {
        const res = await fetch(`/api/tts/${apiKey}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          cache: 'no-store',
        });
        return res.ok ? ((await res.json()) as T) : null;
      } catch {
        return null;
      }
    };

    /** Stop and forget the current clip. */
    const release = () => {
      clearTimeout(hardStop);
      clearInterval(stateTimer);
      hardStop = undefined;
      stateTimer = undefined;
      if (audio) {
        audio.onplaying = null;
        audio.onended = null;
        audio.onerror = null;
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
        audio = null;
      }
      current = null;
      if (!stopped) setShown(null);
    };

    /** A short pause between messages, then look for the next one. */
    const rest = () => {
      phase = 'gap';
      gapTimer = setTimeout(() => {
        phase = 'idle';
        void next();
      }, TTS_GAP_MS);
    };

    /** Hand a leased message back unplayed: requeued for any overlay, the try not counted. */
    const giveBack = (item: Item) => {
      if (current?.id === item.id) release();
      void post({ action: 'release', id: item.id });
      phase = 'idle';
    };

    const finish = (item: Item, result: 'played' | 'error') => {
      if (stopped || current?.id !== item.id) return;
      release();
      void (async () => {
        // A lost "done" would let the lease run out and the message be read again.
        for (const wait of [0, ...TTS_DONE_RETRY_MS]) {
          if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
          if (await post({ action: 'done', id: item.id, result })) break;
        }
        if (!stopped) rest();
      })();
    };

    const arm = (item: Item, ms: number) => {
      clearTimeout(hardStop);
      hardStop = setTimeout(
        () => finish(item, audio && audio.currentTime > 0 ? 'played' : 'error'),
        ms,
      );
    };

    const checkState = async (item: Item) => {
      const reply = await post<StateReply>({ action: 'state', id: item.id });
      if (stopped || current?.id !== item.id || !reply) return;
      if (!reply.playing) {
        // Skipped from chat or the dashboard: stop right away.
        release();
        rest();
        return;
      }
      if (audio) audio.volume = gain(reply.volume);
    };

    const start = (item: Item) => {
      const clip = audio;
      if (!clip) return;
      clip
        .play()
        .then(() => {
          if (!stopped && current?.id === item.id) setNeedsClick(false);
        })
        .catch((error: unknown) => {
          if (stopped || current?.id !== item.id) return;
          const name = error instanceof DOMException ? error.name : '';
          if (name === 'NotAllowedError' && !window.obsstudio) {
            // A normal browser wants a click before it plays sound. Give the
            // message back straight away, so OBS (or another overlay) isn't
            // held up, and take no more until someone clicks.
            giveBack(item);
            unlocked = false;
            unlock.current = () => {
              unlocked = true;
              unlock.current = null;
              setNeedsClick(false);
              void next();
            };
            setNeedsClick(true);
          } else if (name !== 'AbortError') {
            finish(item, 'error');
          }
        });
    };

    const next = async () => {
      if (stopped || phase !== 'idle' || !unlocked || !active) return;
      phase = 'busy';
      const reply = await post<NextReply>({ action: 'next' });
      if (stopped || !active) {
        // Unmounted (or the source was hidden) while asking: don't strand the lease.
        if (reply?.item) void post({ action: 'release', id: reply.item.id });
        phase = 'idle';
        return;
      }
      if (!reply?.item) {
        phase = 'idle';
        return;
      }
      const item = reply.item;
      maxSeconds = reply.maxSeconds;
      current = item;
      begun = false;
      const clip = new Audio(`/api/tts/${apiKey}/audio/${encodeURIComponent(item.id)}`);
      clip.preload = 'auto';
      clip.volume = gain(reply.volume);
      clip.onplaying = () => {
        if (current?.id !== item.id) return;
        setShown(item);
        if (!begun) {
          begun = true;
          // Heard from now on: the stream pet (if there is one) shows it too.
          void post({ action: 'started', id: item.id });
          arm(item, ttsHardStopMs(item.durationMs, maxSeconds));
        }
      };
      clip.onended = () => finish(item, 'played');
      clip.onerror = () => finish(item, 'error');
      audio = clip;
      stateTimer = setInterval(() => void checkState(item), TTS_STATE_POLL_MS);
      arm(item, ttsHardStopMs(item.durationMs, maxSeconds) + LOAD_SLACK_MS);
      start(item);
    };

    // OBS: a source that isn't in the program output isn't heard, so hold the
    // queue (and give back what's playing) until it's live again. Don't wait
    // for the next poll when it comes back or is shown.
    const onActive = (event: Event) => {
      active = Boolean((event as CustomEvent<{ active?: boolean }>).detail?.active);
      if (active) void next();
      else if (current) giveBack(current);
    };
    const onVisible = (event: Event) => {
      if ((event as CustomEvent<{ visible?: boolean }>).detail?.visible) void next();
    };
    window.addEventListener('obsSourceActiveChanged', onActive);
    window.addEventListener('obsSourceVisibleChanged', onVisible);
    const poll = setInterval(() => void next(), TTS_OVERLAY_POLL_MS);
    void next();

    return () => {
      stopped = true;
      clearInterval(poll);
      clearTimeout(gapTimer);
      window.removeEventListener('obsSourceActiveChanged', onActive);
      window.removeEventListener('obsSourceVisibleChanged', onVisible);
      unlock.current = null;
      release();
    };
  }, [apiKey]);

  const pad = Math.round(size / 2);
  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: position === 'top' ? 'flex-start' : 'flex-end',
        alignItems: align === 'left' ? 'flex-start' : align === 'right' ? 'flex-end' : 'center',
        gap: 12,
        padding: pad,
        background: 'transparent',
        pointerEvents: 'none',
        fontFamily: 'system-ui, "Segoe UI", sans-serif',
      }}
    >
      {caption && shown && !ownColour && (
        // The words are extra: if they can't be drawn, the reading goes on.
        <KeepPlaying key={shown.id}>
          <SpokenSticker item={shown} size={size} align={align} />
        </KeepPlaying>
      )}
      {caption && shown && ownColour && (
        <div
          key={shown.id}
          style={{
            maxWidth: '92%',
            padding: `${Math.round(size * 0.35)}px ${Math.round(size * 0.6)}px`,
            borderRadius: Math.round(size * 0.45),
            background: 'rgba(12, 14, 28, 0.72)',
            border: '1px solid rgba(145, 70, 255, 0.45)',
            color,
            fontSize: size,
            lineHeight: 1.25,
            textAlign: align,
            textShadow: '0 2px 6px rgba(0, 0, 0, 0.6)',
            overflowWrap: 'anywhere',
            display: '-webkit-box',
            WebkitBoxOrient: 'vertical',
            WebkitLineClamp: 5,
            overflow: 'hidden',
            animation: 'tts-in 260ms ease-out',
          }}
        >
          <span style={{ fontWeight: 800, color: '#c9a8ff' }}>{shown.name}:</span>{' '}
          <span style={{ fontWeight: 600 }}>{shown.text}</span>
        </div>
      )}
      {needsClick && (
        <button
          type="button"
          onClick={() => unlock.current?.()}
          style={{
            pointerEvents: 'auto',
            minHeight: 44,
            padding: '8px 18px 9px',
            borderRadius: 16,
            border: `3px solid ${STICKER.outline}`,
            boxShadow: `0 4px 0 ${STICKER.outline}`,
            background: STICKER.cream,
            color: STICKER.text,
            fontFamily: streamAlertFontFamily('fredoka'),
            fontSize: 16,
            fontWeight: 600,
            cursor: 'pointer',
          }}
        >
          Click to enable TTS audio
        </button>
      )}
      <style>
        {'@keyframes tts-in{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}' +
          '@keyframes tts-bubble{0%{opacity:0;transform:scale(.4)}60%{opacity:1;transform:scale(1.04)}100%{opacity:1;transform:none}}' +
          '@keyframes tts-hopps-up{0%{opacity:0;transform:translateY(60%) scale(.8)}50%{opacity:1;transform:translateY(-9%) scale(.97,1.05)}74%{transform:scale(1.08,.9)}100%{opacity:1;transform:none}}' +
          '@keyframes tts-hopps-talk{0%,100%{transform:none}50%{transform:scale(1.03,.955)}}' +
          '.tts-hopps{transform-origin:50% 100%;animation:tts-hopps-up 520ms ease-out both}' +
          '.tts-hopps-in{transform-origin:50% 100%;animation:tts-hopps-talk 420ms 560ms ease-in-out infinite}' +
          // A source too short for him still shows all the words.
          `@media (max-height:${Math.round(size * 4.4)}px){.tts-hopps{display:none}}` +
          '@media (prefers-reduced-motion: reduce){@keyframes tts-in{from,to{opacity:1;transform:none}}@keyframes tts-bubble{from,to{opacity:1;transform:none}}.tts-hopps,.tts-hopps-in{animation:none}}'}
      </style>
    </div>
  );
}
