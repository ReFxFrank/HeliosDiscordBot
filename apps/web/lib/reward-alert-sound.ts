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

/** Wake the audio up from a click (browsers keep it off until then; OBS doesn't). */
export function unlockRewardChime(): void {
  try {
    audioContext();
  } catch {
    // No audio.
  }
}
