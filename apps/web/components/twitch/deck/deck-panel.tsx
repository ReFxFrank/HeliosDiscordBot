'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { ChevronLeft, ChevronRight, Pencil, Plus } from 'lucide-react';
import { deckActionNeedsConfirm, type TwitchDeckButton } from '@refx/shared';
import {
  DECK_ARM_MS,
  DECK_RESULT_WAIT_MS,
  deckButtonState,
  deckObsLabel,
  deckResultFor,
  deckVtsLabel,
  type DeckLive,
  type DeckPressResult,
} from '../../../lib/frog-deck';
import { Blossom, Frog } from '../leaderboard/art';
import { pondFredoka } from '../pond-font';
import { nunito } from '../public-theme';
import { DeckFlower, DeckIcon, DeckMushroom, DeckSparkle, DeckVine } from './deck-art';
import { deckButtonColors } from './deck-form';
import './deck.css';

/**
 * The Frog Deck panel itself, shared by the dashboard, its full-screen page,
 * the mods' deck and the dev previews: the froggo frame, the connection
 * pills and the buttons with their live state. Pressing goes through
 * `onPress` (a server action, or a local answer in the previews); Go Live and
 * End Stream arm on the first tap and only fire on a second tap within three
 * seconds. Each press gets a short toast, updated with OBS's own answer when
 * the overlay reports it. In edit mode a tap opens the button instead, and
 * buttons can be dragged (or moved with the arrow buttons) into place.
 */

type Tone = 'good' | 'warn' | 'bad';

interface Toast {
  key: number;
  tone: Tone;
  text: string;
}

const TOAST_MS = 4_000;

export interface DeckPanelProps {
  buttons: readonly TwitchDeckButton[];
  columns: number;
  /** What the overlay reports; null while it isn't known yet. */
  live: DeckLive | null;
  onPress?: (button: TwitchDeckButton, confirm: boolean) => Promise<DeckPressResult>;
  editing?: boolean;
  onEdit?: (index: number) => void;
  onMove?: (from: number, to: number) => void;
  onAdd?: () => void;
  /** Shown under the title. */
  subtitle?: string;
  /** Buttons in the title bar (Edit, Full screen…). */
  tools?: ReactNode;
  /** What an empty deck shows. */
  empty?: ReactNode;
  /** A line above the buttons. */
  note?: ReactNode;
  /** Mark buttons mods can't press (edit mode on the dashboard). */
  markStreamerOnly?: boolean;
  className?: string;
  /** Which pills show (the mods' deck hides VTube Studio when no button uses it). */
  pills?: { obs: boolean; vts: boolean };
}

