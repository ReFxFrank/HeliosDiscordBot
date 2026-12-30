/** Made-up content for the screens, until the real parts are built. */

/** An area of a layout, in percent of the picture. */
export interface Area {
  of: 'game' | 'cam';
  x: number;
  y: number;
  w: number;
  h: number;
  round?: boolean;
}

export interface SampleLayout {
  name: string;
  wide?: boolean;
  areas: Area[];
}

export const SAMPLE_LAYOUTS: readonly SampleLayout[] = [
  {
    name: 'Facecam on top',
    areas: [
      { of: 'cam', x: 0, y: 0, w: 100, h: 36 },
      { of: 'game', x: 0, y: 36, w: 100, h: 64 },
    ],
  },
  {
    name: 'Facecam below',
    areas: [
      { of: 'game', x: 0, y: 0, w: 100, h: 64 },
      { of: 'cam', x: 0, y: 64, w: 100, h: 36 },
    ],
  },
  {
    name: 'Small facecam',
    areas: [
      { of: 'game', x: 0, y: 0, w: 100, h: 100 },
      { of: 'cam', x: 25, y: 9, w: 50, h: 18 },
    ],
  },
  {
    name: 'Round facecam',
    areas: [
      { of: 'game', x: 0, y: 0, w: 100, h: 100 },
      { of: 'cam', x: 25, y: 8, w: 50, h: 28.1, round: true },
    ],
  },
  { name: 'Gameplay only', areas: [{ of: 'game', x: 0, y: 0, w: 100, h: 100 }] },
  { name: 'Facecam only', areas: [{ of: 'cam', x: 0, y: 0, w: 100, h: 100 }] },
  { name: 'Full picture', wide: true, areas: [{ of: 'game', x: 0, y: 0, w: 100, h: 100 }] },
  {
    name: 'Corner facecam',
    wide: true,
    areas: [
      { of: 'game', x: 0, y: 0, w: 100, h: 100 },
      { of: 'cam', x: 70, y: 64, w: 27, h: 31 },
    ],
  },
  {
    name: 'Side by side',
    wide: true,
    areas: [
      { of: 'game', x: 0, y: 0, w: 68, h: 100 },
      { of: 'cam', x: 68, y: 0, w: 32, h: 100 },
    ],
  },
];
