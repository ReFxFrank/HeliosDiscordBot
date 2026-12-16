/**
 * Shows a custom command's response on the public commands page without its
 * innards: each `$(variable …)` becomes a short label ("user", "web lookup"),
 * so arguments such as a $(customapi) address never reach the page.
 */

export type PreviewPart = { kind: 'text'; text: string } | { kind: 'var'; label: string };

/** Friendlier names for variables people see on the page. */
const LABELS: Record<string, string> = {
  user: 'user',
  touser: 'target user',
  customapi: 'web lookup',
  urlfetch: 'web lookup',
  query: 'message',
  count: 'counter',
  getcount: 'counter',
  random: 'random number',
  pick: 'random pick',
  randomchatter: 'random chatter',
  echo: 'text',
  urlencode: 'text',
  pointsname: 'points name',
  pointsrank: 'points rank',
  gamesplayed: 'games played',
  '8ball': 'magic 8-ball',
  dadjoke: 'dad joke',
  twitchemotes: 'emotes',
  '7tvemotes': '7TV emotes',
  bttvemotes: 'BTTV emotes',
  ffzemotes: 'FFZ emotes',
};

function labelFor(inner: string): string {
  const name = (inner.trim().split(/\s+/)[0] ?? '').toLowerCase();
  if (/^\d+$/.test(name)) return `word ${name}`;
  if (/^\d+:\d*$/.test(name)) return 'words';
  if (!/^[a-z0-9][a-z0-9_]{0,30}$/.test(name)) return 'variable';
  return LABELS[name] ?? name;
}

/** Index of the `)` closing the `(` at `start`, or -1. */
function closingParen(text: string, start: number): number {
  let depth = 1;
  for (let i = start + 1; i < text.length; i++) {
    const ch = text[i];
    if (ch === '(') depth++;
    else if (ch === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

export function previewResponse(template: string): PreviewPart[] {
  const parts: PreviewPart[] = [];
  let text = '';
  let i = 0;
  while (i < template.length) {
    if (template.startsWith('$(', i)) {
      const end = closingParen(template, i + 1);
      if (end !== -1) {
        if (text) parts.push({ kind: 'text', text });
        text = '';
        parts.push({ kind: 'var', label: labelFor(template.slice(i + 2, end)) });
        i = end + 1;
        continue;
      }
      // An unclosed $( would print as-is in chat, but its tail could hold an
      // address: stop showing the response there.
      if (text) parts.push({ kind: 'text', text });
      parts.push({ kind: 'var', label: 'variable' });
      return parts;
    }
    text += template[i];
    i++;
  }
  if (text) parts.push({ kind: 'text', text });
  return parts;
}
