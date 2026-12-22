/**
 * The About text as a card: when it opens by greeting somebody ("Hey tadpoles!
 * 🐸 I'm Alex…"), the greeting is the heading and the rest the text.
 */
export function greeting(about: string): { title: string; text: string } {
  const found =
    /^([^\n.!?]{2,34}!+)[ \t]*((?:\p{Extended_Pictographic}\uFE0F?)*)\s+(\S[\s\S]*)$/u.exec(
      about.trim(),
    );
  if (!found) return { title: 'About me', text: about };
  const [, hello = '', emoji = '', text = ''] = found;
  return { title: emoji ? `${hello} ${emoji}` : hello, text };
}

/** "0:28" */
export function clipLength(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** The two biggest units that matter: "23 hours 26 minutes", never "0 days". */
export function untilParts(ms: number): { n: number; unit: string }[] {
  const minutes = Math.max(0, Math.ceil(ms / 60_000));
  const all: [number, string][] = [
    [Math.floor(minutes / 1440), 'day'],
    [Math.floor(minutes / 60) % 24, 'hour'],
    [minutes % 60, 'minute'],
  ];
  const first = all.findIndex(([n]) => n > 0);
  return all
    .slice(first < 0 ? 2 : first)
    .slice(0, 2)
    .map(([n, unit]) => ({ n, unit: n === 1 ? unit : `${unit}s` }));
}

/**
 * How much room a name takes in the big lettering, in average letters:
 * capitals, m and w are wider than the rest.
 */
export function nameLength(name: string): number {
  const wide = name.match(/[A-Z0-9mw_]/g)?.length ?? 0;
  return Math.max(8, Math.round(([...name].length + wide * 0.22) * 10) / 10);
}
