'use client';

import { useState, type CSSProperties, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, Pencil, Plus } from 'lucide-react';
import type { TwitchDeckButton } from '@refx/shared';
import {
  deckButtonState,
  deckObsLabel,
  deckVtsLabel,
  type DeckLive,
  type DeckPressResult,
} from '../../../lib/frog-deck';
import { ignoreHeldKey, useDeckPresses } from '../../pond/deck-screen/use-deck-presses';
import { fredoka } from '../../pond/fredoka';
import { Blossom, Frog } from '../leaderboard/art';
import { nunito } from '../public-theme';
import { DeckFlower, DeckIcon, DeckMushroom, DeckSparkle, DeckVine } from './deck-art';
import { deckButtonColors } from './deck-form';
import './deck.css';

/**
 * The Frog Deck panel itself, shared by the dashboard, its full-screen page,
 * the mods' deck and the dev previews: the froggo frame, the connection
 * pills and the buttons with their live state. Pressing goes through
 * `onPress` (a server action, or a local answer in the previews), with the
 * second tap for Go Live and End Stream and OBS's own answers looked after by
 * useDeckPresses. In edit mode a tap opens the button instead, and
 * buttons can be dragged (or moved with the arrow buttons) into place.
 */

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
  const { armed, busy, notes, press } = useDeckPresses(live, onPress);
  const [dragging, setDragging] = useState<number | null>(null);
  const [dropAt, setDropAt] = useState<number | null>(null);

  const obsPill = live ? deckObsLabel(live) : { tone: 'warn' as const, text: 'Checking…' };
  const vtsPill = live ? deckVtsLabel(live) : null;
  const cols = Math.min(6, Math.max(3, Math.round(columns) || 4));

  return (
    <section
      className={`fd ${fredoka.variable} ${nunito.variable} ${className ?? ''}`}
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
                    onKeyDown={ignoreHeldKey}
                    onClick={() => {
                      if (editing) onEdit?.(index);
                      else void press(button);
                    }}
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
          {notes.slice(-3).map((item) => (
            <p key={item.key} className="fd-toast" data-tone={item.tone}>
              {item.text}
            </p>
          ))}
        </div>
      </div>
    </section>
  );
}
