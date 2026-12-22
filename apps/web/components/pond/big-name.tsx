import type { CSSProperties } from 'react';
import { clsx } from 'clsx';

/**
 * Lettering that is cut into letters on the server, so it can drop in with the
 * page's very first picture (pond.css, "Arriving"). Screen readers and search
 * engines get the whole line once, in one piece.
 */

type Tag = 'h1' | 'h2' | 'h3' | 'p' | 'b' | 'span';

/** The same small tilt for the same letter on the server and in the browser. */
const tilt = (i: number) => ((i * 47) % 61) - 30;

/**
 * The insides of round letters: [left, top from the middle, wide, tall], in
 * em. Without them the brown backing shows through as a loose spot.
 */
const INSIDES: Record<string, [number, number, number, number]> = {
  A: [0.29, -0.04, 0.13, 0.13],
  B: [0.19, -0.16, 0.24, 0.37],
  C: [0.24, -0.115, 0.35, 0.285],
  D: [0.19, -0.16, 0.29, 0.37],
  O: [0.175, -0.17, 0.37, 0.39],
  P: [0.195, -0.165, 0.225, 0.19],
  Q: [0.175, -0.17, 0.37, 0.39],
  R: [0.195, -0.165, 0.225, 0.19],
  a: [0.175, 0.025, 0.19, 0.185],
  b: [0.19, 0.025, 0.19, 0.185],
  d: [0.175, 0.025, 0.19, 0.185],
  e: [0.19, -0.005, 0.175, 0.105],
  g: [0.17, 0.02, 0.185, 0.185],
  o: [0.175, 0.015, 0.21, 0.205],
  p: [0.185, 0.025, 0.185, 0.185],
  q: [0.17, 0.025, 0.19, 0.185],
  0: [0.175, -0.17, 0.21, 0.39],
};

function Chars({ text, filled = false }: { text: string; filled?: boolean }) {
  return [...text].map((c, i) => {
    const inside = filled ? INSIDES[c] : undefined;
    return (
      <span key={i} className="ch" style={{ '--n': i, '--t': `${tilt(i)}deg` } as CSSProperties}>
        {c}
        {inside && (
          <i
            style={{
              left: `${inside[0]}em`,
              top: `calc(50% + ${inside[1]}em)`,
              width: `${inside[2]}em`,
              height: `${inside[3]}em`,
            }}
          />
        )}
      </span>
    );
  });
}

/** The big die-cut lettering at the top of a page: cocoa edge, cream backing, pine letters. */
export function BigName({
  t,
  as: Tag = 'h1',
  id,
  className,
  style,
}: {
  t: string;
  as?: Tag;
  id?: string;
  className?: string;
  /** --size sets the lettering's size, --name its colour. */
  style?: CSSProperties;
}) {
  return (
    <Tag id={id} className={clsx('d-name', className)} style={style}>
      <b className="sr">{t}</b>
      <span className="n-a" aria-hidden>
        <Chars text={t} />
      </span>
      <span className="n-b" aria-hidden>
        <Chars text={t} filled />
      </span>
      <span className="n-c" aria-hidden>
        <Chars text={t} />
      </span>
    </Tag>
  );
}

/** A plain heading whose letters drop in one by one. */
export function Letters({
  t,
  as: Tag = 'span',
  className,
}: {
  t: string;
  as?: Tag;
  className?: string;
}) {
  let n = 0;
  return (
    <Tag className={className} data-in="letters">
      <b className="sr">{t}</b>
      {t.split(' ').map((word, i) => (
        <span key={i} aria-hidden>
          {i > 0 && ' '}
          <span style={{ whiteSpace: 'nowrap' }}>
            {[...word].map((c) => {
              const k = n++;
              return (
                <span
                  key={k}
                  className="ch"
                  style={
                    { display: 'inline-block', '--n': k, '--t': `${tilt(k)}deg` } as CSSProperties
                  }
                >
                  {c}
                </span>
              );
            })}
          </span>
        </span>
      ))}
    </Tag>
  );
}
