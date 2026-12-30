/** Made-up content for the screens, until the real parts are built. */

export type LineKind =
  'captions' | 'effects' | 'elements' | 'alerts' | 'video' | 'video-sound' | 'audios' | 'sounds';

export interface SampleLine {
  kind: LineKind;
  label: string;
  /** Has a volume and a mute of its own. */
  heard?: boolean;
  items: { name: string; from: number; to: number }[];
}

export const SAMPLE_SECONDS = 34;
/** Where the playhead stands. */
export const SAMPLE_AT = 6.4;

export const SAMPLE_LINES: readonly SampleLine[] = [
  {
    kind: 'captions',
    label: 'Captions',
    items: [
      { name: 'chat, what was that', from: 0.6, to: 3.2 },
      { name: 'did you hear it too?', from: 3.6, to: 7.4 },
      { name: 'NOPE nope nope', from: 13, to: 17.5 },
      { name: 'I live here now', from: 22, to: 26.4 },
    ],
  },
  {
    kind: 'effects',
    label: 'Effects',
    items: [
      { name: 'Zoom to', from: 5, to: 8.5 },
      { name: 'Shake', from: 13, to: 14.8 },
    ],
  },
  {
    kind: 'elements',
    label: 'Elements',
    items: [
      { name: 'Twitch tag', from: 0, to: 10 },
      { name: 'Lily pad', from: 18, to: 24 },
    ],
  },
  { kind: 'alerts', label: 'Alerts', items: [{ name: 'New follower', from: 19, to: 23 }] },
  {
    kind: 'video',
    label: 'Video',
    items: [
      { name: 'Swamp house, part 1', from: 0, to: 12.4 },
      { name: 'Swamp house, part 2', from: 12.6, to: 34 },
    ],
  },
  {
    kind: 'video-sound',
    label: 'Video sound',
    heard: true,
    items: [
      { name: 'Part 1', from: 0, to: 12.4 },
      { name: 'Part 2', from: 12.6, to: 34 },
    ],
  },
  {
    kind: 'audios',
    label: 'Audios',
    heard: true,
    items: [{ name: 'Night pond', from: 0, to: 26 }],
  },
  {
    kind: 'sounds',
    label: 'Sounds',
    heard: true,
    items: [
      { name: 'Whoosh', from: 12, to: 13.6 },
      { name: 'Ribbit', from: 19, to: 21 },
    ],
  },
];

export const SAMPLE_VODS = [
  { title: 'Spooky swamp night, come hang', when: 'Dec 28', length: '4:12:08', edited: true },
  { title: 'Minecraft Monday with chat', when: 'Dec 28', length: '3:40:51' },
  { title: 'Cozy farm and yapping', when: 'Dec 26', length: '2:58:17' },
  { title: 'Horror games until I cry', when: 'Dec 23', length: '5:03:44', edited: true },
  { title: 'Wrapping presents, badly', when: 'Dec 21', length: '2:21:30' },
  { title: 'Pond building day 9', when: 'Dec 19', length: '3:15:02' },
  { title: 'Frog facts and a boss fight', when: 'Dec 17', length: '4:44:19' },
  { title: 'Late night puzzle stream', when: 'Dec 16', length: '1:52:36' },
];

export const SAMPLE_PROJECTS = [
  { title: 'Swamp house jump scare', when: 'Edited today', exported: false },
  { title: 'Chat picks my outfit', when: 'Edited yesterday', exported: true },
  { title: 'Boss fight in one breath', when: 'Edited Dec 24', exported: true },
  { title: 'Pond tour', when: 'Edited Dec 20', exported: false },
];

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

export const SAMPLE_ELEMENTS = [
  { name: 'Twitch tag', art: 'peek' },
  { name: 'Lily pad', art: 'pad' },
  { name: 'Lotus', art: 'lotus' },
  { name: 'Dragonfly', art: 'dragonfly' },
  { name: 'Mushroom', art: 'mushroom' },
  { name: 'Star', art: 'star' },
  { name: 'Duck', art: 'duck' },
  { name: 'Ribbit', art: 'ribbit' },
  { name: 'Blossom', art: 'blossom' },
  { name: 'Boot', art: 'boot' },
  { name: 'Tomato', art: 'tomato' },
  { name: 'Gem', art: 'gem' },
] as const;

export const SAMPLE_COLLECTIONS = [
  { name: 'Twitch', count: 24 },
  { name: 'Stickers', count: 10 },
  { name: 'TikTok', count: 5 },
  { name: 'YouTube', count: 4 },
];

export const SAMPLE_AUDIOS = [
  { name: 'Ribbit', length: '0:02' },
  { name: 'Whoosh', length: '0:01' },
  { name: 'Water drop', length: '0:01' },
  { name: 'Drum roll', length: '0:04' },
  { name: 'Record scratch', length: '0:02' },
  { name: 'Suspense', length: '0:07' },
  { name: 'Tiny clap', length: '0:03' },
  { name: 'Splash', length: '0:02' },
  { name: 'Night pond', length: '0:26' },
];