export function DeckPanel({
  buttons,
  columns,
  live,
  onPress,
  editing = false,
  onEdit,
  onMove,
  onAdd,
  subtitle,
  tools,
  empty,
  note,
  markStreamerOnly = false,
  className,
  pills = { obs: true, vts: true },
}: DeckPanelProps) {
  const [armed, setArmed] = useState<string | null>(null);
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [dragging, setDragging] = useState<number | null>(null);
  const [dropAt, setDropAt] = useState<number | null>(null);
  const waiting = useRef(new Map<string, { key: number; until: number }>());
  const nextKey = useRef(1);
  const armTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const toastTimers = useRef(new Map<number, ReturnType<typeof setTimeout>>());

  const dismissLater = useCallback((key: number, ms: number) => {
    const timers = toastTimers.current;
    clearTimeout(timers.get(key));
    timers.set(
      key,
      setTimeout(() => {
        timers.delete(key);
        setToasts((list) => list.filter((toast) => toast.key !== key));
      }, ms),
    );
  }, []);

  const toast = useCallback(
    (tone: Tone, text: string): number => {
      const key = nextKey.current++;
      setToasts((list) => [...list.slice(-2), { key, tone, text }]);
      dismissLater(key, tone === 'bad' ? TOAST_MS * 1.5 : TOAST_MS);
      return key;
    },
    [dismissLater],
  );

  useEffect(() => {
    const timers = toastTimers.current;
    return () => {
      clearTimeout(armTimer.current);
      for (const timer of timers.values()) clearTimeout(timer);
    };
  }, []);

  // OBS's own answer to a press, once the overlay reports it.
  useEffect(() => {
    if (!live) return;
    const now = Date.now();
    for (const [pressId, entry] of waiting.current) {
      const result = deckResultFor(live, pressId);
      if (result) {
        waiting.current.delete(pressId);
        setToasts((list) =>
          list.map((item) =>
            item.key === entry.key
              ? { ...item, tone: result.ok ? 'good' : 'bad', text: result.message || item.text }
              : item,
          ),
        );
        dismissLater(entry.key, result.ok ? TOAST_MS : TOAST_MS * 1.5);
      } else if (now > entry.until) {
        waiting.current.delete(pressId);
      }
    }
  }, [live, dismissLater]);

  const arm = (id: string | null) => {
    clearTimeout(armTimer.current);
    setArmed(id);
    if (id) armTimer.current = setTimeout(() => setArmed(null), DECK_ARM_MS);
  };

  const press = async (button: TwitchDeckButton, index: number) => {
    if (editing) {
      onEdit?.(index);
      return;
    }
    if (!onPress || busy.has(button.id)) return;
    const confirmable = deckActionNeedsConfirm(button.action);
    if (confirmable && armed !== button.id) {
      arm(button.id);
      return;
    }
    arm(null);
    setBusy((set) => new Set(set).add(button.id));
    let result: DeckPressResult;
    try {
      result = await onPress(button, confirmable);
    } catch {
      result = { ok: false, message: 'Couldn’t reach the dashboard. Check your connection.' };
    } finally {
      setBusy((set) => {
        const next = new Set(set);
        next.delete(button.id);
        return next;
      });
    }
    if (result.reason === 'confirm') {
      arm(button.id);
      return;
    }
    const key = toast(!result.ok ? 'bad' : result.warn ? 'warn' : 'good', result.message);
    if (result.ok && result.pressId) {
      waiting.current.set(result.pressId, { key, until: Date.now() + DECK_RESULT_WAIT_MS });
      // Keep it up while OBS answers.
      dismissLater(key, DECK_RESULT_WAIT_MS);
    }
  };

  const obsPill = live ? deckObsLabel(live) : { tone: 'warn' as const, text: 'Checking…' };
  const vtsPill = live ? deckVtsLabel(live) : null;
  const cols = Math.min(6, Math.max(3, Math.round(columns) || 4));

  return (
    <section
      className={`fd ${pondFredoka.variable} ${nunito.variable} ${className ?? ''}`}
      aria-label="Frog Deck"
    >
      <div className="fd-panel">
        <DeckVine className="fd-deco fd-vine" />
        <DeckVine className="fd-deco fd-vine fd-vine-right" />
        <DeckFlower className="fd-deco fd-flower-a" />
        <Blossom className="fd-deco fd-flower-b" />
        <DeckFlower className="fd-deco fd-flower-c" petal="#fbf1de" />
        <DeckMushroom className="fd-deco fd-mushroom" />
        <DeckSparkle className="fd-deco fd-sparkle-a" />
        <DeckSparkle className="fd-deco fd-sparkle-b" color="#f4b9c4" />

        <header className="fd-titlebar">
          <h2 className="fd-title">
            <Frog className="fd-title-frog" awake />
            <span>
              Frog Deck
              {subtitle && <small>{subtitle}</small>}
            </span>
          </h2>
          <div className="fd-titlebar-end">
            {live?.streaming && (
              <span className="fd-pill" data-live="true">
                Live
              </span>
            )}
            {pills.obs && (
              <span className="fd-pill" data-tone={obsPill.tone}>
                {obsPill.text}
              </span>
            )}
            {pills.vts && vtsPill && (
              <span className="fd-pill" data-tone={vtsPill.tone}>
                {vtsPill.text}
              </span>
            )}
            {tools}
          </div>
        </header>

        {note && <p className="fd-note">{note}</p>}

        {buttons.length === 0 && !editing ? (
          <div className="fd-empty">{empty}</div>
        ) : (
          <div
            className="fd-grid"
            data-cols={cols}
            data-editing={editing ? 'true' : undefined}
            style={{ '--fd-cols': cols } as CSSProperties}
          >
            {buttons.map((button, index) => {
              const state = live ? deckButtonState(button, live) : { on: false, badge: null };
              const colors = deckButtonColors(button.color);
              const isArmed = armed === button.id;
              const toggle =
                button.action.type === 'mute' ||
                button.action.type === 'source' ||
                button.action.type === 'media';
              const armedText =
                button.action.type === 'stream' && button.action.mode === 'start'
                  ? 'Tap again to go live'
                  : 'Tap again to end stream';
              return (
                <div
                  key={button.id}
                  className="fd-cell"
                  data-dragging={dragging === index ? 'true' : undefined}
                  data-drop={
                    dropAt === index && dragging !== null && dragging !== index ? 'true' : undefined
                  }
                  draggable={editing && Boolean(onMove)}
                  onDragStart={(event) => {
                    if (!editing) return;
                    event.dataTransfer.effectAllowed = 'move';
                    event.dataTransfer.setData('text/plain', String(index));
                    setDragging(index);
                  }}
                  onDragOver={(event) => {
                    if (!editing || dragging === null) return;
                    event.preventDefault();
                    setDropAt(index);
                  }}
                  onDragEnd={() => {
                    setDragging(null);
                    setDropAt(null);
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    if (dragging !== null && dragging !== index) onMove?.(dragging, index);
                    setDragging(null);
                    setDropAt(null);
                  }}
                >
                  <button
                    type="button"
                    className="fd-btn"
                    data-on={state.on ? 'true' : undefined}
                    data-alert={
                      button.action.type === 'mute' || button.action.type === 'stream'
                        ? 'true'
                        : undefined
                    }
                    data-armed={isArmed ? 'true' : undefined}
                    data-busy={busy.has(button.id) ? 'true' : undefined}
                    aria-pressed={toggle && !editing ? state.on : undefined}
                    aria-label={
                      editing
                        ? `Edit ${button.label}`
                        : `${isArmed ? `${armedText}: ` : ''}${button.label}${state.badge ? `, ${state.badge}` : ''}`
                    }
                    style={
                      {
                        '--fd-face': colors.face,
                        '--fd-edge': colors.edge,
                        '--fd-ink': colors.ink,
                      } as CSSProperties
                    }
                    onClick={() => void press(button, index)}
                  >
                    <DeckIcon icon={button.icon} className="fd-btn-icon" />
                    <span className="fd-btn-label">{isArmed ? armedText : button.label}</span>
                    {!editing && state.badge && <span className="fd-btn-badge">{state.badge}</span>}
                    {editing && (
                      <span className="fd-edit-badge" aria-hidden>
                        <Pencil />
                      </span>
                    )}
                    {editing && markStreamerOnly && !button.mods && (
                      <span className="fd-mods-off" aria-hidden>
                        You only
                      </span>
                    )}
                  </button>
                  {editing && onMove && (
                    <div className="fd-moves">
                      <button
                        type="button"
                        className="fd-move"
                        aria-label={`Move ${button.label} earlier`}
                        disabled={index === 0}
                        onClick={() => onMove(index, index - 1)}
                      >
                        <ChevronLeft aria-hidden />
                      </button>
                      <button
                        type="button"
                        className="fd-move"
                        aria-label={`Move ${button.label} later`}
                        disabled={index === buttons.length - 1}
                        onClick={() => onMove(index, index + 1)}
                      >
                        <ChevronRight aria-hidden />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
            {editing && onAdd && (
              <div className="fd-cell">
                <button type="button" className="fd-add" onClick={onAdd}>
                  <Plus aria-hidden />
                  Add button
                </button>
              </div>
            )}
          </div>
        )}

        <div className="fd-toasts" role="status" aria-live="polite">
          {toasts.map((item) => (
            <p key={item.key} className="fd-toast" data-tone={item.tone}>
              {item.text}
            </p>
          ))}
        </div>
      </div>
    </section>
  );
}
