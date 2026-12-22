import type { PreviewPart } from '../../../lib/twitch-command-preview';

/** http(s) addresses only; trailing punctuation stays outside the link. */
const URL_PATTERN = /(https?:\/\/[^\s<>"']+[^\s<>"'.,!?;:)\]])/g;

/** Plain text with its web addresses as links (new tab), like chat shows them. */
function LinkedText({ text }: { text: string }) {
  return text.split(URL_PATTERN).map((piece, i) =>
    i % 2 === 1 ? (
      <a key={i} href={piece} target="_blank" rel="noopener noreferrer nofollow ugc">
        {piece}
        <span className="sr"> (opens in a new tab)</span>
      </a>
    ) : (
      piece
    ),
  );
}

/** A description or response preview: text with its links, and the variables as small labels. */
export function Parts({ parts }: { parts: PreviewPart[] }) {
  return parts.map((part, i) =>
    part.kind === 'text' ? (
      <LinkedText key={i} text={part.text} />
    ) : (
      <span key={i} className="cm-var">
        {part.label}
      </span>
    ),
  );
}
