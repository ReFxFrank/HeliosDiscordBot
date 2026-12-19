import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DECK_DEVICE_FIRMWARE_VERSION } from '@refx/shared';

/**
 * The published Frog Deck firmware (public/firmware/frog-deck, written by
 * firmware/frog-deck/build.mjs) has to agree with itself: a device installs
 * what ota.json names over Wi-Fi, and refuses a size or hash that's off.
 */
const dir = fileURLToPath(new URL('../public/firmware/frog-deck/', import.meta.url));
const readJson = (name: string): unknown => JSON.parse(readFileSync(join(dir, name), 'utf8'));

const ota = readJson('ota.json') as {
  version: string;
  path: string;
  size: number;
  sha256: string;
};
const manifest = readJson('manifest.json') as {
  version: string;
  builds: { parts: { path: string; offset: number }[] }[];
};

describe('published Frog Deck firmware', () => {
  it('has one version everywhere', () => {
    expect(ota.version).toMatch(DECK_DEVICE_FIRMWARE_VERSION);
    expect(manifest.version).toBe(ota.version);
    expect(readdirSync(dir).sort()).toEqual(
      [
        `frog-deck-${ota.version}.app.bin`,
        `frog-deck-${ota.version}.bin`,
        'manifest.json',
        'ota.json',
      ].sort(),
    );
    expect(manifest.builds[0]?.parts[0]?.path).toBe(`frog-deck-${ota.version}.bin`);
  });

  it('describes the wireless update file exactly', () => {
    expect(existsSync(join(dir, ota.path))).toBe(true);
    const app = readFileSync(join(dir, ota.path));
    expect(ota.size).toBe(app.length);
    expect(ota.sha256).toBe(createHash('sha256').update(app).digest('hex'));
    // An ESP32 app image that fits one of the two app slots (min_spiffs.csv).
    expect(app[0]).toBe(0xe9);
    expect(app.length).toBeLessThanOrEqual(0x1e0000);
  });

  it('is the same app as the one in the USB installer', () => {
    const app = readFileSync(join(dir, ota.path));
    const image = readFileSync(join(dir, `frog-deck-${ota.version}.bin`));
    expect(image.subarray(0x10000).equals(app)).toBe(true);
  });
});
