'use client';

import { useLayoutEffect, useRef, useState, type Ref } from 'react';
import type { PublicCommand } from '../../../lib/twitch-public-commands';
import { Art } from '../art';
import { pond } from '../pond';
import { priceAndNotes, whoLine } from './model';
import { Parts } from './parts';

export type ChatMessage =
  | { id: number; kind: 'me' | 'note' | 'hopps'; text: string }
  | { id: number; kind: 'answer'; command: PublicCommand; word: string; copied: boolean | null };

/*
 * The drawings are made once: a fresh <Art> element on every message would
 * have React write the SVG again, under the animation that is moving it.
 */
const HOPPS = <Art n="frog" wear="glasses" className="hopps" />;
const FLY = <Art n="fly" />;
const COIN = <Art n="ribbit" />;
const ITEMS = (['tomato', 'duck', 'boot', 'fish'] as const).map((n) => (
  <span key={n} className="cm-item">
    <Art n={n} />
  </span>
));

/** Hopps in small, beside what they say. A still drawing: a long chat stays cheap. */
const AVATAR = (
  <span className="cm-ava" aria-hidden="true">
    <svg className="art" viewBox="-4 -34 248 158" focusable="false">
      <g stroke="#4a2c24" strokeWidth="16" strokeLinejoin="round" fill="#8dbb73">
        <circle cx="76" cy="62" r="34" />
        <circle cx="164" cy="62" r="34" />
        <path d="M20 140 C20 92 62 66 120 66 C178 66 220 92 220 140 Z" />
      </g>
      <g fill="#8dbb73">
        <circle cx="76" cy="62" r="30" />
        <circle cx="164" cy="62" r="30" />
      </g>
      <circle cx="76" cy="64" r="15" fill="#4a2c24" />
      <circle cx="164" cy="64" r="15" fill="#4a2c24" />
      <path
        d="M100 106 q20 16 40 0 M104 62 q16 -9 32 0"
        fill="none"
        stroke="#4a2c24"
        strokeWidth="9"
        strokeLinecap="round"
      />
    </svg>
  </span>
);

function Answer({
  message,
  currency,
}: {
  message: Extract<ChatMessage, { kind: 'answer' }>;
  currency: string;
}) {
  const { command, word, copied } = message;
  const { cost, notes } = priceAndNotes(command, currency);
  return (
    <div className="cm-b">
      <p>
        <Parts parts={command.parts} />
      </p>
      <p className="cm-facts">
        {cost && `Costs ${cost} ${currency}. `}
        {whoLine(command.permission)}
        {notes.length > 0 && ` ${notes.join(', ')}.`}
      </p>
      {copied !== null && (
        <p className="cm-facts is-next">
          {copied ? `Copied ${word}. Paste it in Twitch chat.` : `Type ${word} in Twitch chat.`}
        </p>
      )}
    </div>
  );
}

/** The small chat scene: Hopps on the roof, what was said, and a box to look a command up. */
export function PracticeChat({
  ref,
  messages,
  thinking,
  currency,
  words,
  tips,
  onSay,
}: {
  ref: Ref<HTMLDivElement>;
  messages: ChatMessage[];
  thinking: boolean;
  currency: string;
  /** Every command that viewers can use, for suggestions while typing. */
  words: string[];
  /** Suggested when nothing is typed. */
  tips: string[];
  onSay: (text: string, from: Element | null) => void;
}) {
  const [text, setText] = useState('');
  const log = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = log.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, thinking]);

  const typed = text.trim().toLowerCase().replace(/^!/, '').split(/\s/)[0] ?? '';
  const shown = text.trim()
    ? words.filter((w) => typed && w.toLowerCase().startsWith(typed)).slice(0, 4)
    : tips;

  return (
    <div className="cm-chat" id="pond-chat" ref={ref}>
      <span
        className="cm-hopps"
        data-in="drop"
        style={{ ['--d' as string]: '0.25s' }}
        onPointerDown={(e) => pond.hop(e.currentTarget.querySelector('.hopps'), { h: 40 })}
      >
        {HOPPS}
      </span>
      <span className="cm-sky" aria-hidden="true">
        <span className="cm-fly">{FLY}</span>
        <span className="cm-coin">{COIN}</span>
        {ITEMS}
      </span>
      <div className="cm-win" data-in="sheet">
        <div className="cm-bar">
          <h2>Practice chat</h2>
        </div>
        <div className="cm-body" ref={log} tabIndex={0} role="log" aria-label="Practice chat">
          <p className="cm-note">Nothing you do here is sent to Twitch chat.</p>
          {messages.map((m) =>
            m.kind === 'me' ? (
              <div key={m.id} className="cm-me" data-in="pop">
                <p className="cm-who">You</p>
                <p className="cm-b">{m.text}</p>
              </div>
            ) : m.kind === 'note' ? (
              <p key={m.id} className="cm-note" data-in="fade">
                {m.text}
              </p>
            ) : (
              <div key={m.id} className="cm-msg" data-in="pop">
                {AVATAR}
                <div>
                  <p className="cm-who">Professor Hopps</p>
                  {m.kind === 'answer' ? (
                    <Answer message={m} currency={currency} />
                  ) : (
                    <p className="cm-b">{m.text}</p>
                  )}
                </div>
              </div>
            ),
          )}
          {thinking && (
            <div className="cm-msg" data-in="pop">
              {AVATAR}
              <div>
                <p className="cm-b">
                  <span className="sr">Professor Hopps is thinking</span>
                  <span className="cm-dots" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                  </span>
                </p>
              </div>
            </div>
          )}
        </div>
        <form
          className="cm-foot"
          onSubmit={(e) => {
            e.preventDefault();
            if (!text.trim()) return;
            onSay(text, null);
            setText('');
          }}
        >
          <div className="cm-tips">
            {shown.map((word) => (
              <button
                key={word}
                type="button"
                className="cm-tip"
                data-press="1"
                onClick={(e) => {
                  onSay(`!${word}`, e.currentTarget);
                  setText('');
                }}
              >
                !{word}
              </button>
            ))}
            {shown.length === 0 && text.trim() && (
              <span className="cm-nothing">No command starts like that.</span>
            )}
          </div>
          <div className="cm-type">
            <input
              className="d-input cm-in"
              type="text"
              autoComplete="off"
              spellCheck={false}
              maxLength={200}
              aria-label="Look up a command"
              placeholder="Type a !command"
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            <button type="submit" className="d-btn">
              Look up
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
