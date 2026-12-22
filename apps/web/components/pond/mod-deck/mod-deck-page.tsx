import type { ReactNode } from 'react';
import Link from 'next/link';
import { LayoutGrid, ShieldCheck } from 'lucide-react';
import type { TwitchDeckButton } from '@refx/shared';
import type { DeckLive } from '../../../lib/frog-deck';
import { ttsAccessCheckNote, type TtsQueueAccess } from '../../../lib/tts-queue';
import { viewerLoginHref } from '../../../lib/viewer-rewards';
import { viewerSitePath } from '../../../lib/viewer-site';
import { Art } from '../art';
import { BigName } from '../big-name';
import { BrandIcon } from '../brand-icon';
import type { DeckDemo } from '../deck-screen/demo';
import { FrogBody } from './frog-body';
import { ModDeck } from './mod-deck';
import { SignOut } from '../sign-out';
import './mod-deck.css';

type Shut = Exclude<TtsQueueAccess, { kind: 'staff' }>;

/** Why there are no buttons here for this visitor. */
function shutNote(access: Shut, channel: string): { title: string; body: string } {
  switch (access.kind) {
    case 'signin':
      return {
        title: 'For the channel’s mods',
        body: `Mods of twitch.tv/${channel} can press the streamer’s Frog Deck here: scenes, expressions and more. Sign in with Twitch to use it.`,
      };
    case 'denied':
      return {
        title: 'Only the channel’s mods can use this',
        body: `This is ${channel}’s Frog Deck for mods. If you were just made a mod, give it a few minutes.`,
      };
    default:
      return ttsAccessCheckNote(access, 'this page');
  }
}

/**
 * The mods' Frog Deck page on the froggo theme (/deck), inside PublicShell:
 * the deck for the broadcaster and mods, and for anyone else a short note
 * and no buttons. Plain props, so the dev preview renders it as well.
 */
export function ModDeckPage({
  guildId,
  channel,
  access,
  viewer,
  notice,
  rewardsOpen,
  buttons,
  columns,
  live,
  recheck,
  demo = false,
}: {
  guildId: string;
  channel: string;
  access: TtsQueueAccess;
  viewer: { name: string } | null;
  /** Why the last sign-in didn't work. */
  notice: string | null;
  rewardsOpen: boolean;
  /** Only ever the ones this visitor may press. */
  buttons: TwitchDeckButton[];
  columns: number;
  live: DeckLive;
  /** Renders the page again now and then while the visitor isn't let in, so a mod is never stuck. */
  recheck?: ReactNode;
  demo?: DeckDemo;
}) {
  const note = access.kind === 'staff' ? null : shutNote(access, channel);
  return (
    <>
      <section className="garden" aria-label="Frog Deck">
        <svg className="hills" viewBox="0 0 1440 470" preserveAspectRatio="none" aria-hidden>
          <path
            d="M0 150 C180 40 380 60 560 140 C760 40 980 30 1140 120 C1260 70 1360 74 1440 104 V470 H0 Z"
            fill="#dbe7c9"
          />
          <path
            d="M0 270 C240 190 460 210 700 258 C960 200 1220 196 1440 250 V470 H0 Z"
            fill="#c4d9ae"
          />
        </svg>
        <span className="gd" style={{ left: '7%', bottom: 44, width: 92 }} aria-hidden>
          <Art n="mushroom" />
        </span>
        <span className="gd" style={{ left: '4.6%', bottom: 22, width: 52 }} aria-hidden>
          <Art n="mushroom" />
        </span>
        <span className="gd" style={{ right: '6%', bottom: 26, width: 74 }} aria-hidden>
          <Art n="mushroom" />
        </span>
        <div className="d-wrap top">
          <BigName t="Mods’ Frog Deck" />
          <div className="me">
            {viewer && (
              <span className="who">
                Signed in as <b>{viewer.name}</b>
              </span>
            )}
            {viewer && <SignOut icon={false} />}
            <Link
              href={viewerSitePath(channel, 'mods')}
              prefetch={false}
              className="d-btn d-btn-paper d-btn-sm"
            >
              <ShieldCheck aria-hidden className="i" size={18} />
              All mod tools
            </Link>
            {rewardsOpen && (
              <Link
                href={viewerSitePath(channel)}
                prefetch={false}
                className="d-btn d-btn-paper d-btn-sm"
              >
                <LayoutGrid aria-hidden className="i" size={18} />
                All rewards
              </Link>
            )}
          </div>
          {notice && (
            <p className="notice" role="status">
              {notice}
            </p>
          )}
        </div>
        <div className="d-wrap stage-row">
          {note ? (
            <div className="stand">
              <FrogBody asleep>
                <div className="inset">
                  <h2>{note.title}</h2>
                  <p>{note.body}</p>
                  {access.kind === 'signin' && (
                    <a className="d-btn" href={viewerLoginHref(guildId, 'deck')}>
                      <BrandIcon n="twitch" size={21} />
                      Sign in with Twitch
                    </a>
                  )}
                  {(access.kind === 'denied' || access.kind === 'no-mod-check') && (
                    <span className="d-chip d-chip-blush">
                      <span className="d-dot" aria-hidden />
                      Checking again by itself
                    </span>
                  )}
                  {recheck}
                </div>
              </FrogBody>
            </div>
          ) : (
            <ModDeck
              guildId={guildId}
              buttons={buttons}
              columns={columns}
              initialLive={live}
              demo={demo}
            />
          )}
        </div>
      </section>
      {!note && (
        <section className="d-sec" aria-labelledby="deck-off">
          <div className="d-wrap">
            <h2 id="deck-off" className="d-h2">
              If something looks off
            </h2>
            <ul className="offs">
              <li data-in="rise">
                <h3>It was sent, but nothing happened</h3>
                <p>
                  The Bonk overlay isn’t open in OBS or Streamlabs. Let her know, or try again in a
                  minute.
                </p>
              </li>
              <li data-in="rise">
                <h3>A button is missing</h3>
                <p>
                  You see only the buttons she has marked for mods. The rest of her deck is hers
                  alone.
                </p>
              </li>
              <li data-in="rise">
                <h3>The page is gone</h3>
                <p>
                  She has switched the mods’ deck off for now. This address works again as soon as
                  she switches it back on.
                </p>
              </li>
            </ul>
          </div>
        </section>
      )}
    </>
  );
}
