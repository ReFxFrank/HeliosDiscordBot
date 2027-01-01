/** Colours, as they are picked and written down. */

/** Six digits, small letters: the one way a colour is kept in a project. */
export type Hex = `#${string}`;
/** Each 0 to 255. */
export type Rgb = readonly [number, number, number];
/** Hue in degrees, then how strong and how light it is, both 0 to 1. */
export type Hsv = readonly [number, number, number];

export const isHex = (text: string): text is Hex => /^#[0-9a-f]{6}$/.test(text);

/** What somebody typed or pasted, with or without the #, also the short way. */
export function readHex(text: string): Hex | null {
  const digits = text.trim().replace(/^#/, '').toLowerCase();
  const all = digits.length === 3 ? [...digits].map((d) => d + d).join('') : digits;
  const hex = `#${all}`;
  return isHex(hex) ? hex : null;
}

const byte = (n: number) => Math.min(255, Math.max(0, Math.round(n)));
export const hexOf = (rgb: Rgb): Hex =>
  `#${rgb.map((n) => byte(n).toString(16).padStart(2, '0')).join('')}`;
export const rgbOf = (hex: string): Rgb => {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

export function toHsv([r, g, b]: Rgb): Hsv {
  const most = Math.max(r, g, b);
  const range = most - Math.min(r, g, b);
  const turn = !range
    ? 0
    : most === r
      ? ((g - b) / range + 6) % 6
      : most === g
        ? (b - r) / range + 2
        : (r - g) / range + 4;
  return [turn * 60, most ? range / most : 0, most / 255];
}

export function fromHsv([h, s, v]: Hsv): Rgb {
  const at = (n: number) => {
    const k = (n + h / 60) % 6;
    return byte(255 * v * (1 - s * Math.max(0, Math.min(k, 4 - k, 1))));
  };
  return [at(5), at(3), at(1)];
}
