'use client';

import { memo, useId, useRef } from 'react';
import { Check, Copy, Shield } from 'lucide-react';
import type { PublicCommand } from '../../../lib/twitch-public-commands';
import { Art } from '../art';
import { priceAndNotes } from './model';
import { Parts } from './parts';

const COIN = <Art n="ribbit" w={19} />;

/**
 * One command. Pressing anywhere on it (the name is the button, for keyboards)
 * sends it to the practice chat and copies it; the small button only copies.
 */
export const CommandRow = memo(function CommandRow({
  command,
  currency,
  copied,
  onSay,
  onCopy,
}: {
  command: PublicCommand;
  currency: string;
  copied: boolean;
  onSay: (text: string, from: Element | null) => void;
  onCopy: (name: string, key: string) => void;
}) {
  const id = useId();
  const chip = useRef<HTMLButtonElement>(null);
  const { cost, notes } = priceAndNotes(command, currency);
  const kind = command.staff ? 'mods' : cost ? 'pays' : 'free';
  const hasMeta = Boolean(cost || command.permission || command.aliases.length || notes.length);

  return (
    <li className="cm-row" data-flip-id={command.key}>
      <div
        className="cm-go"
        data-press="1"
        onClick={(e) => {
          // Links keep their own job, and selecting this row's text is not a press.
          const on = e.target as Element;
          if (on.closest('a')) return;
          const text = window.getSelection();
          const selecting = text?.toString() && e.currentTarget.contains(text.anchorNode);
          if (selecting && !on.closest('button')) return;
          onSay(`!${command.name}`, chip.current);
        }}
      >
        <div className="cm-head">
          <button
            type="button"
            ref={chip}
            className="cm-name"
            data-kind={kind}
            title={`Copy !${command.name} and see what it does`}
            aria-describedby={id}
          >
            !{command.name}
          </button>
          {command.usage && <span className="cm-use">{command.usage}</span>}
        </div>
        <p className="cm-desc" id={id}>
          <Parts parts={command.parts} />
        </p>
        {hasMeta && (
          <p className="cm-meta">
            {cost && (
              <span>
                {COIN}
                <b className="num">{cost}</b>
                <span className="sr"> {currency}</span>
              </span>
            )}
            {command.permission && (
              <span>
                {command.staff && <Shield aria-hidden className="i" size={15} />}
                {command.permission}
              </span>
            )}
            {command.aliases.length > 0 && (
              <span>Also {command.aliases.map((a) => `!${a}`).join(', ')}</span>
            )}
            {notes.map((note) => (
              <span key={note}>{note}</span>
            ))}
          </p>
        )}
      </div>
      <button
        type="button"
        className="cm-copy"
        data-done={copied}
        title={`Copy !${command.name}`}
        aria-label={`Copy !${command.name}`}
        onClick={() => onCopy(command.name, command.key)}
      >
        {copied ? (
          <Check aria-hidden className="i" size={18} />
        ) : (
          <Copy aria-hidden className="i" size={18} />
        )}
      </button>
    </li>
  );
});
