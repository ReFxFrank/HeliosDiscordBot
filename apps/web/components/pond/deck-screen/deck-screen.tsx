'use client';

import { useCallback, useMemo, useRef } from 'react';
import { clsx } from 'clsx';
import { ArrowLeft, Maximize2, Minimize2, Plus } from 'lucide-react';
import type { TwitchBonkOverlayStatus, TwitchDeckButton, TwitchDeckConfig } from '@refx/shared';
import { deckLive, type DeckPressResult } from '../../../lib/frog-deck';
import { deckPress } from '../../../lib/frog-deck-actions';
import { useDeckStatus } from '../../twitch/deck/deck-status';
import { Art } from '../art';
import { dayFonts } from '../day-fonts';
import { nightFonts } from '../night-fonts';
import { Pond, pond, useScene } from '../pond';
import { DeckKeys, armedWords, moodOf } from './deck-key';
import { DeckLamps } from './deck-lamps';
import { demoAnswer, type DeckDemo } from './demo';
import { latestNote, useDeckPresses } from './use-deck-presses';
import { useFullscreen } from './use-fullscreen';
import './deck-screen.css';

/**
 * The deck alone, for a tablet, a phone, a second screen or an OBS Custom
 * Browser Dock (/servers/<id>/twitch/deck/screen): no menus, the keys as big
 * as the screen allows. A frog looks over the edge, feels every press and
 * says how it went.
 */
export function DeckScreen({
  guildId,
  deck,
  initialStatus,
  backHref,
  demo = false,
}: {
  guildId: string;
  deck: TwitchDeckConfig;
  initialStatus: TwitchBonkOverlayStatus | null;
  backHref: string;
  demo?: DeckDemo;
}) {
  const { buttons } = deck;
  const status = useDeckStatus(guildId, initialStatus, !demo);
  const live = useMemo(() => deckLive(status, buttons), [status, buttons]);
  const onPress = useCallback(
    async (button: TwitchDeckButton, confirm: boolean): Promise<DeckPressResult> =>
      demo ? demoAnswer(demo) : deckPress(guildId, button.id, { confirm }),
    [demo, guildId],
  );
  const { armed, busy, notes, press, say } = useDeckPresses(live, onPress);
  const note = latestNote(notes);
  const waiting = buttons.find((button) => button.id === armed);
  const told = waiting
    ? { key: `arm-${waiting.id}`, tone: 'warn', text: armedWords(waiting, 'your').frog }
    : note && { key: note.turn, tone: note.tone, text: note.text };

  const mood = (() => {
    if (waiting) return 'wow';
    if (note?.tone === 'bad') return 'cry';
    if (note?.tone === 'good') {
      return moodOf(buttons.find((button) => button.id === note.buttonId)) ?? 'happy';
    }
    return live.overlay ? 'awake' : 'sleep';
  })();

  // What it feels moves for as long as it feels it.
  const face = useScene(
    (s, { gsap }) => {
      if (!s.moving) return;
      if (mood === 'cry') {
        gsap
          .timeline({ repeat: -1 })
          .fromTo(
            s.qa('.f-tear'),
            { y: -8, scale: 0.3, opacity: 1, transformOrigin: '50% 0%' },
            { y: 0, scale: 1, duration: 0.34, stagger: 0.16, ease: 'back.out(2)' },
          )
          .to(
            s.qa('.f-tear'),
            { y: 34, opacity: 0, duration: 0.4, stagger: 0.16, ease: 'power2.in' },
            0.44,
          );
      }
      if (mood === 'love') {
        gsap
          .timeline({ repeat: -1 })
          .fromTo(
            s.qa('.f-love path'),
            { scale: 1, transformOrigin: '50% 50%' },
            { scale: 1.28, duration: 0.16, ease: 'power2.out' },
          )
          .to(s.qa('.f-love path'), { scale: 1, duration: 0.5, ease: 'elastic.out(1, 0.4)' });
      }
      if (mood === 'angry') {
        gsap
          .timeline({ repeat: -1 })
          .fromTo(
            s.qa('.f-puff'),
            { scale: 0.2, opacity: 1, y: 8, transformOrigin: '50% 100%' },
            { scale: 1, y: 0, duration: 0.3, stagger: 0.14, ease: 'back.out(2.4)' },
          )
          .to(
            s.qa('.f-puff'),
            { y: -14, opacity: 0, duration: 0.34, stagger: 0.14, ease: 'power1.in' },
            0.42,
          );
      }
    },
    [mood],
  );
  const head = useRef<HTMLSpanElement>(null);
  const nod = () => {
    const { gsap } = pond;
    if (!gsap || pond.still()) return;
    gsap.killTweensOf(head.current);
    gsap
      .timeline()
      .to(head.current, {
        scaleY: 0.76,
        scaleX: 1.08,
        transformOrigin: '50% 100%',
        duration: 0.08,
      })
      .to(head.current, {
        scaleY: 1,
        scaleX: 1,
        duration: 0.85,
        ease: 'elastic.out(1.2, 0.38)',
        clearProps: 'transform',
      });
  };

  const full = useFullscreen(
    () => document.documentElement,
    () => say('warn', 'This browser can’t go full screen here.'),
  );

  return (
    <Pond className={clsx('night', nightFonts, dayFonts)}>
      <div className="day pg-deck-screen on-paper">
        <header className="dk-top">
          <div className="dk-id">
            <h1>Frog Deck</h1>
            <div className="dk-lamps">
              <DeckLamps live={live} obs vts />
            </div>
          </div>
          <div className="dk-frog" ref={face} aria-hidden>
            <span ref={head} data-in="rise">
              <Art n="peek" faces="all" mood={mood} />
            </span>
          </div>
          <div className="dk-says" role="status">
            {told && (
              <p
                key={told.key}
                className="say"
                data-tone={told.tone}
                data-long={told.text.length > 60 ? 'true' : undefined}
                data-in="pop"
              >
                {told.text}
              </p>
            )}
          </div>
          <div className="dk-tools">
            {full.supported && (
              <button type="button" className="tool" onClick={full.toggle}>
                {full.active ? (
                  <Minimize2 aria-hidden className="i" size={18} />
                ) : (
                  <Maximize2 aria-hidden className="i" size={18} />
                )}
                <span className="word">{full.active ? 'Exit full screen' : 'Full screen'}</span>
              </button>
            )}
            <a className="tool" href={backHref}>
              <ArrowLeft aria-hidden className="i" size={18} />
              <span className="word">Dashboard</span>
            </a>
          </div>
        </header>
        <main className="cream">
          {buttons.length > 0 ? (
            <DeckKeys
              buttons={buttons}
              columns={deck.columns}
              live={live}
              armed={armed}
              busy={busy}
              notes={notes}
              onPress={(button) => {
                nod();
                void press(button);
              }}
            />
          ) : (
            <div className="none">
              <div className="sit" aria-hidden>
                <Art n="pad" />
                <Art n="frog" />
              </div>
              <h2>Your deck is empty</h2>
              <p>Add buttons on the dashboard’s Frog Deck page, then come back here.</p>
              <a className="d-btn" href={backHref}>
                <Plus aria-hidden className="i" size={19} />
                Add buttons
              </a>
            </div>
          )}
        </main>
      </div>
    </Pond>
  );
}
