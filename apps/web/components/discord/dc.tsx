'use client';

import { useId, type KeyboardEvent, type ReactNode } from 'react';
import { AtSign, Hash } from 'lucide-react';
import { BRAND, type EmbedSpec } from '@refx/shared';
import './modules.css';

/** What a placeholder turns into. A value starting with "@" is drawn as a mention. */
export type Fills = Record<string, string>;

const fillPlain = (text: string, fills: Fills): string =>
  text.replace(/\{[a-zA-Z.]+\}/g, (token) => fills[token] ?? token);

/** The bits of Discord markdown the messages here use: bold, italics, code. */
function marks(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*\n]+\*)/g).map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4)
      return <b key={i}>{part.slice(2, -2)}</b>;
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2)
      return <code key={i}>{part.slice(1, -1)}</code>;
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2)
      return <em key={i}>{part.slice(1, -1)}</em>;
    return part;
  });
}

/** A message as Discord shows it, with its placeholders filled in. */
export function DcText({ text, fills = {} }: { text: string; fills?: Fills }) {
  // Split around the mentions first, so bold around one still reads.
  const mentions = Object.entries(fills).filter(([, value]) => value.startsWith('@'));
  const plain = Object.fromEntries(Object.entries(fills).filter(([, v]) => !v.startsWith('@')));
  const parts = text.split(/(\{[a-zA-Z.]+\})/g);
  const out: ReactNode[] = [];
  let run = '';
  const flush = (): void => {
    if (run) out.push(<span key={out.length}>{marks(fillPlain(run, plain))}</span>);
    run = '';
  };
  for (const part of parts) {
    const mention = mentions.find(([token]) => token === part);
    if (!mention) {
      run += part;
      continue;
    }
    flush();
    out.push(
      <span key={out.length} className="dc-at">
        {mention[1]}
      </span>,
    );
  }
  flush();
  return <div className="dx-text">{out}</div>;
}

export function DcChannel({
  name,
  dm,
  note,
  children,
}: {
  name: string;
  dm?: boolean;
  note?: string;
  children: ReactNode;
}) {
  const Icon = dm ? AtSign : Hash;
  return (
    <div className="dc">
      <div className="dc-top">
        <Icon aria-hidden className="i" size={18} />
        <span className="dx-name">{name}</span>
        {note && <small className="dx-note">{note}</small>}
      </div>
      {children}
    </div>
  );
}

/** One message from the bot. */
export function DcMessage({ children }: { children: ReactNode }) {
  return (
    <div className="dc-msg">
      <span className="dc-ava" aria-hidden>
        {BRAND.logo ? <img src={BRAND.logo} alt="" /> : BRAND.name.slice(0, 1)}
      </span>
      <span className="dc-who">
        <b>{BRAND.name}</b>
        <span className="dc-app">APP</span>
      </span>
      <div className="dx-body">{children}</div>
    </div>
  );
}

const hex = (color: string | undefined): string =>
  color && /^#?[0-9a-fA-F]{6}$/.test(color) ? `#${color.replace('#', '')}` : BRAND.colorHex;

const isLink = (url: string | null | undefined): url is string =>
  Boolean(url && /^https?:\/\//i.test(url.trim()));

export function DcEmbed({
  spec,
  fills = {},
  thumbnail,
  image,
  stamp,
}: {
  spec: EmbedSpec;
  fills?: Fills;
  thumbnail?: ReactNode;
  /** Takes the place of the spec's own large image. */
  image?: ReactNode;
  stamp?: boolean;
}) {
  const f = (text: string): string => fillPlain(text, fills);
  return (
    <div className="dc-embed" style={{ ['--c' as string]: hex(spec.color) }}>
      <div className="dx-embed-top">
        <div className="dx-embed-words">
          {spec.author?.name && (
            <span className="dx-author">
              {isLink(spec.author.iconUrl) && <img src={spec.author.iconUrl} alt="" />}
              <b>{f(spec.author.name)}</b>
            </span>
          )}
          {spec.title && <b className={spec.url ? 'dx-link' : undefined}>{f(spec.title)}</b>}
          {spec.description && <DcText text={spec.description} fills={fills} />}
        </div>
        {thumbnail}
      </div>
      {spec.fields && spec.fields.length > 0 && (
        <div className="dx-fields">
          {spec.fields.map((field, i) => (
            <div key={i} data-inline={field.inline}>
              <b>{f(field.name)}</b>
              <DcText text={field.value} fills={fills} />
            </div>
          ))}
        </div>
      )}
      {image ?? (isLink(spec.imageUrl) && <img className="dx-image" src={spec.imageUrl} alt="" />)}
      {(spec.footer || spec.timestamp || stamp) && (
        <small>
          {spec.footer ? f(spec.footer) : ''}
          {spec.footer && (spec.timestamp || stamp) ? ' • ' : ''}
          {spec.timestamp || stamp ? 'Today' : ''}
        </small>
      )}
    </div>
  );
}

/** Tabs with arrow keys; the page shows the panel that goes with `value`. */
export function Tabs<T extends string>({
  label,
  tabs,
  value,
  onChange,
}: {
  label: string;
  tabs: { id: T; name: string; badge?: string }[];
  value: T;
  onChange: (next: T) => void;
}) {
  const base = useId();
  function onKey(event: KeyboardEvent<HTMLDivElement>): void {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    // The page's motion layer also moves tabs with the arrows: don't step a second time.
    if (!step || event.defaultPrevented) return;
    event.preventDefault();
    const at = tabs.findIndex((t) => t.id === value);
    const next = tabs[(at + step + tabs.length) % tabs.length];
    if (!next) return;
    onChange(next.id);
    document.getElementById(`${base}-${next.id}`)?.focus();
  }
  return (
    <div className="n-tabs" role="tablist" aria-label={label} onKeyDown={onKey}>
      <span className="marker" data-marker="on" aria-hidden="true" />
      {tabs.map((tab) => (
        <button
          key={tab.id}
          id={`${base}-${tab.id}`}
          type="button"
          className="n-tab"
          role="tab"
          aria-selected={tab.id === value}
          tabIndex={tab.id === value ? 0 : -1}
          onClick={() => onChange(tab.id)}
        >
          {tab.name}
          {tab.badge && <span className="n-badge">{tab.badge}</span>}
        </button>
      ))}
    </div>
  );
}
