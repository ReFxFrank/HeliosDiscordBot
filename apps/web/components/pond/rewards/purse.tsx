import type { CSSProperties, ReactNode } from 'react';
import Link from 'next/link';
import { Mic, ReceiptText, Store } from 'lucide-react';
import { BrandIcon } from '../brand-icon';
import { PursePic } from './scenery';
import { SignOut } from '../sign-out';

export interface PurseLinks {
  /** The other half of the shop: My redemptions on the shelves' page, All rewards on the viewer's. */
  other: { href: string; label: string; to: 'shop' | 'mine' };
  /** Null while the TTS page is closed. */
  tts: string | null;
  signIn: string;
}

/** Sign in with Twitch: a plain navigation, because forms may only post to this site. */
export function TwitchSignIn({ href, wide = false }: { href: string; wide?: boolean }) {
  return (
    <a
      className={wide ? 'd-btn d-btn-wide' : 'd-btn'}
      style={{ '--face': 'var(--twitch)' } as CSSProperties}
      href={href}
    >
      <BrandIcon n="twitch" size={20} />
      Sign in with Twitch
    </a>
  );
}

/** Who is signed in, what they have to spend and where else to go; or the way to sign in. */
export function Purse({
  name,
  balance,
  currency,
  links,
  notice,
  note,
  pitch,
}: {
  /** Null when nobody is signed in. */
  name: string | null;
  balance: ReactNode;
  currency: string;
  links: PurseLinks;
  /** What went wrong with a sign-in, when something did. */
  notice: string | null;
  /** Anything this account should know (it is on the ignored list). */
  note: string | null;
  /** Why sign in, for somebody who hasn't. */
  pitch: string;
}) {
  const Other = links.other.to === 'shop' ? Store : ReceiptText;
  return (
    <section
      className="d-card purse"
      aria-label="Your account"
      data-in="right"
      style={{ '--d': '0.1s' } as CSSProperties}
    >
      <PursePic />
      {name !== null ? (
        <>
          <div className="purse-who">
            <p>
              Signed in as <b>{name}</b>
            </p>
            <p className="purse-n num">
              {balance} <small>{currency}</small>
            </p>
          </div>
          {notice && (
            <p className="purse-oops purse-row" role="status">
              {notice}
            </p>
          )}
          <div className="purse-links">
            <Link className="plink" href={links.other.href} prefetch={false}>
              <Other aria-hidden className="i" size={17} />
              {links.other.label}
            </Link>
            {links.tts && (
              <Link className="plink" href={links.tts} prefetch={false}>
                <Mic aria-hidden className="i" size={17} />
                Send a TTS
              </Link>
            )}
            <SignOut className="plink" />
          </div>
          {note && <p className="purse-note">{note}</p>}
        </>
      ) : (
        <>
          {notice ? (
            <p className="purse-oops" role="status">
              {notice}
            </p>
          ) : (
            <p className="purse-pitch">{pitch}</p>
          )}
          <div className="purse-links">
            <TwitchSignIn href={links.signIn} wide />
          </div>
        </>
      )}
    </section>
  );
}
