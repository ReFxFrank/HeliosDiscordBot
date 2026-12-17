import { RAID_PARTY, type RaidPartyTrack } from '@refx/shared';
import { playRewardChime, unlockRewardChime } from './reward-alert-sound';

/**
 * Sound for Stream Alerts and the Raid Party, in the browser. Plain
 * HTMLAudioElements for both alert sounds and party music: they stream
 * with range requests, need no decoding up front and have no size limit
 * (unlike Bonk's Web Audio buffers). A sound with no upload plays the
 * reward alerts' built-in chime.
 *
 * Nothing here throws: a blocked or missing sound just means silence, and
 * the caller still gets its "ended" so an alert never hangs.
 */

const FADE_STEP_MS = 50;
/** How long the built-in chime rings, for "until the sound ends". */
const CHIME_MS = 1_200;

/** master × item volume, both 0 to 100, as an element volume 0 to 1. */
export function streamAlertVolume(master: unknown, item: unknown): number {
  const pct = (value: unknown, fallback: number) =>
    Math.min(
      100,
      Math.max(0, typeof value === 'number' && Number.isFinite(value) ? value : fallback),
    );
  return Math.round((((pct(master, 80) / 100) * pct(item, 70)) / 100) * 1000) / 1000;
}

/** Wake sound up from a dashboard click (browsers block it until then; OBS doesn't). */
export function unlockStreamAlertAudio(): void {
  unlockRewardChime();
}

// ── Ducking: party music dips while an alert's sound plays ──────────────────

let ducks = 0;
const duckListeners = new Set<(ducked: boolean) => void>();

function setDuck(delta: 1 | -1): void {
  const before = ducks > 0;
  ducks = Math.max(0, ducks + delta);
  const after = ducks > 0;
  if (before !== after) for (const listener of duckListeners) listener(after);
}

/**
 * Duck the party music while something other than playStreamAlertSound
 * plays (an alert video's own sound). Returns the release, which only
 * counts once however often it's called.
 */
export function holdStreamAlertDuck(): () => void {
  setDuck(1);
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    setDuck(-1);
  };
}

/** Hear when alert sounds start and stop (returns the unsubscribe). */
export function onStreamAlertDuck(listener: (ducked: boolean) => void): () => void {
  duckListeners.add(listener);
  return () => duckListeners.delete(listener);
}

/** An alert sound is playing right now. */
export function streamAlertDucked(): boolean {
  return ducks > 0;
}

// ── Alert sounds ────────────────────────────────────────────────────────────

export interface StreamAlertSoundHandle {
  /** Stop it now (no "ended" after this). */
  stop(): void;
}

/**
 * Play an alert's sound after its delay: the upload at `url`, or the chime
 * when url is null. `muted` plays it silently (previews), so "until the
 * sound ends" still times the same. `onEnded` runs once when it's over,
 * failed or not.
 */
export function playStreamAlertSound(
  sound: { url: string | null; volume: number; delayMs: number },
  options: { masterVolume?: number; muted?: boolean; onEnded?: () => void } = {},
): StreamAlertSoundHandle {
  let done = false;
  let ducked = false;
  let audio: HTMLAudioElement | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const volume = streamAlertVolume(options.masterVolume, sound.volume);

  const finish = (notify: boolean) => {
    if (done) return;
    done = true;
    if (timer) clearTimeout(timer);
    timer = null;
    if (ducked) setDuck(-1);
    ducked = false;
    if (audio) {
      audio.onended = null;
      audio.onerror = null;
      try {
        audio.pause();
      } catch {
        // Already gone.
      }
      audio.removeAttribute('src');
      audio = null;
    }
    if (notify) options.onEnded?.();
  };

  const start = () => {
    timer = null;
    if (done) return;
    if (typeof window === 'undefined') return finish(true);
    if (!options.muted && volume > 0) {
      ducked = true;
      setDuck(1);
    }
    if (!sound.url) {
      if (!options.muted) playRewardChime(volume * 100);
      timer = setTimeout(() => finish(true), CHIME_MS);
      return;
    }
    try {
      audio = new Audio(sound.url);
      audio.preload = 'auto';
      audio.volume = volume;
      audio.muted = options.muted === true;
      audio.onended = () => finish(true);
      audio.onerror = () => finish(true);
      void audio.play().catch(() => finish(true));
    } catch {
      finish(true);
    }
  };

  const delay = Math.min(5000, Math.max(0, Number(sound.delayMs) || 0));
  if (delay > 0) timer = setTimeout(start, delay);
  else start();

  return { stop: () => finish(false) };
}

// ── Party music ─────────────────────────────────────────────────────────────

