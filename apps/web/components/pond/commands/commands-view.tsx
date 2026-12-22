import type { CSSProperties } from 'react';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import type { PublicSection } from '../../../lib/twitch-public-commands';
import { Art } from '../art';
import { BigName } from '../big-name';
import { CommandsBoard } from './board';
import './commands.css';

/** The pond behind the heading: hills, water, reeds and two frogs out swimming. */
function Scenery() {
  return (
    <div className="cm-top gingham" data-water-zone="1" aria-hidden="true">
      <svg className="cm-hills" viewBox="0 0 1440 96" preserveAspectRatio="none">
        <path
          d="M0 52 C160 6 300 12 440 50 C600 4 760 2 920 46 C1080 8 1260 6 1440 44 V96 H0 Z"
          fill="#dbe7c9"
        />
        <path
          d="M0 78 C180 44 340 48 500 76 C680 42 860 46 1020 76 C1180 50 1320 50 1440 70 V96 H0 Z"
          fill="#c4d9ae"
        />
      </svg>
      <div className="d-top-water">
        <canvas data-water="day" />
      </div>
      <span className="cm-bit is-left" style={{ left: -30, bottom: 34, width: 116 }}>
        <Art n="reeds" />
      </span>
      <span className="cm-bit is-left" style={{ right: -36, bottom: 26, width: 128 }}>
        <Art n="reeds" />
      </span>
      <span className="cm-bit wade is-left" style={{ left: '23%', bottom: 20, width: 76 }}>
        <span className="wd-f">
          <Art n="peek" />
        </span>
      </span>
      <span className="cm-bit wade is-left" style={{ left: '37%', bottom: 52, width: 64 }}>
        <span className="wd-f">
          <Art n="peek" mood="happy" />
        </span>
      </span>
      <span className="cm-bit is-left" style={{ left: '47%', bottom: -6, width: 96 }}>
        <span data-float="4" style={{ display: 'block' }}>
          <Art n="lotus" />
        </span>
      </span>
    </div>
  );
}

/** Where else to spend: only the pages this channel has open. */
function More({
  currency,
  shopHref,
  ttsHref,
}: {
  currency: string;
  shopHref: string | null;
  ttsHref: string | null;
}) {
  if (!shopHref && !ttsHref) return null;
  return (
    <div className="cm-more" data-in="rise">
      <h2>Got {currency} to spend?</h2>
      {shopHref && (
        <Link className="cm-big" href={shopHref} prefetch={false}>
          <span aria-hidden="true">
            <Art n="mushroom" w={50} />
            <Art n="lotus" w={62} />
          </span>
          <span>
            <b>The rewards shop</b>
            <span>Every reward, with its price.</span>
          </span>
          <ArrowRight aria-hidden className="i" size={22} />
        </Link>
      )}
      {ttsHref && (
        <Link className="cm-big" href={ttsHref} prefetch={false}>
          <span aria-hidden="true">
            <Art n="frog" wear="headphones" w={90} />
          </span>
          <span>
            <b>Say it out loud</b>
            <span>Your message, read on stream.</span>
          </span>
          <ArrowRight aria-hidden className="i" size={22} />
        </Link>
      )}
    </div>
  );
}

/** The chat commands page on the froggo theme. */
export function CommandsView({
  channel,
  currency,
  sections,
  shopHref,
  ttsHref,
}: {
  channel: string;
  /** The points' configured name. */
  currency: string;
  sections: PublicSection[];
  shopHref: string | null;
  ttsHref: string | null;
}) {
  // The points group goes by the currency's own name.
  const named = sections.map((s) => (s.id === 'points' ? { ...s, title: currency } : s));
  const empty = named.length === 0;
  const intro = (
    <>
      <BigName t="Chat commands" />
      <p className="d-lead" data-in="rise" style={{ '--d': '0.2s' } as CSSProperties}>
        Type these in{' '}
        <a
          href={`https://twitch.tv/${encodeURIComponent(channel)}`}
          target="_blank"
          rel="noopener noreferrer"
        >
          {channel}’s Twitch chat<span className="sr"> (opens in a new tab)</span>
        </a>{' '}
        and Professor Hopps answers.{!empty && ' Press one to copy it and see what it does.'}
      </p>
    </>
  );

  return (
    <div className={empty ? 'cm is-empty' : 'cm'}>
      <Scenery />
      {empty ? (
        <div className="d-wrap">
          <header className="cm-say">{intro}</header>
          <div className="d-card cm-nothing-yet">
            <Art n="frog" mood="sleep" w={140} />
            <p>No chat commands here yet.</p>
          </div>
        </div>
      ) : (
        <CommandsBoard
          sections={named}
          currency={currency}
          intro={intro}
          more={<More currency={currency} shopHref={shopHref} ttsHref={ttsHref} />}
        />
      )}
    </div>
  );
}
