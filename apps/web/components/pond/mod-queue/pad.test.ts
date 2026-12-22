import { describe, expect, it } from 'vitest';
import { ttsQueueExpires } from '../../../lib/tts-queue';
import { secondsLeft } from './pad';

describe('secondsLeft', () => {
  const now = Date.UTC(2026, 11, 16, 20, 0);
  const after = (seconds: number) => ttsQueueExpires(now - (600 - seconds) * 1000, 10, now);

  it('reads back what ttsQueueExpires writes', () => {
    for (const seconds of [6, 45, 59, 60, 61, 270, 540]) {
      expect(secondsLeft(after(seconds))).toBe(seconds);
    }
    // From ten minutes up the words drop the seconds.
    expect(secondsLeft(ttsQueueExpires(now - 30_000, 60, now))).toBe(59 * 60);
    expect(secondsLeft(after(3))).toBe(0);
  });

  it('has no clock for a row without one, or for other words', () => {
    expect(secondsLeft(null)).toBeNull();
    expect(secondsLeft('expires in ')).toBeNull();
    expect(secondsLeft('soon')).toBeNull();
  });
});
