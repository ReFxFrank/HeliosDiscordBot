import type { CSSProperties } from 'react';
import Link from 'next/link';
import { rewardPerks, type TwitchChatConfig } from '@refx/shared';
import { formatSeconds } from '../../../lib/viewer-rewards';
import { ttsVoiceOptions, type TtsSendState } from '../../../lib/viewer-tts';
import { Art } from '../art';
import { BigName } from '../big-name';
import { BrandIcon } from '../brand-icon';
import { PublicShell, type PondSite } from '../public-shell';
import { Booth, type SendTts } from './booth';
import { SpeakMessages, type SpeakMessage } from './messages';
import { SignOut } from '../sign-out';
import './speak.css';

/**
 * The text to speech page on the froggo theme: the speech bubble is the form,
 * the frog beside it is the voice it's read in, and below are the viewer's own
 * messages. Everything comes worked out from the page (tts-page.tsx).
 */
export function SpeakPage({
  site,
  guildId,
  config,
  viewer,
  notice,
  ignored,
  state,
  price,
  live,
  messages,
  now,
  signInHref,
  rewardsHref,
  queueHref,
  send,
}: {
  site: PondSite;
  guildId: string;
  config: TwitchChatConfig;
  /** Null when nobody is signed in. */
  viewer: { name: string; balance: number } | null;
  /** Why a sign-in didn't work. */
  notice: string | null;
  /** The account is on an ignored or blocked list: it can't send. */
  ignored: boolean;
  state: TtsSendState;
  /** What this viewer pays. */
  price: number;
  live: boolean;
  messages: SpeakMessage[];
  now: number;
  signInHref: string;
  /** The rewards page, while it is open. */
  rewardsHref: string | null;
  /** Where messages are approved, for the people who can. */
  queueHref: string | null;
  send: SendTts;
}) {
  const { tts, points, rewards } = config;
  const currency = points.name;
  const base = tts.command.cost;
  const voices = ttsVoiceOptions(tts);
  const perks = rewardPerks(rewards.pricing);

  return (
    <PublicShell site={site} className="pg-speak">
      <section
        className="sp-scene gingham"
        style={{ '--more': Math.ceil(voices.length / 4) - 1 } as CSSProperties}
        data-water-zone
        aria-label="Write a message"
      >
        <Scenery />
        <Booth
          guildId={guildId}
          state={state}
          voices={voices}
          price={price}
          basePrice={base}
          currency={currency}
          earns={points.perInterval > 0}
          viewer={viewer}
          maxChars={tts.maxChars}
          announceName={tts.announceName}
          asleep={tts.liveOnly && !live}
          modsCheck={tts.requireApproval}
          signInHref={signInHref}
          serverNow={now}
          send={send}
        >
          <header className="sp-say">
            <div>
              <BigName t="Say it out loud" />
              <p className="d-lead" data-in="rise" style={{ '--d': '0.2s' } as CSSProperties}>
                Fill the bubble and a frog reads it on stream
                {tts.announceName ? ', with your name first' : ''}. Tap{' '}
                {voices.length > 1 ? 'a frog to hear its' : 'the frog to hear its'} voice.
              </p>
            </div>
            <section
              className="sp-me"
              aria-label="Your account"
              data-in="rise"
              style={{ '--d': '0.3s' } as CSSProperties}
            >
              {viewer ? (
                <>
                  <div className="sp-purse">
                    <Art n="ribbit" w={46} />
                    <p>
                      <small>
                        <span className="sr">Signed in as </span>
                        {viewer.name}, you have
                      </small>
                      <b className="num">
                        {viewer.balance.toLocaleString('en-US')} {currency}
                      </b>
                    </p>
                  </div>
                  <div className="sp-links">
                    {queueHref && (
                      <Link href={queueHref} prefetch={false}>
                        Approve messages
                      </Link>
                    )}
                    {rewardsHref && (
                      <Link href={rewardsHref} prefetch={false}>
                        All rewards
                      </Link>
                    )}
                    <SignOut className="sp-out" icon={false} />
                  </div>
                  {ignored && (
                    <p className="sp-oops">
                      This account is set to be ignored here, so it can’t send messages.
                    </p>
                  )}
                </>
              ) : (
                <a className="d-btn d-btn-paper" href={signInHref}>
                  <BrandIcon n="twitch" size={20} />
                  Sign in with Twitch
                </a>
              )}
              {notice && (
                <p className="sp-oops" role="status">
                  {notice}
                </p>
              )}
            </section>
          </header>
        </Booth>
      </section>

      <section className="d-sec">
        <div className="d-wrap sp-below">
          <div>
            <h2 className="d-h2">Your messages</h2>
            {viewer ? (
              <SpeakMessages rows={messages} currency={currency} now={now} />
            ) : (
              <p className="d-lead sp-none">
                Sign in with Twitch to see your {currency} and what you’ve sent.
              </p>
            )}
          </div>
          <div>
            <h2 className="d-h3">After you press send</h2>
            <ol className="sp-steps">
              <li>
                <Art n="pad-top" tone="blush" w={54} />
                <div>
                  <b>The bot checks it</b>
                  <p>Like any message in chat. Pond rules apply.</p>
                </div>
              </li>
              {tts.requireApproval && (
                <li>
                  <Art n="pad-top" tone="blush" w={54} />
                  <div>
                    <b>A mod approves it</b>
                    <p>Every message, every time.</p>
                  </div>
                </li>
              )}
              <li>
                <Art n="pad-top" w={54} />
                <div>
                  <b>It joins the queue</b>
                  <p>Chat hears about it, and messages are read in turn.</p>
                </div>
              </li>
              <li>
                <Art n="pad-top" tone="gold" w={54} />
                <div>
                  <b>It’s read out loud</b>
                  {base > 0 && <p>If it isn’t, you get your {currency} back.</p>}
                </div>
              </li>
            </ol>
            <p className="sp-rules">
              {tts.liveOnly
                ? 'It works while she’s live, and one of yours waits at a time.'
                : 'One of yours waits at a time.'}
              {tts.userCooldown > 0 && ` Leave ${wait(tts.userCooldown)} between your messages.`}
              {base > 0 && perks && ` ${perks}.`}
              {tts.command.enabled && (
                <>
                  {' '}
                  In chat, type <b>!tts</b> and your message.
                </>
              )}
            </p>
          </div>
        </div>
      </section>
    </PublicShell>
  );
}

