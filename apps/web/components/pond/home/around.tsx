import type { CSSProperties, ReactNode } from 'react';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { clsx } from 'clsx';
import type { HomepageView, PondPage } from '../../../lib/homepage';
import type { PondCards } from '../../../lib/homepage-cards';
import { Art } from '../art';

/**
 * "Around the pond": a card for each of the channel's open pages, with a look
 * inside it: the top three, a few rewards, commands and emotes, all real.
 */

const TITLES: Record<PondPage['key'], string> = {
  leaderboard: 'Leaderboard',
  rewards: 'Rewards shop',
  tts: 'Say it out loud',
  frogs: 'Frog collection',
  commands: 'Chat commands',
  emotes: 'Emotes',
};
const ORDER: PondPage['key'][] = ['leaderboard', 'rewards', 'tts', 'frogs', 'commands', 'emotes'];

/** How many of the twelve columns each card takes, by how many cards there are. */
const COLUMNS: Record<number, number[]> = {
  1: [12],
  2: [6, 6],
  3: [4, 4, 4],
  4: [7, 5, 5, 7],
  5: [5, 4, 3, 5, 7],
  6: [5, 4, 3, 3, 4, 5],
};

/** The order on the podium: second, first, third. */
const STEPS = [
  { place: 2, className: 'step-2' },
  { place: 1, className: 'step-1' },
  { place: 3, className: 'step-3' },
] as const;

function Podium({ podium }: { podium: PondCards['podium'] }) {
  return (
    <span className="podium">
      {STEPS.map(({ place, className }) => {
        const viewer = podium[place - 1];
        if (!viewer) return <span key={place} />;
        return (
          <span key={place}>
            {viewer.avatar ? (
              <img
                className="face"
                src={viewer.avatar}
                alt=""
                width={52}
                height={52}
                loading="lazy"
                decoding="async"
              />
            ) : (
              <span className="face" aria-hidden>
                {[...viewer.name][0]}
              </span>
            )}
            <span className="podium-name cut">
              <span className="sr">{place}. </span>
              {viewer.name}
            </span>
            <i className={className} data-in="growup" aria-hidden>
              {place}
            </i>
          </span>
        );
      })}
    </span>
  );
}

function Tickets({ rewards, currency }: { rewards: PondCards['rewards']; currency: string }) {
  return (
    <span className="tickets">
      {rewards.map(({ title, cost }, i) => (
        <span key={i} className="ticket">
          <span>{title}</span>
          <b>
            <Art n="ribbit" w={24} />
            {cost.toLocaleString('en-US')}
            <span className="sr"> {currency}</span>
          </b>
        </span>
      ))}
    </span>
  );
}

const WAVE = [0.4, 0.9, 0.6, 1, 0.5, 0.8, 1, 0.45, 0.75, 0.95, 0.5];

function Inside({ page, view }: { page: PondPage['key']; view: HomepageView }): ReactNode {
  const { cards, currency } = view;
  switch (page) {
    case 'leaderboard':
      return cards.podium.length > 0 && <Podium podium={cards.podium} />;
    case 'rewards':
      return (
        cards.rewards.length > 0 && (
          <Tickets rewards={cards.rewards} currency={currency ?? 'points'} />
        )
      );
    case 'tts':
      return (
        <span className="bubble" aria-hidden>
          <b>hello froggo, love the stream!</b>
          <span className="wave" data-on="true">
            {WAVE.map((h, i) => (
              <i key={i} style={{ '--h': h, '--n': (i * 3) % 5 } as CSSProperties} />
            ))}
          </span>
        </span>
      );
    case 'frogs':
      return (
        <span className="b-pals" aria-hidden>
          <Art n="frog" wear="nightcap" mood="sleep" />
          <Art n="frog" wear="crown" mood="happy" />
          <Art n="frog" wear="headphones" />
        </span>
      );
    case 'commands':
      return (
        cards.commands.length > 0 && (
          <span className="cmds">
            {cards.commands.map((name, i) => (
              <span key={name} data-float={4 + (i % 3)}>
                !{name}
              </span>
            ))}
          </span>
        )
      );
    case 'emotes':
      return cards.emotes.length > 0 ? (
        <span className="emo">
          {cards.emotes.map((emote) => (
            <span key={emote.name}>
              <img src={emote.url} alt="" width={84} height={84} loading="lazy" decoding="async" />
              <span className="cut">{emote.name}</span>
            </span>
          ))}
        </span>
      ) : (
        <span className="emo" aria-hidden>
          <Art n="blossom" w={76} />
          <Art n="lotus" w={110} />
          <Art n="blossom" w={76} />
        </span>
      );
  }
}

export function Around({ view }: { view: HomepageView }) {
  const pages = ORDER.flatMap((key) => view.pages.find((page) => page.key === key) ?? []);
  if (pages.length === 0) return null;
  const columns = COLUMNS[pages.length] ?? [];
  const spend = pages.some((page) => page.key === 'rewards');
  return (
    <section className="d-sec" id="pages" aria-labelledby="pages-title">
      <div className="d-wrap">
        <div className="mid">
          <div className="d-ribbon d-ribbon-sage" data-in="unroll">
            <h2 id="pages-title">Around the pond</h2>
          </div>
          <p className="d-lead">
            {view.currency && spend
              ? `Watch, chat, earn ${view.currency}, spend them on chaos.`
              : 'Everything else there is to do here.'}
          </p>
        </div>
        <div className="bento">
          {pages.map((page, i) => (
            <Link
              key={page.key}
              href={page.href}
              prefetch={false}
              className={clsx('d-card', `b-${page.key}`)}
              style={{ '--cols': columns[i] ?? 6 } as CSSProperties}
              data-in="rise"
            >
              <h3 className="d-h3 b-go">
                {TITLES[page.key]}
                <ArrowRight aria-hidden className="i" size={20} />
              </h3>
              <p className="b-note">{page.description}</p>
              <span className="b-show">
                <Inside page={page.key} view={view} />
              </span>
            </Link>
          ))}
        </div>
      </div>
    </section>
  );
}
