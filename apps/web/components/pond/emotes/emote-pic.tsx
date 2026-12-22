import type { PublicEmote } from '../../../lib/twitch-emotes';

/**
 * The next size up on the same CDN (lib/twitch-emotes.ts hands out the 2x one),
 * for drawing large and for sharp screens. FFZ has no size every emote comes in,
 * so its address is left as it is.
 */
export function bigger(url: string): string {
  return url
    .replace(/(static-cdn\.jtvnw\.net\/.*)\/2\.0$/, '$1/3.0')
    .replace(/(cdn\.7tv\.app\/.*)\/2x\.webp$/, '$1/4x.webp')
    .replace(/(cdn\.betterttv\.net\/.*)\/2x$/, '$1/3x');
}

/**
 * One emote's picture, its size set so nothing jumps while it loads. Animated
 * Twitch emotes show their still frame to anyone who asked for less motion
 * (the other providers have no still one that is sure to be there).
 */
export function EmotePic({
  emote,
  size,
  large = false,
  className,
}: {
  emote: PublicEmote;
  /** The box it is drawn in, in pixels. */
  size: number;
  /** Always take the bigger file. */
  large?: boolean;
  className?: string;
}) {
  const big = bigger(emote.url);
  const src = large ? big : emote.url;
  const picture = (
    <img
      className={className}
      src={src}
      srcSet={!large && big !== emote.url ? `${emote.url} 1x, ${big} 2x` : undefined}
      alt=""
      width={size}
      height={size}
      loading="lazy"
      decoding="async"
    />
  );
  const still = src.replace(
    /(static-cdn\.jtvnw\.net\/emoticons\/v2\/[^/]+)\/animated\//,
    '$1/static/',
  );
  return emote.animated && still !== src ? (
    <picture>
      <source media="(prefers-reduced-motion: reduce)" srcSet={still} />
      {picture}
    </picture>
  ) : (
    picture
  );
}
