import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { REWARD_ALERT_SOUND_MAX_MS } from '@refx/shared';
import type * as SoundModule from './reward-alert-sound';

const SOUND = '/media/abcdefghij0123456789.mp3';

class FakeAudio {
  static made: FakeAudio[] = [];
  static refuse = false;
  volume = 1;
  playing = false;
  constructor(readonly src: string) {
    FakeAudio.made.push(this);
  }
  play() {
    if (FakeAudio.refuse) return Promise.reject(new Error('blocked'));
    this.playing = true;
    return Promise.resolve();
  }
  pause() {
    this.playing = false;
  }
  removeAttribute() {}
}

let gains: number[] = [];
const param = () => ({
  value: 0,
  setValueAtTime() {},
  exponentialRampToValueAtTime() {},
});

/** Just enough Web Audio for the chime; the first gain made is its volume. */
class FakeContext {
  state = 'running';
  currentTime = 0;
  destination = {};
  createGain() {
    const gain = param();
    Object.defineProperty(gain, 'value', { set: (v: number) => void gains.push(v) });
    return { gain, connect() {}, disconnect() {} };
  }
  createOscillator() {
    return { type: '', frequency: { value: 0 }, connect() {}, start() {}, stop() {} };
  }
}

let sounds: typeof SoundModule;
beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  FakeAudio.made = [];
  FakeAudio.refuse = false;
  gains = [];
  vi.stubGlobal('window', { AudioContext: FakeContext });
  vi.stubGlobal('Audio', FakeAudio);
  sounds = await import('./reward-alert-sound');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('a reward’s sound', () => {
  it('plays the chime by default, at both volumes together', () => {
    sounds.playRewardSound({ sound: '', soundVolume: 100 }, 60);
    sounds.playRewardSound({ sound: '', soundVolume: 50 }, 60);
    expect(FakeAudio.made).toHaveLength(0);
    expect(gains[0]).toBeCloseTo(0.22 * 0.6);
    expect(gains[1]).toBeCloseTo(0.22 * 0.3);
  });

  it('plays nothing for “No sound” or a volume of 0', () => {
    sounds.playRewardSound({ sound: 'none', soundVolume: 100 }, 60);
    sounds.playRewardSound({ sound: SOUND, soundVolume: 0 }, 60);
    sounds.playRewardSound({ sound: SOUND, soundVolume: 100 }, 0);
    expect(FakeAudio.made).toHaveLength(0);
    expect(gains).toHaveLength(0);
  });

  it('plays the upload instead of the chime, and stops it for the next alert', () => {
    sounds.playRewardSound({ sound: SOUND, soundVolume: 50 }, 80);
    const [first] = FakeAudio.made;
    expect(first).toMatchObject({ src: SOUND, playing: true });
    expect(first?.volume).toBeCloseTo(0.4);
    expect(gains).toHaveLength(0);
    sounds.playRewardSound({ sound: 'none', soundVolume: 100 }, 80);
    expect(first?.playing).toBe(false);
  });

  it('stops a long upload after the limit, and not the one after it', () => {
    sounds.playRewardSound({ sound: SOUND, soundVolume: 100 }, 80);
    vi.advanceTimersByTime(REWARD_ALERT_SOUND_MAX_MS - 1);
    expect(FakeAudio.made[0]?.playing).toBe(true);
    sounds.playRewardSound({ sound: SOUND, soundVolume: 100 }, 80);
    vi.advanceTimersByTime(REWARD_ALERT_SOUND_MAX_MS - 1);
    expect(FakeAudio.made[1]?.playing).toBe(true);
    vi.advanceTimersByTime(1);
    expect(FakeAudio.made[1]?.playing).toBe(false);
  });

  it('never throws when the browser blocks it', async () => {
    FakeAudio.refuse = true;
    expect(() => sounds.playRewardSound({ sound: SOUND, soundVolume: 100 }, 80)).not.toThrow();
    await vi.advanceTimersByTimeAsync(10);
    expect(() => sounds.stopRewardSound()).not.toThrow();
  });
});