/** "45 seconds", "1 minute", or "1:30" when it isn't a round number. */
function wait(seconds: number): string {
  if (seconds < 60) return seconds === 1 ? '1 second' : `${seconds} seconds`;
  if (seconds % 60) return formatSeconds(seconds);
  return seconds === 60 ? '1 minute' : `${seconds / 60} minutes`;
}

/** Hills, reeds and the water everybody sits on. */
function Scenery() {
  return (
    <>
      <svg className="sp-hills" viewBox="0 0 1440 190" preserveAspectRatio="none" aria-hidden>
        <path
          d="M0 84 C150 16 300 24 470 82 C640 10 820 8 980 70 C1130 20 1290 16 1440 74 V190 H0 Z"
          fill="#dbe7c9"
        />
        <path
          d="M0 136 C180 78 340 88 520 136 C700 80 880 84 1040 134 C1200 88 1330 88 1440 124 V190 H0 Z"
          fill="#c4d9ae"
        />
      </svg>
      <div className="sp-water">
        <canvas data-water="day" aria-hidden />
      </div>
      <Art n="reeds" className="sp-reed is-left" />
      <Art n="reeds" className="sp-reed is-right" />
      <span className="sp-cloud" data-float="8" data-sway="0.6" aria-hidden>
        <Art n="cloud" />
      </span>
    </>
  );
}
