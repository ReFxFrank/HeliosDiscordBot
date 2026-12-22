'use client';

import { useLayoutEffect, useRef, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { Check, TriangleAlert, X } from 'lucide-react';
import { deckActionNeedsConfirm, isDeckIcon, type TwitchDeckButton } from '@refx/shared';
import { DECK_ARM_MS, deckButtonState, type DeckLive } from '../../../lib/frog-deck';
import { DECK_ICON_COMPONENTS } from '../../twitch/deck/deck-art';
import { deckButtonColors } from '../../twitch/deck/deck-form';
import { pond } from '../pond';
import { ignoreHeldKey, type DeckNote, type DeckTone } from './use-deck-presses';
import './deck-key.css';

/**
 * The Frog Deck's keys as people press them (the mods' page and the full
 * screen one): the streamer's own colours, icons and labels, a flag for what
 * each one is doing now, and how the last press on it went.
 */

const styles = (values: Record<`--${string}`, string | number>) => values as CSSProperties;

const DROPS = [8, 21, 35, 52, 66, 79, 92, 14, 44, 72];
const MARKS: Record<DeckTone, ReactNode> = {
  good: <Check strokeWidth={3.4} />,
  warn: <TriangleAlert strokeWidth={2.8} />,
  bad: <X strokeWidth={3.4} />,
};

/** The mood a press puts the frog in, by the picture on its key. */
export function moodOf(button: TwitchDeckButton | undefined): 'cry' | 'love' | 'angry' | null {
  switch (button?.icon) {
    case 'frown':
    case 'heart-crack':
      return 'cry';
    case 'heart':
      return 'love';
    case 'angry':
      return 'angry';
    default:
      return null;
  }
}

/** What an armed key asks for, and what the frog says about it. */
export function armedWords(button: TwitchDeckButton, whose: 'your' | 'the') {
  const starts = button.action.type === 'stream' && button.action.mode === 'start';
  return starts
    ? {
        key: 'Tap again to go live',
        frog: `This really starts ${whose} stream. Tap it again to go live.`,
      }
    : {
        key: 'Tap again to end stream',
        frog: `This really ends ${whose} stream. Tap it again to do it.`,
      };
}

/** Down and up again, like something soft. */
function thump(el: Element | null, delay = 0) {
  const gsap = pond.gsap;
  if (!el || !gsap || pond.still()) return;
  gsap.killTweensOf(el);
  gsap.timeline({ delay }).to(el, { scaleY: 0.86, scaleX: 1.04, y: 7, duration: 0.07 }).to(el, {
    scaleY: 1,
    scaleX: 1,
    y: 0,
    duration: 0.7,
    ease: 'elastic.out(1.1, 0.4)',
    clearProps: 'transform',
  });
}

/** The key whose scene is on air, if it is on this deck. */
export function onAirKey(buttons: readonly TwitchDeckButton[], live: DeckLive): string | null {
  return buttons.find((b) => b.action.type === 'scene' && deckButtonState(b, live).on)?.id ?? null;
}

/** "On air" is one sticker: when the scene changes it hops from the old key to the new one. */
function useAirHop(grid: RefObject<HTMLElement | null>, air: string | null) {
  const was = useRef(air);
  useLayoutEffect(() => {
    const from = was.current;
    was.current = air;
    const gsap = pond.gsap;
    if (!from || !air || from === air || !gsap || pond.still()) return;
    const cell = (id: string) => grid.current?.querySelector<HTMLElement>(`[data-key="${id}"]`);
    const old = cell(from);
    const now = cell(air);
    const flag = now?.querySelector('.fl');
    if (!old || !now || !flag) return;
    const a = old.getBoundingClientRect();
    const b = now.getBoundingClientRect();
    const x = a.right - b.right;
    const y = a.top - b.top;
    now.style.zIndex = '6';
    gsap.killTweensOf(flag);
    gsap
      .timeline({ onComplete: () => void (now.style.zIndex = '') })
      .fromTo(
        flag,
        { x, rotation: x > 0 ? 10 : -10 },
        { x: 0, rotation: 0, duration: 0.46, ease: 'power1.inOut' },
        0,
      )
      .fromTo(flag, { y }, { y: Math.min(y, 0) - 54, duration: 0.23, ease: 'power2.out' }, 0)
      .to(flag, { y: 0, duration: 0.23, ease: 'power2.in' }, 0.23)
      .fromTo(
        flag,
        { scaleY: 0.62, scaleX: 1.24 },
        {
          scaleY: 1,
          scaleX: 1,
          transformOrigin: '50% 100%',
          duration: 0.6,
          ease: 'elastic.out(1.1, 0.4)',
          clearProps: 'transform',
          immediateRender: false,
        },
        0.46,
      );
    thump(now.querySelector('.kw'), 0.44);
  }, [air, grid]);
}

/** Columns as the streamer set them; a phone folds the wide ones so every key stays easy to hit. */
export function deckColumns(columns: number): number {
  return Math.min(6, Math.max(3, Math.round(columns) || 4));
}

export function DeckKeys({
  buttons,
  columns,
  live,
  armed,
  busy,
  notes,
  onPress,
  children,
}: {
  buttons: readonly TwitchDeckButton[];
  columns: number;
  live: DeckLive;
  armed: string | null;
  busy: ReadonlySet<string>;
  notes: readonly DeckNote[];
  onPress: (button: TwitchDeckButton) => void;
  /** One more cell after the keys. */
  children?: ReactNode;
}) {
  const grid = useRef<HTMLUListElement>(null);
  const cols = deckColumns(columns);
  useAirHop(grid, onAirKey(buttons, live));
  // The last cell takes what is left of the last row, or a row of its own when that is too narrow.
  const rest = (per: number) => {
    const left = per - (buttons.length % per);
    return left >= 2 ? left : per;
  };
  return (
    <ul
      ref={grid}
      className="keys"
      aria-label="Deck buttons"
      style={styles({
        '--cols': cols,
        '--fold': Math.min(cols, 4),
        '--rest': rest(cols),
        '--rest-fold': rest(Math.min(cols, 4)),
        '--rest-phone': rest(3),
      })}
    >
      {buttons.map((button) => (
        <DeckKey
          key={button.id}
          button={button}
          live={live}
          armed={armed === button.id}
          busy={busy.has(button.id)}
          mark={notes.find((note) => note.buttonId === button.id)?.tone ?? null}
          onPress={onPress}
        />
      ))}
      {children}
    </ul>
  );
}

function DeckKey({
  button,
  live,
  armed,
  busy,
  mark,
  onPress,
}: {
  button: TwitchDeckButton;
  live: DeckLive;
  armed: boolean;
  busy: boolean;
  mark: DeckTone | null;
  onPress: (button: TwitchDeckButton) => void;
}) {
  const { action, icon } = button;
  const { on, badge } = deckButtonState(button, live);
  const colors = deckButtonColors(button.color);
  const Icon = isDeckIcon(icon) ? DECK_ICON_COMPONENTS[icon] : null;
  const toggle = action.type === 'mute' || action.type === 'source' || action.type === 'media';
  const alert = action.type === 'mute' || action.type === 'stream';
  const ask = armed && deckActionNeedsConfirm(action) ? armedWords(button, 'the').key : null;
  const rains = on && action.type === 'source' && (icon === 'rain' || icon.startsWith('🌧'));
  return (
    <li className="cell" data-key={button.id} data-in="drop">
      <div className="kw">
        <button
          type="button"
          className="key"
          data-press
          data-arm={ask ? 'true' : undefined}
          data-busy={busy ? 'true' : undefined}
          aria-busy={busy || undefined}
          aria-pressed={toggle ? on : undefined}
          aria-label={`${ask ? `${ask}: ` : ''}${button.label}${badge ? `, ${badge}` : ''}`}
          // An armed key wears its own warning colours (deck-key.css).
          style={
            ask
              ? styles({ '--arm': `${DECK_ARM_MS}ms` })
              : styles({ '--k': colors.face, '--k2': colors.edge, '--ki': colors.ink })
          }
          onKeyDown={ignoreHeldKey}
          onClick={(event) => {
            thump(event.currentTarget.parentElement);
            onPress(button);
          }}
        >
          {rains && (
            <span className="rn" aria-hidden>
              {DROPS.map((x, i) => (
                <i key={x} style={styles({ '--x': `${x}%`, '--d': `${-((i * 0.37) % 0.9)}s` })} />
              ))}
            </span>
          )}
          {on && action.type === 'media' && !mark && (
            <span className="wave" data-on="true" aria-hidden>
              <i style={styles({ '--h': 0.7, '--n': 1 })} />
              <i style={styles({ '--h': 1, '--n': 3 })} />
              <i style={styles({ '--h': 0.6, '--n': 2 })} />
            </span>
          )}
          {Icon ? (
            <Icon aria-hidden className="ki" strokeWidth={2.2} />
          ) : (
            <span aria-hidden className="ki ki-emoji">
              {icon}
            </span>
          )}
          <b>{button.label}</b>
          {/* Over the label, which keeps its place: a key that grew would push the others along. */}
          {ask && <span className="ask">{ask}</span>}
          {ask && <span className="drain" aria-hidden />}
        </button>
        {badge && !ask && (
          <span className="fl" data-s={on ? (alert ? 'bad' : 'on') : undefined} aria-hidden>
            {badge}
          </span>
        )}
        {mark && !ask && (
          <span key={mark} className="mark" data-tone={mark} data-in="pop" aria-hidden>
            {MARKS[mark]}
          </span>
        )}
      </div>
    </li>
  );
}
