import type { CSSProperties, ReactNode } from 'react';
import { FROG_COPIES_PER_SHINY, type TwitchChatConfig } from '@refx/shared';
import { frogBoxTerms, frogProgressText, type FrogBook } from '../../../lib/frog-page';
import { BoxBack, BoxFront, BoxLid } from '../../twitch/frogs/box-art';
import { Art } from '../art';
import { BigName } from '../big-name';
import { TwitchSignIn } from '../rewards/purse';
import { SignOut } from '../sign-out';
import { FrogShelves } from './frog-shelves';
import './frogs.css';

/**
 * The frog collection on the froggo theme: the mystery box on the water, every
 * frog on its shelf, and how to get them. Signed out it is a catalogue with
 * every frog in colour; signed in, the viewer's own are, and the rest are
 * silhouettes. Everything comes worked out from the page (frogs-page.tsx).
 */
export function FrogsView({
  config,
  book,
  viewer,
  signInHref,
  notice,
}: {
  config: Pick<TwitchChatConfig, 'frogBox' | 'points'>;
  book: FrogBook;
  /** Null when nobody is signed in. */
  viewer: { name: string; balance: number | null; ignored: boolean } | null;
  signInHref: string;
  /** Why a sign-in didn't work. */
  notice: string | null;
}) {
  const { open } = config.frogBox;
  const { price } = frogBoxTerms(config);
  const currency = config.points.name;
  return (
    <>
      <header className="d-top gingham fc-top" data-water-zone="1">
        <div className="d-top-water">
          <canvas data-water="day" aria-hidden="true" />
        </div>
        <div className="d-wrap d-top-in">
          <div className="d-top-say">
            <BigName t="Frog collection" className="fc-name" />
            <p className="d-lead" data-in="rise" style={{ '--d': '0.2s' } as CSSProperties}>
              {price ? (
                <>
                  Type <b className="fc-cmd">!{open.command}</b> in chat to open a mystery box
                  {price === 'free' ? '. It’s free' : ` for ${price}`}, and the frog inside is yours
                  for good.
                </>
              ) : (
                'Mystery boxes are closed right now. Every frog that was found stays with its owner.'
              )}
            </p>
            <section
              className="d-card fc-me"
              aria-label="Your collection"
              data-in="rise"
              style={{ '--d': '0.3s' } as CSSProperties}
            >
              {viewer ? (
                <>
                  <div className="fc-who">
                    <p>
                      <span className="sr">Signed in as </span>
                      {viewer.name}, you have
                    </p>
                    <SignOut className="fc-out" icon={false} />
                  </div>
                  <p className="fc-n num">{frogProgressText(book)}</p>
                  <div className="fc-bar" aria-hidden>
                    <i style={{ width: `${(book.owned / Math.max(1, book.total)) * 100}%` }} />
                  </div>
                  {viewer.balance !== null && (
                    <p className="fc-purse">
                      <Art n="ribbit" w={26} />
                      <span>
                        <b className="num">{viewer.balance.toLocaleString('en-US')}</b> {currency}{' '}
                        to spend
                      </span>
                    </p>
                  )}
                  {viewer.ignored && (
                    <p className="fc-oops">
                      This account is set to be ignored here, so it can’t open boxes.
                    </p>
                  )}
                </>
              ) : (
                <>
                  <p>
                    These are all {book.total} frogs. Sign in with Twitch to see which ones are
                    yours.
                  </p>
                  <TwitchSignIn href={signInHref} />
                </>
              )}
              {notice && (
                <p className="fc-oops" role="status">
                  {notice}
                </p>
              )}
            </section>
          </div>
          <div className="d-top-art fc-box" aria-hidden="true">
            <Art n="pad" />
            <span data-in="drop" className="fc-box-in">
              <BoxBack />
              <BoxFront />
              <BoxLid />
            </span>
          </div>
        </div>
      </header>

      <div className="d-sec">
        <div className="d-wrap">
          <FrogShelves book={book} />
        </div>
      </div>

      <section className="d-sec d-sage" aria-labelledby="fc-how">
        <span className="d-scallop" style={{ '--c': 'var(--bg-sage)' } as CSSProperties} />
        <div className="d-wrap">
          <h2 className="d-h2" id="fc-how">
            How to get frogs
          </h2>
          <FrogSteps config={config} />
        </div>
      </section>
    </>
  );
}

const PADS = ['blush', undefined, 'gold', undefined] as const;

/** Open, collect, make a Shiny, show off. The names are whatever the settings call them. */
function FrogSteps({ config }: { config: Pick<TwitchChatConfig, 'frogBox' | 'points'> }) {
  const { open, collection, show } = config.frogBox;
  const { price, rules } = frogBoxTerms(config);
  const steps: { title: ReactNode; text: ReactNode }[] = [
    {
      title: (
        <>
          Type <Cmd name={open.command} />
        </>
      ),
      text: [
        price === null
          ? 'Boxes are closed right now.'
          : price === 'free'
            ? 'A box is free.'
            : `A box costs ${price}.`,
        ...rules,
      ].join(' '),
    },
    {
      title: 'Watch it open on stream',
      text: 'A frog hops out and joins your collection. It stays yours for good.',
    },
    {
      title: `${FROG_COPIES_PER_SHINY} copies make a Shiny`,
      text: 'Pulled one you already have? Keep it. The fifth copy turns all five into one Shiny frog.',
    },
    {
      title: 'Show them off',
      text: (
        <>
          <Cmd name={collection.command} /> puts your collection on stream, and{' '}
          <Cmd name={`${show.command} 7`} /> shows frog #7 up close.
        </>
      ),
    },
  ];
  return (
    <ol className="fc-steps">
      {steps.map((step, i) => (
        <li key={i}>
          <Art n="pad-top" tone={PADS[i]} w={64} />
          <div>
            <h3 className="d-h3">{step.title}</h3>
            <p>{step.text}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}

const Cmd = ({ name }: { name: string }) => <b className="fc-cmd">!{name}</b>;
