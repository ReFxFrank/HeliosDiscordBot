import type { CSSProperties, ReactNode } from 'react';
import Link from 'next/link';
import { ArrowRight, LayoutGrid, Mic, ShieldCheck } from 'lucide-react';
import { TtsQueueRefresher } from '../../../app/c/[channel]/tts/queue/tts-queue-refresher';
import { MOD_TOOL_TEXT, type ModTool, type ModsHubView } from '../../../lib/mods-hub';
import { Art } from '../art';
import { BigName } from '../big-name';
import { BrandIcon } from '../brand-icon';
import { SignOut } from '../sign-out';
import { Tower } from './tower';
import './mods-hub.css';

/**
 * The mods' hub on the froggo theme (see modsHubView): who is signed in, then
 * on the water either the first mod tool that's switched on or why someone
 * isn't let in, the Frog Deck below it when both tools are on, and for
 * everyone the streamer's way to the dashboard. Plain props, so the dev
 * preview renders it with made-up states (`demo`: no self-recheck).
 */
export function ModsHub({
  channel,
  view,
  viewer,
  notice,
  loginHref,
  toolHrefs,
  waiting,
  dashboardHref,
  demo = false,
}: {
  channel: string;
  view: ModsHubView;
  viewer: { name: string; login: string } | null;
  /** A note from the sign-in callback (?signin=expired…), or null. */
  notice: string | null;
  loginHref: string;
  toolHrefs: Readonly<Record<ModTool, string>>;
  /** TTS messages waiting for a mod, when known (only counted for the broadcaster and mods). */
  waiting: number | null;
  dashboardHref: string;
  demo?: boolean;
}) {
  const role = view.kind === 'tools' || view.kind === 'no-tools' ? view.role : null;
  const queue = view.kind === 'tools' && view.tools.includes('ttsqueue');
  const deck = view.kind === 'tools' && view.tools.includes('deck');
  const signedIn = viewer && view.kind !== 'signin' ? viewer : null;

  return (
    <>
      <section className="tw gingham" data-water-zone aria-label="Mods’ corner">
        <svg className="tw-hills" viewBox="0 0 1440 190" preserveAspectRatio="none" aria-hidden>
          <path
            d="M0 84 C160 22 330 26 480 76 C640 20 820 16 960 70 C1130 22 1290 20 1440 78 V190 H0 Z"
            fill="#dbe7c9"
          />
          <path
            d="M0 134 C190 78 380 88 540 130 C740 82 920 82 1090 126 C1230 92 1340 90 1440 122 V190 H0 Z"
            fill="#c4d9ae"
          />
        </svg>
        <div className="tw-water">
          <canvas data-water="day" aria-hidden />
        </div>
        <span className="tw-deco r-l" aria-hidden>
          <Art n="reeds" />
        </span>
        <span className="tw-deco r-r" aria-hidden>
          <Art n="reeds" />
        </span>
        <div className="d-wrap tw-in">
          <div className="tw-say">
            <span className="d-chip d-chip-sage">
              <ShieldCheck aria-hidden className="i" size={17} />
              For mods and the streamer
            </span>
            <BigName t="Mods’ corner" />
            {signedIn ? (
              <div className="hi">
                <b>Hi {signedIn.name}!</b>
                <span>
                  Signed in with Twitch as <strong>@{signedIn.login}</strong>
                  {role === 'broadcaster'
                    ? ', the streamer'
                    : role === 'moderator'
                      ? ', a mod here'
                      : ''}
                </span>
                <SignOut />
              </div>
            ) : (
              <p className="d-lead">The lookout over the pond, for twitch.tv/{channel}’s mods.</p>
            )}
            {signedIn && notice && (
              <p className="oops" role="status">
                {notice}
              </p>
            )}
          </div>

          <Tower waiting={queue ? waiting : null} />

          <div className="raft">
            <span className="raft-pad" aria-hidden />
            <div className="slip d-card" data-in="left">
              {view.kind === 'tools' && queue && (
                <ToolSlip
                  icon={<Mic aria-hidden size={24} />}
                  title={MOD_TOOL_TEXT.ttsqueue.title}
                  note={waiting === null ? null : MOD_TOOL_TEXT.ttsqueue.description}
                  said={
                    waiting === null ? MOD_TOOL_TEXT.ttsqueue.description : waitingLine(waiting)
                  }
                  href={toolHrefs.ttsqueue}
                  action="Open the queue"
                />
              )}
              {view.kind === 'tools' && !queue && deck && (
                <ToolSlip
                  icon={<LayoutGrid aria-hidden size={24} />}
                  title={MOD_TOOL_TEXT.deck.title}
                  note={null}
                  said={MOD_TOOL_TEXT.deck.description}
                  href={toolHrefs.deck}
                  action="Open the Frog Deck"
                />
              )}
              {view.kind === 'no-tools' && (
                <div className="quiet">
                  <h2>No mod tools yet</h2>
                  <p>
                    {role === 'broadcaster'
                      ? 'Switch on the Frog Deck for mods or TTS approval on your dashboard, and they’ll show up here for your mods.'
                      : 'The streamer hasn’t switched any mod tools on yet. When they do, they’ll show up right here.'}
                  </p>
                </div>
              )}
              {view.kind === 'not-in' && (
                <div className="quiet">
                  <h2>{view.title}</h2>
                  <p>{view.body}</p>
                  {view.recheckMs !== null && (
                    <span className="d-chip d-chip-blush">
                      <span className="d-dot" aria-hidden />
                      Checking again by itself
                    </span>
                  )}
                  {/* Signed in but not let in this time: keep checking, so a new mod is never stuck here. */}
                  {!demo && view.recheckMs !== null && (
                    <TtsQueueRefresher intervalMs={view.recheckMs} />
                  )}
                </div>
              )}
              {view.kind === 'signin' && (
                <div className="quiet">
                  <h2>For the channel’s mods</h2>
                  <p>
                    Mod for twitch.tv/{channel}? Sign in with your Twitch account to open your mod
                    tools.
                  </p>
                  {notice && (
                    <p className="oops" role="status">
                      {notice}
                    </p>
                  )}
                  <a className="d-btn" href={loginHref}>
                    <BrandIcon n="twitch" size={21} />
                    Mods: sign in with Twitch
                  </a>
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      <section className="d-sec below">
        <div className="d-wrap">
          {queue && deck && (
            <div className="d-card deck" data-in="rise">
              <span className="deck-art" aria-hidden>
                <Art n="frog" wear="headphones" />
                <Art n="pad" />
              </span>
              <div className="deck-say">
                <h2>{MOD_TOOL_TEXT.deck.title}</h2>
                <p>{MOD_TOOL_TEXT.deck.description}</p>
              </div>
              <Link className="d-btn" href={toolHrefs.deck} prefetch={false}>
                Open the Frog Deck
                <ArrowRight aria-hidden className="i" size={18} />
              </Link>
            </div>
          )}
          <a className="d-card door" href={dashboardHref} rel="nofollow" data-in="rise">
            <canvas data-fireflies="12" aria-hidden />
            <span className="door-moon" aria-hidden />
            <span className="door-water" aria-hidden>
              <canvas data-water="night" />
            </span>
            <span className="door-frog" aria-hidden>
              <Art n="frog" wear="nightcap" mood="sleep" />
              <Art n="pad" tone="dark" />
            </span>
            <span className="door-say">
              <h2>Streamer? Open your dashboard</h2>
              <p>
                Settings, alerts, the Frog Deck’s buttons and everything else. You sign in there
                with Discord.
              </p>
              <span className="door-go">
                Open the dashboard
                <ArrowRight aria-hidden className="i" size={20} />
              </span>
            </span>
          </a>
        </div>
      </section>
    </>
  );
}

const waitingLine = (count: number) =>
  count === 0
    ? 'Nothing waiting right now.'
    : count === 1
      ? '1 message is waiting for a mod.'
      : `${count.toLocaleString('en-US')} messages are waiting for a mod.`;

/** One mod tool on the big pad: what it is, what's up with it, and the way in. */
function ToolSlip({
  icon,
  title,
  note,
  said,
  href,
  action,
}: {
  icon: ReactNode;
  title: string;
  note: string | null;
  said: string;
  href: string;
  action: string;
}) {
  return (
    <>
      <div className="slip-top">
        <span
          className="face"
          style={{ '--s': '52px', '--f': '#f3c969' } as CSSProperties}
          aria-hidden
        >
          {icon}
        </span>
        <div className="x-grow">
          <h2 className="slip-who">{title}</h2>
          {note && <p className="d-note">{note}</p>}
        </div>
      </div>
      <p className="said">{said}</p>
      <Link className="d-btn go" href={href} prefetch={false}>
        {action}
        <ArrowRight aria-hidden className="i" size={20} />
      </Link>
    </>
  );
}
