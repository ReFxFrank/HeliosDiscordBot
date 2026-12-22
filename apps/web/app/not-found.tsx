import type { Metadata } from 'next';
import Link from 'next/link';
import { House } from 'lucide-react';
import { TroubleAlone } from '../components/pond/trouble/trouble-alone';
import { TroubleScene } from '../components/pond/trouble/trouble-scene';

export const metadata: Metadata = { title: 'Page not found' };

/**
 * Every address that doesn't exist, and every notFound(), on the public pages
 * and the dashboard alike. Built once at build time, so it knows nothing about
 * this instance: only "/" and /servers are always there.
 */
export default function NotFound() {
  return (
    <TroubleAlone>
      <TroubleScene
        kind="lost"
        title="This pad drifted off"
        text="There’s no page at this address. It may have moved, or the link has a typo."
      >
        {/* A plain <a>: "/" needs its own Content-Security-Policy (see next.config.ts). */}
        <a className="d-btn tr-go" href="/">
          <House aria-hidden className="i" size={20} />
          Back home
        </a>
        <Link className="d-btn d-btn-paper" href="/servers" prefetch={false} rel="nofollow">
          Your servers
        </Link>
      </TroubleScene>
    </TroubleAlone>
  );
}