/** The track a party plays: the first, or one at random. */
export function pickPartyTrack<T>(
  tracks: readonly T[],
  pick: 'first' | 'random',
  random: () => number = Math.random,
): T | null {
  if (tracks.length === 0) return null;
  if (pick === 'random') {
    const index = Math.min(tracks.length - 1, Math.floor(Math.max(0, random()) * tracks.length));
    return tracks[index] ?? null;
  }
  return tracks[0] ?? null;
}

export interface PartyMusicHandle {
  /** Fade out over `ms` (or the set fade-out), then stop. Resolves when quiet. */
  fadeOut(ms?: number): Promise<void>;
  /** Stop at once. */
  stop(): void;
  /** Change the master volume (0 to 100) or mute. */
  setLevel(masterVolume: number, muted: boolean): void;
}

/**
 * Start a party's track with a fade in. It dips to RAID_PARTY.duckLevel while
 * an alert's sound plays (when `duck`). `onEnded` runs when a track that
 * doesn't loop reaches its end (for "end with the track"); `onError` when it
 * can't play at all.
 */
export function startPartyMusic(
  track: RaidPartyTrack | null,
  options: {
    fadeInMs: number;
    fadeOutMs: number;
    masterVolume?: number;
    muted?: boolean;
    duck?: boolean;
    onEnded?: () => void;
    /** The track couldn't load or play. */
    onError?: () => void;
  },
): PartyMusicHandle {
  let audio: HTMLAudioElement | null = null;
  let stopped = false;
  let fader: ReturnType<typeof setInterval> | null = null;
  let master = options.masterVolume ?? 80;
  let muted = options.muted === true;
  /** 0 to 1: where the fade is. */
  let fade = 0;
  let duckLevel = options.duck !== false && streamAlertDucked() ? RAID_PARTY.duckLevel : 1;
  let unsubscribe: (() => void) | null = null;

  const apply = () => {
    if (!audio || !track) return;
    const target = streamAlertVolume(master, track.volume) * fade * duckLevel;
    audio.volume = Math.min(1, Math.max(0, target));
    audio.muted = muted;
  };

  const clearFader = () => {
    if (fader) clearInterval(fader);
    fader = null;
  };

  const fadeTo = (to: number, ms: number, then?: () => void) => {
    clearFader();
    const from = fade;
    const steps = Math.max(1, Math.round(Math.max(0, ms) / FADE_STEP_MS));
    let step = 0;
    if (ms <= 0) {
      fade = to;
      apply();
      then?.();
      return;
    }
    fader = setInterval(() => {
      step += 1;
      fade = from + ((to - from) * step) / steps;
      apply();
      if (step >= steps) {
        clearFader();
        then?.();
      }
    }, FADE_STEP_MS);
  };

  const stop = () => {
    if (stopped) return;
    stopped = true;
    clearFader();
    unsubscribe?.();
    unsubscribe = null;
    if (audio) {
      audio.onended = null;
      audio.onerror = null;
      try {
        audio.pause();
      } catch {
        // Already gone.
      }
      audio.removeAttribute('src');
      audio = null;
    }
  };

  if (track && typeof window !== 'undefined') {
    try {
      audio = new Audio(track.url);
      audio.preload = 'auto';
      audio.loop = track.loop;
      audio.volume = 0;
      audio.muted = muted;
      const startAt = Math.min(RAID_PARTY.startAtMax, Math.max(0, track.startAt));
      if (startAt > 0) {
        const seek = () => {
          try {
            if (audio) audio.currentTime = startAt;
          } catch {
            // Not seekable: start from the top.
          }
        };
        if (audio.readyState >= 1) seek();
        else audio.addEventListener('loadedmetadata', seek, { once: true });
      }
      audio.onended = () => {
        if (!stopped) options.onEnded?.();
      };
      audio.onerror = () => {
        if (!stopped) options.onError?.();
      };
      void audio.play().catch(() => {
        if (!stopped) options.onError?.();
      });
      if (options.duck !== false) {
        unsubscribe = onStreamAlertDuck((ducked) => {
          duckLevel = ducked ? RAID_PARTY.duckLevel : 1;
          apply();
        });
      }
      fadeTo(1, options.fadeInMs);
    } catch {
      audio = null;
    }
  }

  return {
    fadeOut: (ms) =>
      new Promise<void>((resolve) => {
        if (stopped || !audio) {
          stop();
          resolve();
          return;
        }
        fadeTo(0, ms ?? options.fadeOutMs, () => {
          stop();
          resolve();
        });
      }),
    stop,
    setLevel: (volume, mute) => {
      master = volume;
      muted = mute;
      apply();
    },
  };
}
