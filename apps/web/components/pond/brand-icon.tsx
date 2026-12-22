import { clsx } from 'clsx';

/** Marks Lucide doesn't draw: the platforms, a solid play triangle and the lily pad. */
const MARKS = {
  twitch: {
    fill: true,
    d: 'M5 2 L3 6 V20 H7.5 V22.5 H10 L12.5 20 H16 L21 15 V2 Z M6.6 3.8 H19.2 V14.2 L16.1 17.3 H12 L9.5 19.8 V17.3 H6.6 Z M11 7 H13 V12 H11 Z M15.4 7 H17.4 V12 H15.4 Z',
  },
  discord: {
    fill: true,
    d: 'M7.4 5.4 C8.9 4.8 10.4 4.5 12 4.5 C13.6 4.5 15.1 4.8 16.6 5.4 C18.8 8.5 19.7 11.7 19.4 15.3 C18 16.4 16.5 17.1 15 17.5 L14.1 16 C14.9 15.7 15.6 15.3 16.3 14.8 C13.4 16.1 10.6 16.1 7.7 14.8 C8.4 15.3 9.1 15.7 9.9 16 L9 17.5 C7.5 17.1 6 16.4 4.6 15.3 C4.3 11.7 5.2 8.5 7.4 5.4 Z M8.2 11.7 a1.45 1.6 0 1 0 2.9 0 a1.45 1.6 0 1 0 -2.9 0 Z M12.9 11.7 a1.45 1.6 0 1 0 2.9 0 a1.45 1.6 0 1 0 -2.9 0 Z',
  },
  youtube: {
    fill: true,
    d: 'M3 7.6 C3 5.9 4.3 4.9 6 4.8 C10 4.5 14 4.5 18 4.8 C19.7 4.9 21 5.9 21 7.6 V16.4 C21 18.1 19.7 19.1 18 19.2 C14 19.5 10 19.5 6 19.2 C4.3 19.1 3 18.1 3 16.4 Z M10 8.8 V15.2 L15.5 12 Z',
  },
  tiktok: {
    fill: true,
    d: 'M14 3 H17 C17.3 5.2 18.7 6.6 21 6.9 V10 C19.4 10 18 9.5 17 8.7 V15 C17 18.3 14.5 21 11.2 21 C8 21 5.5 18.6 5.5 15.5 C5.5 12.3 8.2 9.8 11.5 10.1 V13.3 C9.9 13 8.6 14.1 8.6 15.5 C8.6 16.9 9.8 17.9 11.2 17.9 C12.8 17.9 14 16.7 14 15 Z',
  },
  x: { d: 'M4.5 4 L19.5 20 M19.5 4 L4.5 20' },
  instagram: {
    d: 'M8.5 3.5 H15.5 A5 5 0 0 1 20.5 8.5 V15.5 A5 5 0 0 1 15.5 20.5 H8.5 A5 5 0 0 1 3.5 15.5 V8.5 A5 5 0 0 1 8.5 3.5 Z M8 12 a4 4 0 1 0 8 0 a4 4 0 1 0 -8 0 M17.2 6.8 h.01',
  },
  bluesky: {
    fill: true,
    d: 'M12 11 C10.5 8 7 4.5 4.5 4.5 C3 4.5 3 6 3.2 7.5 C3.5 10 4.5 12 7.5 12.3 C5 12.8 4 14.5 5.5 16.5 C7.5 19 10 17.5 12 13.5 C14 17.5 16.5 19 18.5 16.5 C20 14.5 19 12.8 16.5 12.3 C19.5 12 20.5 10 20.8 7.5 C21 6 21 4.5 19.5 4.5 C17 4.5 13.5 8 12 11 Z',
  },
  kofi: {
    d: 'M4 7 H17 V13 C17 16 14.8 18.5 12 18.5 H9 C6.2 18.5 4 16 4 13 Z M17 8.6 H18.4 C19.9 8.6 21 9.7 21 11.1 C21 12.5 19.9 13.6 18.4 13.6 H17 M10.5 14.6 C8.6 13.4 7.8 12.5 7.8 11.4 C7.8 10 9.7 9.7 10.5 11.1 C11.3 9.7 13.2 10 13.2 11.4 C13.2 12.5 12.4 13.4 10.5 14.6 Z',
  },
  play: {
    fill: true,
    d: 'M8 5.6 C8 4.5 9.2 3.8 10.1 4.4 L19.6 10.6 C20.5 11.2 20.5 12.6 19.6 13.2 L10.1 19.5 C9.2 20.1 8 19.4 8 18.3 Z',
  },
  lily: { fill: true, d: 'M12 12 L14.03 2.46 A9.75 9.75 0 1 0 18 4.32 Z' },
} as const satisfies Record<string, { d: string; fill?: boolean }>;

export type BrandIconName = keyof typeof MARKS;

export function BrandIcon({
  n,
  size = 20,
  className,
}: {
  n: BrandIconName;
  size?: number;
  className?: string;
}) {
  const mark: { d: string; fill?: boolean } = MARKS[n];
  return (
    <svg
      className={clsx('i', className)}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden
      focusable="false"
      fill={mark.fill ? 'currentColor' : 'none'}
      stroke={mark.fill ? undefined : 'currentColor'}
      strokeWidth={mark.fill ? undefined : 2}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={mark.d} fillRule={mark.fill ? 'evenodd' : undefined} />
    </svg>
  );
}
