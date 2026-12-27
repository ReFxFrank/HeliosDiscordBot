import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TWITCH_TTS_VOICES } from '@refx/shared';
import { describe, expect, it } from 'vitest';
import { voiceHelloPath } from './hello';

const PUBLIC = fileURLToPath(new URL('../../../public', import.meta.url));

describe('the voices saying hello', () => {
  it.each(TWITCH_TTS_VOICES.map((voice) => voice.id))('%s has a short clip', (voice) => {
    const clip = readFileSync(join(PUBLIC, voiceHelloPath(voice)));
    expect(clip.toString('ascii', 0, 4)).toBe('RIFF');
    const seconds = (clip.length - 44) / clip.readUInt32LE(28);
    expect(seconds).toBeGreaterThan(0.3);
    expect(seconds).toBeLessThan(1.5);
  });

  it('has no two voices sharing a recording, and none left over', () => {
    const files = readdirSync(join(PUBLIC, 'voices'));
    expect(files.sort()).toEqual(TWITCH_TTS_VOICES.map((voice) => `${voice.id}.wav`).sort());
    const recordings = files.map((file) =>
      readFileSync(join(PUBLIC, 'voices', file)).toString('base64'),
    );
    expect(new Set(recordings).size).toBe(files.length);
  });
});
