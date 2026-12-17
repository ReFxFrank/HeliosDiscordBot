import Link from 'next/link';
import { Glyph } from './art';

/**
 * The top bar's "Mods" button on the homepage and the froggo pages
 * (pond-shell.tsx), beside the Twitch button: the way in for the streamer and
 * her mods (the hub at /mods: Twitch sign-in, the mod tools, the dashboard),
 * so nobody has to keep those addresses. A quiet cream outline so the Twitch
 * button stays the one viewers notice. The visible word stays first in its
 * name (WCAG label in name); the rest is for screen readers.
 */
export function ModsButton({ href, current = false }: { href: string; current?: boolean }) {
  return (
    <Link
      href={href}
      prefetch={false}
      rel="nofollow"
      className="hp-btn hp-btn-cream hp-btn-sm hp-btn-mods"
      aria-current={current ? 'page' : undefined}
    >
      <Glyph name="shield" />
      Mods
      <span className="sr-only"> (mod and streamer sign-in)</span>
    </Link>
  );
}
