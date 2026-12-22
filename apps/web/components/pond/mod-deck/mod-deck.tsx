'use client';

import { useRef, useState } from 'react';
import { Maximize, Minimize } from 'lucide-react';
import type { TwitchDeckButton } from '@refx/shared';
import { deckButtonTarget, type DeckLive } from '../../../lib/frog-deck';
import { DeckKeys, armedWords, moodOf } from '../deck-screen/deck-key';
import { DeckLamps } from '../deck-screen/deck-lamps';
import type { DeckDemo } from '../deck-screen/demo';
import { latestNote, useDeckPresses } from '../deck-screen/use-deck-presses';
import { useFullscreen } from '../deck-screen/use-fullscreen';
import { pond, useScene } from '../pond';
import { FrogBody, type FrogFace } from './frog-body';
import { useModDeck } from './use-mod-deck';

/**
 * The deck mods press: the streamer's buttons marked for mods inside a big
 * frog. It watches the pointer, swallows each press, says how it went, and
 * grows a flower for every press that was sent.
 */
export function ModDeck({
  guildId,
  buttons,
  columns,
  initialLive,
  demo = false,
}: {
  guildId: string;
  buttons: TwitchDeckButton[];
  columns: number;
  initialLive: DeckLive;
  demo?: DeckDemo;
}) {
  const [sent, setSent] = useState(0);
  const { live, onPress } = useModDeck(guildId, initialLive, demo);
  const { armed, busy, notes, press, say } = useDeckPresses(live, async (button, confirm) => {
    const result = await onPress(button, confirm);
    if (result.ok) setSent((count) => count + 1);
    return result;
  });
  const note = latestNote(notes);
  const waiting = buttons.find((button) => button.id === armed);
  const told = waiting
    ? { key: `arm-${waiting.id}`, tone: 'warn', text: armedWords(waiting, 'the').frog }
    : note && { key: note.turn, tone: note.tone, text: note.text };
  const face: FrogFace =
    waiting || !note
      ? null
      : note.tone === 'bad'
        ? 'cry'
        : note.tone === 'good'
          ? moodOf(buttons.find((button) => button.id === note.buttonId))
          : null;

  // Its eyes follow the pointer, and it blinks.
  const frog = useScene((s, { gsap }) => {
    if (!s.moving) return;
    const eyes = s.qa('.pupil').map((pupil) => ({
      eye: pupil.parentElement as HTMLElement,
      x: gsap.quickTo(pupil, 'x', { duration: 0.32, ease: 'power3' }),
      y: gsap.quickTo(pupil, 'y', { duration: 0.32, ease: 'power3' }),
    }));
    s.on<PointerEvent>(
      window,
      'pointermove',
      (e) =>
        eyes.forEach(({ eye, x, y }) => {
          const r = eye.getBoundingClientRect();
          const dx = e.clientX - r.left - r.width / 2;
          const dy = e.clientY - r.top - r.height / 2;
          const far = Math.hypot(dx, dy) || 1;
          const reach = Math.min(1, far / 120) * eye.clientWidth * 0.19;
          x((dx / far) * reach);
          y((dy / far) * reach);
        }),
      { passive: true },
    );
    s.every(s.root, [2.2, 5], () => {
      if (s.root.dataset.sleep || s.root.dataset.face) return;
      gsap
        .timeline()
        .to(s.qa('.lid'), { yPercent: 104, duration: 0.08, ease: 'power2.in' })
        .to(s.qa('.lid'), { yPercent: 0, duration: 0.15, ease: 'power2.out' });
    });
  });

  // Tears fall and hearts beat for as long as it makes that face.
  const stand = useScene(
    (s, { gsap }) => {
      if (!s.moving) return;
      if (face === 'cry') {
        gsap
          .timeline({ repeat: -1 })
          .fromTo(
            s.qa('.drip'),
            { y: 0, scale: 0.2, opacity: 1, transformOrigin: '50% 0%' },
            { scale: 1, duration: 0.3, stagger: 0.2, ease: 'back.out(2)' },
          )
          .to(
            s.qa('.drip'),
            { y: s.q('.eye')?.offsetWidth ?? 90, duration: 0.4, stagger: 0.2, ease: 'power2.in' },
            0.36,
          )
          .to(s.qa('.drip'), { opacity: 0, duration: 0.1, stagger: 0.2 }, 0.68);
      }
      if (face === 'love') {
        gsap
          .timeline({ repeat: -1, delay: 0.4 })
          .fromTo(
            s.qa('.hrt'),
            { scale: 1, transformOrigin: '50% 55%' },
            { scale: 1.2, duration: 0.15, ease: 'power2.out' },
          )
          .to(s.qa('.hrt'), { scale: 1, duration: 0.5, ease: 'elastic.out(1, 0.4)' });
      }
      if (face === 'angry') {
        gsap
          .timeline({ delay: 0.1 })
          .to(s.qa('.eye'), { x: -5, duration: 0.05 })
          .to(s.qa('.eye'), { x: 5, duration: 0.07, repeat: 5, yoyo: true })
          .to(s.qa('.eye'), { x: 0, duration: 0.05, clearProps: 'transform' });
      }
    },
    [face],
  );
  const whole = useRef<HTMLDivElement>(null);
  const gulp = () => {
    const { gsap } = pond;
    if (!gsap || pond.still()) return;
    gsap
      .timeline({ defaults: { overwrite: 'auto' } })
      .to(whole.current, {
        scaleY: 0.985,
        scaleX: 1.006,
        transformOrigin: '50% 100%',
        duration: 0.07,
      })
      .to(whole.current, {
        scaleY: 1,
        scaleX: 1,
        duration: 0.6,
        ease: 'elastic.out(1.1, 0.4)',
        clearProps: 'transform',
      });
  };

  const full = useFullscreen(
    () => whole.current?.closest('.garden'),
    () => say('warn', 'This browser can’t go full screen here.'),
  );
  const fullLabel = full.active ? 'Exit full screen' : 'Full screen';
  const targets = new Set(buttons.map((button) => deckButtonTarget(button.action)));
  const has = buttons.length > 0;

  return (
    <div ref={whole} className="stand" data-cols={Math.round(columns)}>
      <div ref={stand}>
        <FrogBody
          ref={frog}
          face={face}
          asleep={!has || !live.overlay}
          talking={busy.size > 0 || Boolean(waiting)}
          blooms={2 + sent}
        >
          <div className="bar">
            <h2>
              Frog Deck
              <small>For mods</small>
            </h2>
            <DeckLamps live={live} obs={targets.has('obs')} vts={targets.has('vts')} />
            {full.supported && (
              <button
                type="button"
                className="d-btn d-btn-paper d-btn-sm full"
                aria-label={fullLabel}
                title={fullLabel}
                onClick={full.toggle}
              >
                {full.active ? (
                  <Minimize aria-hidden className="i" size={19} />
                ) : (
                  <Maximize aria-hidden className="i" size={19} />
                )}
              </button>
            )}
          </div>
          {has ? (
            <DeckKeys
              buttons={buttons}
              columns={columns}
              live={live}
              armed={armed}
              busy={busy}
              notes={notes}
              onPress={(button) => {
                gulp();
                void press(button);
              }}
            >
              <li className="rest lastly" data-asks={waiting ? 'true' : undefined}>
                <p data-off={told ? 'true' : undefined}>
                  {live.overlay
                    ? 'Tap a button. The frog tells you here how it went.'
                    : 'The overlay on her stream is closed right now, so most buttons won’t do anything yet.'}
                </p>
                <div role="status">
                  {told && (
                    <p key={told.key} className="say" data-tone={told.tone} data-in="pop">
                      {told.text}
                    </p>
                  )}
                </div>
              </li>
            </DeckKeys>
          ) : (
            <div className="inset">
              <h3>No buttons for mods yet</h3>
              <p>The streamer hasn’t marked any deck buttons for mods.</p>
            </div>
          )}
        </FrogBody>
      </div>
    </div>
  );
}
