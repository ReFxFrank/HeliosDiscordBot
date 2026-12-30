import { sniffAudioType, sniffImageType } from '@refx/shared';
import type { Kind } from './model';

/** How much of a file's beginning tells what it is. */
export const SNIFF_BYTES = 64;

/**
 * What a file really is, from its first bytes; null when the editor doesn't
 * take it. Its name and what the browser says about it are never trusted.
 * SVGs are left out on purpose: they can carry scripts.
 */
export function sniffMedia(bytes: Uint8Array): { type: string; kinds: readonly Kind[] } | null {
  const ascii = (start: number, text: string) =>
    [...text].every((char, i) => bytes[start + i] === char.charCodeAt(0));

  const image = sniffImageType(bytes);
  if (image) return { type: image, kinds: ['image'] };
  if (ascii(4, 'ftyp')) {
    if (ascii(8, 'M4A') || ascii(8, 'M4B')) return { type: 'audio/mp4', kinds: ['audio'] };
    if (/^(avif|avis|heic|heix|mif1|msf1)/.test(String.fromCharCode(...bytes.subarray(8, 12)))) {
      return null;
    }
    // An MP4 can hold only sound, whatever its name says.
    return {
      type: ascii(8, 'qt') ? 'video/quicktime' : 'video/mp4',
      kinds: ['video', 'audio'],
    };
  }
  // Older QuickTime files begin with one of their other boxes.
  if (['moov', 'mdat', 'wide', 'free', 'skip'].some((box) => ascii(4, box))) {
    return { type: 'video/quicktime', kinds: ['video', 'audio'] };
  }
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    // MKV (OBS) and WebM begin the same; browsers read both.
    return { type: 'video/x-matroska', kinds: ['video', 'audio'] };
  }
  if (ascii(0, 'fLaC')) return { type: 'audio/flac', kinds: ['audio'] };
  // AAC without a container (ADTS).
  if (bytes[0] === 0xff && ((bytes[1] ?? 0) & 0xf6) === 0xf0) {
    return { type: 'audio/aac', kinds: ['audio'] };
  }
  const audio = sniffAudioType(bytes);
  return audio ? { type: audio, kinds: ['audio'] } : null;
}
