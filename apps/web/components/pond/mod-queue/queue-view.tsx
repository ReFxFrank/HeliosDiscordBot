import Link from 'next/link';
import { LayoutGrid, Mic, ShieldCheck } from 'lucide-react';
import { TtsQueueRefresher } from '../../../app/c/[channel]/tts/queue/tts-queue-refresher';
import {
  ttsAccessCheckNote,
  ttsQueueRecheckMs,
  type TtsQueueAccess,
  type TtsQueueItem,
} from '../../../lib/tts-queue';
import { BigName } from '../big-name';
import { BrandIcon } from '../brand-icon';
import { SignOut } from '../sign-out';
import { ModQueue } from './mod-queue';
import { PadOutline, River, Snapper } from './river';
import './mod-queue.css';

/**
 * The mods' TTS queue on the froggo theme: the title with who is signed in,
 * then the queue itself for the broadcaster and mods (see ttsQueueAccess),
 * and for anyone else a short note and no messages. Plain props, so the dev
 * preview renders it with made-up rows (`demo`: the buttons answer locally).
 */
export function QueueView({
  guildId,
  channel,
  access,
  viewer,
  notice,
  loginHref,
  links,
  currency,
  approval,
  pending,
  upNext,
  maxAgeMinutes,
  demo,
  highlight,
}: {
  guildId: string;
  channel: string;
  access: TtsQueueAccess;
  viewer: { name: string } | null;
  /** A note from the sign-in callback (?signin=expired…), or null. */
  notice: string | null;
  loginHref: string;
  /** The mods' hub, and the rewards and TTS pages while they're open (null hides the link). */
  links: { mods: string; rewards: string | null; tts: string | null };
  currency: string;
  /** tts.requireApproval: whether new messages wait for a mod at all. */
  approval: boolean;
  pending: TtsQueueItem[];
  upNext: TtsQueueItem[];
  maxAgeMinutes: number;
  demo?: 'ok' | 'handled' | 'error';
  highlight?: readonly string[];
}) {
  return (
    <>
      <header className="q-top gingham">
        <div className="d-wrap">
          <BigName t="Message queue" />
          <div className="q-me">
            {viewer && (
              <>
                <span className="q-who">
                  Signed in as <b>{viewer.name}</b>
                </span>
                <SignOut />
              </>
            )}
            <Link className="d-btn d-btn-paper d-btn-sm" href={links.mods} prefetch={false}>
              <ShieldCheck aria-hidden className="i" size={18} />
              All mod tools
            </Link>
            {links.rewards && (
              <Link className="d-btn d-btn-paper d-btn-sm" href={links.rewards} prefetch={false}>
                <LayoutGrid aria-hidden className="i" size={18} />
                All rewards
              </Link>
            )}
            {links.tts && (
              <Link className="d-btn d-btn-paper d-btn-sm" href={links.tts} prefetch={false}>
                <Mic aria-hidden className="i" size={18} />
                Send a message
              </Link>
            )}
          </div>
          {viewer && notice && (
            <p className="oops" role="status">
              {notice}
            </p>
          )}
        </div>
      </header>

      {access.kind === 'staff' ? (
        <ModQueue
          guildId={guildId}
          approval={approval}
          pending={pending}
          upNext={upNext}
          maxAgeMinutes={maxAgeMinutes}
          currency={currency}
          demo={demo}
          highlight={highlight}
        />
      ) : (
        <Outside
          channel={channel}
          access={access}
          notice={notice}
          loginHref={loginHref}
          recheck={!demo}
        />
      )}
    </>
  );
}

/** The river with no messages on it: why, and the way in. */
function Outside({
  channel,
  access,
  notice,
  loginHref,
  recheck,
}: {
  channel: string;
  access: Exclude<TtsQueueAccess, { kind: 'staff' }>;
  notice: string | null;
  loginHref: string;
  recheck: boolean;
}) {
  const note =
    access.kind === 'signin'
      ? {
          title: 'For the channel’s mods',
          body: `Mods of twitch.tv/${channel} approve or reject TTS messages here before they play. Sign in with Twitch to see them.`,
        }
      : access.kind === 'denied'
        ? {
            title: 'Only the channel’s mods can see this',
            body: `This is where ${channel}’s mods check TTS messages before they play. If you were just made a mod, give it a few minutes: this page checks again by itself.`,
          }
        : ttsAccessCheckNote(access, 'this page');
  const recheckMs = ttsQueueRecheckMs(access);

  return (
    <River>
      <div className="big">
        <svg className="pad" viewBox="0 0 600 600" aria-hidden>
          <PadOutline />
        </svg>
        <div className="lane">
          <div className="d-card front note">
            <h2>{note.title}</h2>
            <p>{note.body}</p>
            {access.kind === 'signin' && (
              <>
                {notice && (
                  <p className="oops" role="status">
                    {notice}
                  </p>
                )}
                <a className="d-btn" href={loginHref}>
                  <BrandIcon n="twitch" size={21} />
                  Sign in with Twitch
                </a>
              </>
            )}
            {recheckMs !== null && (
              <span className="d-chip d-chip-blush">
                <span className="d-dot" aria-hidden />
                Checking again by itself
              </span>
            )}
            {/* Signed in but not let in this time: keep checking, so a mod is never stuck here. */}
            {recheck && recheckMs !== null && <TtsQueueRefresher intervalMs={recheckMs} />}
          </div>
        </div>
      </div>
      <div className="air">
        <Snapper />
      </div>
    </River>
  );
}
