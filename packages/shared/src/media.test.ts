import { describe, expect, it } from 'vitest';
import {
  formatBytes,
  formatBytesOver,
  MEDIA_AUDIO_ACCEPT,
  MEDIA_AUDIO_MAX_BYTES,
  MEDIA_MAX_BYTES,
  MEDIA_MAX_TOTAL_BYTES_PER_GUILD,
  MEDIA_MUSIC_MAX_BYTES,
  MEDIA_VIDEO_ACCEPT,
  MEDIA_VIDEO_MAX_BYTES,
  mediaAudioKind,
  mediaPath,
  parseMediaFileName,
  referencedMediaIds,
  sniffAudioType,
  sniffImageType,
  sniffVideoType,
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

/** An EBML header with the given DocType, the way WebM and Matroska files start. */
const EBML_START = [0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0xf7, 0x81, 0x01];
const ebml = (docType: string): Uint8Array =>
  bytes(...EBML_START, 0x42, 0x82, 0x80 | docType.length, docType, 0x42, 0x87, 0x81, 0x04);

describe('sniffVideoType', () => {
  it('recognises WebM from its EBML header and DocType', () => {
    expect(sniffVideoType(ebml('webm'))).toBe('video/webm');
  });

  it('refuses Matroska, images, sounds and broken headers', () => {
    expect(sniffVideoType(ebml('matroska'))).toBeNull();
    expect(sniffVideoType(bytes(0x1a, 0x45, 0xdf, 0xa3))).toBeNull();
    expect(sniffVideoType(bytes(0x89, 'PNG', 0x0d, 0x0a, 0x1a, 0x0a))).toBeNull();
    expect(sniffVideoType(bytes('OggS', 0, 2))).toBeNull();
    expect(sniffVideoType(bytes('<!doctype html>webm'))).toBeNull();
    expect(sniffVideoType(new Uint8Array())).toBeNull();
    // A DocType past the first 64 bytes isn't looked for.
    const padding = new Array<number>(70).fill(0);
    const late = bytes(0x1a, 0x45, 0xdf, 0xa3, ...padding, 0x42, 0x82, 0x84, 'webm');
    expect(sniffVideoType(late)).toBeNull();
  });

  it('is a separate list from images and sounds', () => {
    expect(sniffImageType(ebml('webm'))).toBeNull();
    expect(sniffAudioType(ebml('webm'))).toBeNull();
  });
});

describe('music and video limits', () => {
  it('gives music and video room, and raises the server total', () => {
    expect(MEDIA_MUSIC_MAX_BYTES).toBe(16 * 1024 * 1024);
    expect(MEDIA_VIDEO_MAX_BYTES).toBe(16 * 1024 * 1024);
    expect(MEDIA_MAX_TOTAL_BYTES_PER_GUILD).toBe(500 * 1024 * 1024);
    expect(MEDIA_VIDEO_ACCEPT.split(',')).toEqual(['.webm', 'video/webm']);
  });

  it('tells music from sounds by size', () => {
    expect(mediaAudioKind(MEDIA_AUDIO_MAX_BYTES)).toBe('sound');
    expect(mediaAudioKind(MEDIA_AUDIO_MAX_BYTES + 1)).toBe('music');
    expect(mediaAudioKind(1)).toBe('sound');
  });
});

describe('formatBytesOver', () => {
  it('never says a file over the limit is the same size as the limit', () => {
    const MB = 1024 * 1024;
    expect(formatBytesOver(MB + 1, MB)).toBe('just over 1.0 MB');
    expect(formatBytesOver(3.2 * MB, MB)).toBe('3.2 MB');
  });
});

describe('referencedMediaIds', () => {
  const a = 'cmhx2k9z80000abcdefghijkl';
  const b = 'cmhx2k9z80000abcdefghijkm';
  const c = 'cmhx2k9z80000abcdefghijkn';

  it('finds every /media/ address in nested JSON, with or without the host', () => {
    const config = {
      bonk: { sounds: [{ url: `/media/${a}.mp3` }] },
      streamAlerts: {
        alerts: [{ design: { media: { url: `https://dash.example.com/media/${b}.webm` } } }],
        raidParty: { music: { tracks: [{ url: `/media/${c}.ogg` }] } },
      },
      note: 'no media here',
      count: 3,
      empty: null,
    };
    expect([...referencedMediaIds(config)].sort()).toEqual([a, b, c]);
  });

  it('ignores lookalikes and stops on loops', () => {
    const looped: Record<string, unknown> = { text: `/media/${a}.svg /media/short.png` };
    looped.self = looped;
    expect(referencedMediaIds(looped).size).toBe(0);
    expect(referencedMediaIds(`/media/${a}.png and /media/${b}.wav`).size).toBe(2);
    expect(referencedMediaIds(`/media/${a}.webmx`).size).toBe(0);
  });

  it('adds to a set it is given, so several configs can be walked', () => {
    const ids = referencedMediaIds({ x: `/media/${a}.gif` });
    referencedMediaIds([`/media/${b}.mp3`], ids);
    expect([...ids].sort()).toEqual([a, b]);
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
    expect(mediaPath(id, 'video/webm')).toBe(`/media/${id}.webm`);
    expect(parseMediaFileName(`${id}.webm`)).toBe(id);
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
    expect(parseMediaFileName('cmhx2k9z80000abcdefghijkl.mkv')).toBeNull();
    expect(parseMediaFileName('cmhx2k9z80000abcdefghijkl.mp4')).toBeNull();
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
