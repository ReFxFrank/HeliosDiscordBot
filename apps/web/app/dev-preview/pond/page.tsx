import type { Metadata, Viewport } from 'next';
import { notFound } from 'next/navigation';
import { Art } from '../../../components/pond/art';
import { BigName } from '../../../components/pond/big-name';
import { PublicShell } from '../../../components/pond/public-shell';

/** DEV ONLY: the public pages' frame and shared parts on their own (see dev-preview/home). */
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Pond parts preview', robots: { index: false } };
export const viewport: Viewport = { themeColor: '#fbf3e4' };

const TABS = ['rewards', 'tts', 'commands', 'emotes', 'leaderboard'].map((key) => ({
  key,
  href: `/${key}`,
  label: key,
  current: key === 'commands' ? ('page' as const) : undefined,
}));

export default async function PondPreview({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  if (process.env.DASHBOARD_PREVIEW !== '1' || process.env.NODE_ENV === 'production') notFound();
  const live = (await searchParams).live === '1';
  return (
    <PublicShell
      className="pg-parts"
      site={{
        channel: 'thesleepyfroggo',
        homeHref: '/',
        tabs: TABS,
        minecraft: true,
        mods: { href: '/mods' },
        live,
        about: 'Cozy Canadian frog VTuber',
        credits: ['Frog VTuber by MarinkiArt', 'Emotes by AnimationsByK & SupuDigital'],
        community: 'Tadpoles',
        dashboardHref: '/dashboard',
      }}
    >
      <header className="d-top gingham" data-water-zone>
        <div className="d-top-water">
          <canvas data-water="day" aria-hidden />
        </div>
        <div className="d-wrap d-top-in">
          <div className="d-top-say">
            <BigName t="Pond parts" />
            <p className="d-lead" data-in="rise">
              Everything shared, with a <a href="#x">link in the text</a>.
            </p>
            <div className="d-tabs" role="group" aria-label="Pick">
              <span className="marker d-marker" data-marker="on" aria-hidden />
              <button type="button" className="d-tab" aria-pressed="true">
                One
              </button>
              <button type="button" className="d-tab" aria-pressed="false">
                Two
              </button>
            </div>
          </div>
          <div className="d-top-art">
            <span data-float="7" style={{ display: 'block' }}>
              <Art n="frog" w={170} />
            </span>
          </div>
        </div>
      </header>
      <section className="d-sec">
        <div className="d-wrap">
          <div className="d-ribbon" data-in="unroll">
            <h2>A ribbon</h2>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, marginBlock: 24 }}>
            <button type="button" className="d-btn">
              Pine
            </button>
            <button type="button" className="d-btn d-btn-paper">
              Paper
            </button>
            <button type="button" className="d-btn d-btn-salmon d-btn-sm">
              Small
            </button>
            <button type="button" className="d-btn" disabled>
              Off
            </button>
            <span className="d-chip d-chip-live">
              <span className="d-dot" />
              Live
            </span>
          </div>
          <article className="d-card" data-in="rise">
            <h3>A card with a plain heading</h3>
            <p>
              <label>
                <span className="d-label">A field</span>
                <input className="d-input" placeholder="Type here" />
              </label>
            </p>
          </article>
        </div>
      </section>
    </PublicShell>
  );
}
