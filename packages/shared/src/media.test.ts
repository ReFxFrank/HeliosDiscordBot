import { describe, expect, it } from 'vitest';
import {
  formatBytes,
  MEDIA_AUDIO_ACCEPT,
  MEDIA_AUDIO_MAX_BYTES,
  MEDIA_MAX_BYTES,
  mediaPath,
  parseMediaFileName,
  sniffAudioType,
  sniffImageType,
} from './media';

const bytes = (...values: (number | string)[]): Uint8Array =>
  Uint8Array.from(
    values.flatMap((value) =>
      typeof value === 'string' ? [...value].map((char) => char.charCodeAt(0)) : [value],
    ),
  );

describe('sniffImageType', () => {
  it('recognises the four supported formats from their first bytes', () => {
    expect(sniffImageType(bytes(0x89, 'PNG', 0x0d, 0x0a, 0x1a, 0x0a))).toBe('image/png');
    expect(sniffImageType(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe('image/jpeg');
    expect(sniffImageType(bytes('GIF89a'))).toBe('image/gif');
    expect(sniffImageType(bytes('GIF87a'))).toBe('image/gif');
    expect(sniffImageType(bytes('RIFF', 0, 0, 0, 0, 'WEBPVP8 '))).toBe('image/webp');
  });

  it('refuses anything else, whatever it is called', () => {
    expect(sniffImageType(bytes('<!doctype html><script>'))).toBeNull();
    expect(sniffImageType(bytes('<svg xmlns="http://www.w3.org/2000/svg">'))).toBeNull();
    expect(sniffImageType(bytes('RIFF', 0, 0, 0, 0, 'WAVE'))).toBeNull();
    expect(sniffImageType(new Uint8Array())).toBeNull();
  });
});

describe('sniffAudioType', () => {
  it('recognises MP3 (tagged or bare), Ogg and WAV from their first bytes', () => {
    expect(sniffAudioType(bytes('ID3', 4, 0, 0))).toBe('audio/mpeg');
    // MPEG-1 Layer III frame headers, without and with CRC.
    expect(sniffAudioType(bytes(0xff, 0xfb, 0x90, 0x64))).toBe('audio/mpeg');
    expect(sniffAudioType(bytes(0xff, 0xfa, 0x90, 0x64))).toBe('audio/mpeg');
    // MPEG-2 Layer III.
    expect(sniffAudioType(bytes(0xff, 0xf3, 0x48, 0xc4))).toBe('audio/mpeg');
    expect(sniffAudioType(bytes('OggS', 0, 2))).toBe('audio/ogg');
    expect(sniffAudioType(bytes('RIFF', 0x24, 0, 0, 0, 'WAVEfmt '))).toBe('audio/wav');
  });

  it('refuses images, AAC (ADTS), markup and empty files', () => {
    // JPEG also starts with 0xFF, but isn't an MPEG frame header.
    expect(sniffAudioType(bytes(0xff, 0xd8, 0xff, 0xe0))).toBeNull();
    expect(sniffAudioType(bytes(0x89, 'PNG', 0x0d, 0x0a, 0x1a, 0x0a))).toBeNull();
    expect(sniffAudioType(bytes('GIF89a'))).toBeNull();
    expect(sniffAudioType(bytes('RIFF', 0, 0, 0, 0, 'WEBPVP8 '))).toBeNull();
    // ADTS (AAC) shares the sync bits, but its layer bits are 00.
    expect(sniffAudioType(bytes(0xff, 0xf1, 0x50, 0x80))).toBeNull();
    expect(sniffAudioType(bytes(0xff, 0xf9, 0x50, 0x80))).toBeNull();
    expect(sniffAudioType(bytes('<!doctype html><script>'))).toBeNull();
    expect(sniffAudioType(bytes('RIFF', 0, 0, 0, 0, 'AVI '))).toBeNull();
    expect(sniffAudioType(new Uint8Array())).toBeNull();
    expect(sniffAudioType(bytes(0xff, 0x00))).toBeNull();
  });

  it('is a separate list from the images, so neither kind of field takes the other', () => {
    expect(sniffImageType(bytes('ID3', 4, 0, 0))).toBeNull();
    expect(sniffImageType(bytes('OggS', 0, 2))).toBeNull();
    expect(sniffImageType(bytes(0xff, 0xfb, 0x90, 0x64))).toBeNull();
  });

  it('keeps sounds small and lets the file chooser pick them', () => {
    expect(MEDIA_AUDIO_MAX_BYTES).toBe(1024 * 1024);
    expect(MEDIA_AUDIO_MAX_BYTES).toBeLessThan(MEDIA_MAX_BYTES);
    for (const accepted of ['.mp3', '.ogg', '.wav', 'audio/mpeg', 'audio/ogg', 'audio/wav']) {
      expect(MEDIA_AUDIO_ACCEPT.split(',')).toContain(accepted);
    }
  });
});

describe('media paths', () => {
  it('round-trips an id through its public path', () => {
    const id = 'cmhx2k9z80000abcdefghijkl';
    expect(mediaPath(id, 'image/jpeg')).toBe(`/media/${id}.jpg`);
    expect(parseMediaFileName(`${id}.jpg`)).toBe(id);
  });

  it('gives each image and sound type its extension', () => {
    const id = 'cmhx2k9z80000abcdefghijkl';
    expect(mediaPath(id, 'image/png')).toBe(`/media/${id}.png`);
    expect(mediaPath(id, 'image/gif')).toBe(`/media/${id}.gif`);
    expect(mediaPath(id, 'image/webp')).toBe(`/media/${id}.webp`);
    expect(mediaPath(id, 'audio/mpeg')).toBe(`/media/${id}.mp3`);
    expect(mediaPath(id, 'audio/ogg')).toBe(`/media/${id}.ogg`);
    expect(mediaPath(id, 'audio/wav')).toBe(`/media/${id}.wav`);
  });

  it('reads sound file names back too', () => {
    const id = 'cmhx2k9z80000abcdefghijkl';
    for (const ext of ['mp3', 'ogg', 'wav']) expect(parseMediaFileName(`${id}.${ext}`)).toBe(id);
    expect(parseMediaFileName(mediaPath(id, 'audio/mpeg').slice('/media/'.length))).toBe(id);
  });

  it('rejects names that are not ours', () => {
    expect(parseMediaFileName('../../etc/passwd')).toBeNull();
    expect(parseMediaFileName('cmhx2k9z80000abcdefghijkl.svg')).toBeNull();
    expect(parseMediaFileName('cmhx2k9z80000abcdefghijkl.m4a')).toBeNull();
    expect(parseMediaFileName('cmhx2k9z80000abcdefghijkl.mp3.html')).toBeNull();
    expect(parseMediaFileName('CMHX2K9Z80000ABCDEFGHIJKL.mp3')).toBeNull();
    expect(parseMediaFileName('short.png')).toBeNull();
    expect(parseMediaFileName('short.mp3')).toBeNull();
  });
});

describe('formatBytes', () => {
  it('reads naturally', () => {
    expect(formatBytes(500)).toBe('500 B');
    expect(formatBytes(2048)).toBe('2 KB');
    expect(formatBytes(8 * 1024 * 1024)).toBe('8.0 MB');
  });
});
