import { frogBoxRattles, type FrogBoxTiming, type FrogRarity } from './frog-box';

/**
 * The frog box's sounds, made on the spot with Web Audio like the reward chime
 * and Bonk (no files): a thump as the box lands, rattles, a pop, a ribbit, and
 * a little tune that grows with the rarity. Never throws: no audio just means
 * silence.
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

/** Wake the audio up from a click (browsers keep it off until then; OBS doesn't). */
export function unlockFrogBoxSound(): void {
  try {
    audioContext();
  } catch {
    // No audio.
  }
}

const PEAK = 0.24;

/** The tune per rarity: [Hz, seconds after the reveal]. A Shiny gets its own run on top. */
const TUNES: Readonly<Record<FrogRarity, readonly (readonly [number, number])[]>> = {
  common: [
    [523.3, 0],
    [659.3, 0.1],
  ],
  rare: [
    [523.3, 0],
    [659.3, 0.1],
    [784, 0.2],
  ],
  epic: [
    [523.3, 0],
    [659.3, 0.1],
    [784, 0.2],
    [1046.5, 0.32],
  ],
  legendary: [
    [392, 0],
    [523.3, 0.14],
    [659.3, 0.28],
    [784, 0.42],
    [1046.5, 0.6],
    [1318.5, 0.6],
    [1568, 0.78],
  ],
};
const SHINY_RUN: readonly (readonly [number, number])[] = [
  [1046.5, 0],
  [1318.5, 0.07],
  [1568, 0.14],
  [2093, 0.21],
  [2637, 0.3],
];

/** Play one box's sounds on its own clock. Returns a stop (the box was cleared or replayed). */
export function playFrogBox(
  t: FrogBoxTiming,
  { rarity, merged, volume }: { rarity: FrogRarity; merged: boolean; volume: number },
): () => void {
  const level = Math.min(Math.max(Number(volume) || 0, 0), 100) / 100;
  if (level <= 0) return () => {};
  try {
    const ctx = audioContext();
    if (!ctx) return () => {};
    const master = ctx.createGain();
    master.gain.value = PEAK * level;
    master.connect(ctx.destination);
    const zero = ctx.currentTime + 0.03;

    const tone = (
      at: number,
      from: number,
      to: number,
      seconds: number,
      gain: number,
      type: OscillatorType = 'sine',
    ) => {
      const start = zero + at;
      const osc = ctx.createOscillator();
      const env = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(from, start);
      osc.frequency.exponentialRampToValueAtTime(to, start + seconds);
      env.gain.setValueAtTime(0.0001, start);
      env.gain.exponentialRampToValueAtTime(gain, start + 0.012);
      env.gain.exponentialRampToValueAtTime(0.0001, start + seconds);
      osc.connect(env);
      env.connect(master);
      osc.start(start);
      osc.stop(start + seconds + 0.05);
    };
    const note = (at: number, hz: number, gain = 0.8) => {
      tone(at, hz, hz, 0.8, gain);
      tone(at, hz * 2, hz * 2, 0.5, gain * 0.2, 'triangle');
    };

    const rattle = t.rattleAt / 1_000;
    const pop = t.popAt / 1_000;
    const reveal = t.revealAt / 1_000;
    // Landing.
    tone(rattle > 0.8 ? 0.55 : 0.24, 170, 62, 0.22, 1);
    // Rattling, at the shakes' own times.
    for (const shake of frogBoxRattles(t)) {
      for (let i = 0; i < 5; i++) {
        const at = (shake.at + (i * shake.ms) / 6) / 1_000;
        tone(at, i % 2 ? 420 : 330, 240, 0.055, 0.32, 'triangle');
      }
    }
    // The pop, then a two-part ribbit as the frog lands.
    tone(pop, 240, 940, 0.13, 1);
    tone(pop + 0.52, 150, 215, 0.1, 0.42, 'sawtooth');
    tone(pop + 0.64, 175, 290, 0.14, 0.42, 'sawtooth');
    for (const [hz, after] of TUNES[rarity]) note((merged ? pop : reveal) + 0.28 + after, hz);
    if (merged) for (const [hz, after] of SHINY_RUN) note(reveal - 0.1 + after, hz, 0.6);

    const done = setTimeout(() => master.disconnect(), t.endAt + 1_500);
    return () => {
      clearTimeout(done);
      // A quick fade: cutting a note dead clicks.
      master.gain.setTargetAtTime(0, ctx.currentTime, 0.012);
      setTimeout(() => master.disconnect(), 100);
    };
  } catch {
    return () => {};
  }
}
