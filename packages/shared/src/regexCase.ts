/**
 * Which characters a regex `i` flag treats as the same letter. The ReDoS
 * check needs a safe over-estimate (so it never misses an overlap), and the
 * linear-engine translation needs the exact classes (so a translated pattern
 * matches the same text as the original).
 *
 * Built lazily from the runtime's own Unicode data (toLowerCase/toUpperCase and
 * the regex engine), so it can't drift from what the engine actually does.
 */

/** No character above this has a case mapping (Adlam, U+1E943, is the last). */
const CASED_MAX = 0x1ffff;

/**
 * Simple case foldings that toLowerCase/toUpperCase don't link (their upper
 * case is several characters): ΐ/ΐ, ΰ/ΰ and ﬅ/ﬆ fold together under `iu`.
 */
const EXTRA_LINKS: readonly [number, number][] = [
  [0x390, 0x1fd3],
  [0x3b0, 0x1fe3],
  [0xfb05, 0xfb06],
];

let components: Map<number, readonly number[]> | null = null;

function buildComponents(): Map<number, readonly number[]> {
  const parent = new Map<number, number>();
  const find = (x: number): number => {
    let root = x;
    while ((parent.get(root) ?? root) !== root) root = parent.get(root) ?? root;
    // Path compression keeps later lookups flat.
    let node = x;
    while (node !== root) {
      const next = parent.get(node) ?? root;
      parent.set(node, root);
      node = next;
    }
    return root;
  };
  const link = (a: number, b: number) => {
    if (!parent.has(a)) parent.set(a, a);
    if (!parent.has(b)) parent.set(b, b);
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };
  for (let cp = 0; cp <= CASED_MAX; cp++) {
    if (cp >= 0xd800 && cp <= 0xdfff) continue;
    const char = String.fromCodePoint(cp);
    for (const other of [char.toLowerCase(), char.toUpperCase()]) {
      if (other === char) continue;
      const code = other.codePointAt(0) ?? cp;
      // Only one-character mappings; "ß".toUpperCase() is "SS".
      if (String.fromCodePoint(code) === other) link(cp, code);
    }
  }
  for (const [a, b] of EXTRA_LINKS) link(a, b);

  const groups = new Map<number, number[]>();
  for (const cp of parent.keys()) {
    const root = find(cp);
    const list = groups.get(root) ?? [];
    list.push(cp);
    groups.set(root, list);
  }
  const out = new Map<number, readonly number[]>();
  for (const list of groups.values()) {
    list.sort((a, b) => a - b);
    for (const cp of list) out.set(cp, list);
  }
  return out;
}

/**
 * Every character the `i` flag could treat as the same letter as `cp`, with or
 * without `u` (cp included), or undefined when it has no case partners. An
 * over-estimate: "s", "S" and "ſ" come back together although only `iu` folds
 * "ſ" to "s".
 */
export function caseComponent(cp: number): readonly number[] | undefined {
  components ??= buildComponents();
  return components.get(cp);
}

/** `unicode`: the `u` flag's case folding. `legacy`: the rules without it. */
export type CaseFoldMode = 'unicode' | 'legacy';

const representatives: Partial<Record<CaseFoldMode, ReadonlyMap<number, number>>> = {};

/** The spec's Canonicalize() without the `u` flag. */
function legacyCanonical(cp: number): number {
  const upper = String.fromCharCode(cp).toUpperCase();
  if (upper.length !== 1) return cp;
  const code = upper.charCodeAt(0);
  // Non-ASCII never folds into ASCII (so "ſ" isn't "s" and "K" isn't "k").
  return cp >= 128 && code < 128 ? cp : code;
}

function pickRepresentative(members: number[]): number {
  // A lowercase member when there is one, so ordinary chat text mostly maps to itself.
  const lower = members.filter((cp) => {
    const char = String.fromCodePoint(cp);
    return char === char.toLowerCase() && char !== char.toUpperCase();
  });
  return Math.min(...(lower.length > 0 ? lower : members));
}

function buildRepresentatives(mode: CaseFoldMode): Map<number, number> {
  components ??= buildComponents();
  const out = new Map<number, number>();
  const seen = new Set<readonly number[]>();
  for (const group of components.values()) {
    if (seen.has(group)) continue;
    seen.add(group);
    const classes: number[][] = [];
    if (mode === 'legacy') {
      const byCanonical = new Map<number, number[]>();
      for (const cp of group) {
        if (cp > 0xffff) continue;
        const key = legacyCanonical(cp);
        byCanonical.set(key, [...(byCanonical.get(key) ?? []), cp]);
      }
      classes.push(...byCanonical.values());
    } else {
      // Split the over-estimate into the engine's real `iu` classes.
      for (const cp of group) {
        const char = String.fromCodePoint(cp);
        const home = classes.find((members) =>
          new RegExp(`^\\u{${(members[0] as number).toString(16)}}$`, 'iu').test(char),
        );
        if (home) home.push(cp);
        else classes.push([cp]);
      }
    }
    for (const members of classes) {
      if (members.length < 2) continue;
      const rep = pickRepresentative(members);
      for (const cp of members) out.set(cp, rep);
    }
  }
  return out;
}

/**
 * Maps each character that has case partners under `mode` to one fixed member
 * of its exact `i` equivalence class. Characters missing from the map only
 * match themselves.
 */
export function caseRepresentatives(mode: CaseFoldMode): ReadonlyMap<number, number> {
  return (representatives[mode] ??= buildRepresentatives(mode));
}

/**
 * Rewrite `text` so every character becomes its class representative: a
 * pattern translated for the linear engine (which has no `i` flag) then
 * matches it case-sensitively exactly as the original matched `text` with `i`.
 */
export function foldCase(text: string, mode: CaseFoldMode): string {
  const reps = caseRepresentatives(mode);
  let out = '';
  let from = 0;
  for (let i = 0; i < text.length;) {
    const cp = mode === 'unicode' ? (text.codePointAt(i) ?? 0) : text.charCodeAt(i);
    const width = cp > 0xffff ? 2 : 1;
    const rep = reps.get(cp);
    if (rep !== undefined && rep !== cp) {
      out += text.slice(from, i) + String.fromCodePoint(rep);
      from = i + width;
    }
    i += width;
  }
  return from === 0 ? text : out + text.slice(from);
}
