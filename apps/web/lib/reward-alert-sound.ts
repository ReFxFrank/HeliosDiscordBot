import {
  REWARD_ALERT_NO_SOUND,
  REWARD_ALERT_SOUND_MAX_MS,
  type TwitchRewardAlertBody,
} from '@refx/shared';

/**
 * The reward alert's chime: a soft three-note "bling" made on the spot with
 * Web Audio, like Bonk's sounds (no file to host or load). Used by the OBS
 * overlay and the Rewards page's ▶ button. Never throws: no audio (a server
 * render, an old browser, sound blocked until a click) just means no chime.
 */

let context: AudioContext | null = null;

function audioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!context || context.state === 'closed') context = new Ctor();
  if (context.state === 'suspended') void context.resume().catch(() => {});
  return context;
}

/** The notes (Hz) and when each starts (seconds): a rising major arpeggio. */
const NOTES: readonly [number, number][] = [
  [1046.5, 0],
  [1318.5, 0.09],
  [1568, 0.18],
];

/** How loud the chime is at 100%: gentle, under most alert sounds. */
const PEAK = 0.22;

/** Play the chime at `volume` percent (0 = silent). */
export function playRewardChime(volume: number): void {
  const level = Math.min(Math.max(Number(volume) || 0, 0), 100) / 100;
  if (level <= 0) return;
  try {
    const ctx = audioContext();
    if (!ctx) return;
    const master = ctx.createGain();
    master.gain.value = PEAK * level;
    master.connect(ctx.destination);
    const start = ctx.currentTime + 0.02;
    for (const [freq, at] of NOTES) {
      // A sine for the body plus a quiet octave above for the sparkle.
      for (const [type, mult, gain] of [
        ['sine', 1, 1],
        ['triangle', 2, 0.18],
      ] as const) {
        const osc = ctx.createOscillator();
        const env = ctx.createGain();
        osc.type = type;
        osc.frequency.value = freq * mult;
        const t = start + at;
        env.gain.setValueAtTime(0.0001, t);
        env.gain.exponentialRampToValueAtTime(gain, t + 0.012);
        env.gain.exponentialRampToValueAtTime(0.0001, t + 0.9);
        osc.connect(env);
        env.connect(master);
        osc.start(t);
        osc.stop(t + 0.95);
      }
    }
    setTimeout(() => master.disconnect(), 1_500);
  } catch {
    // No audio.
  }
}

/** The uploaded sound that's playing, so the next alert's can take over. */
let playing: { audio: HTMLAudioElement; timer: ReturnType<typeof setTimeout> } | null = null;

/** Stop the uploaded sound that's playing, if any. */
export function stopRewardSound(): void {
  if (!playing) return;
  const { audio, timer } = playing;
  playing = null;
  clearTimeout(timer);
  try {
    audio.pause();
    audio.removeAttribute('src');
  } catch {
    // Already gone.
  }
}

/**
 * Play a reward's sound: its upload, the chime, or nothing. `volume` is the
 * alerts' own volume in percent; the reward's goes on top. An upload plays to
 * its end, for REWARD_ALERT_SOUND_MAX_MS at most, unless the next alert starts
 * first. Never throws, like the chime.
 */
export function playRewardSound(
  { sound, soundVolume }: Pick<TwitchRewardAlertBody, 'sound' | 'soundVolume'>,
  volume: number,
): void {
  stopRewardSound();
  const percent = (value: number) => Math.min(Math.max(Number(value) || 0, 0), 100);
  const level = (percent(volume) * percent(soundVolume)) / 100;
  if (sound === REWARD_ALERT_NO_SOUND || level <= 0) return;
  if (!sound) return playRewardChime(level);
  if (typeof window === 'undefined') return;
  try {
    const audio = new Audio(sound);
    audio.volume = level / 100;
    playing = { audio, timer: setTimeout(stopRewardSound, REWARD_ALERT_SOUND_MAX_MS) };
    void audio.play().catch(() => {
      // Blocked, or the file is gone: no sound.
    });
  } catch {
    // No audio.
  }
}

/** Wake the audio up from a click (browsers keep it off until then; OBS doesn't). */
export function unlockRewardChime(): void {
  try {
    audioContext();
  } catch {
    // No audio.
  }
}
