import { BellRing, Leaf } from 'lucide-react';
import type { CSSProperties } from 'react';
import type { HomepageView } from '../../../lib/homepage';
import { Art } from '../art';
import { BigName } from '../big-name';
import { BrandIcon } from '../brand-icon';
import { External } from '../external';
import { Bedroom } from './bedroom';
import { HeroScene } from './hero-scene';
import { BackIn, NextStreamLine, type NextStreamProps } from './next-stream';
import { nameLength } from './words';

/**
 * The top of the homepage: the pond, her name, and the television. While she
 * is live it shows her stream; the rest of the time it is her bedroom, with
 * how long until she is back.
 */
export function Hero({ view, twitchUrl }: { view: HomepageView; twitchUrl: string }) {
  const { homepage, live } = view;
  const stream = live.status === 'live' ? live.stream : null;
  const next: NextStreamProps | null =
    homepage.schedule.length > 0
      ? {
          rows: homepage.schedule,
          zone: homepage.timezone,
          durationHours: homepage.durationHours,
          serverNow: view.now,
          liveKnown: live.status === 'offline',
        }
      : null;

  return (
    <HeroScene>
      <svg className="hero-hills" viewBox="0 0 1440 230" preserveAspectRatio="none" aria-hidden>
        <path
          d="M0 96 C120 26 260 30 380 88 C500 28 690 8 850 80 C980 20 1180 10 1440 92 V230 H0 Z"
          fill="#dbe7c9"
        />
        <path
          d="M0 160 C160 92 330 104 470 158 C640 92 820 96 980 156 C1130 104 1300 100 1440 150 V230 H0 Z"
          fill="#c4d9ae"
        />
      </svg>
      <div className="hero-water">
        <canvas data-water="day" />
      </div>
      <span className="on-water reed-l" data-depth="6">
        <Art n="reeds" />
      </span>
      <span className="on-water reed-r" data-depth="6">
        <Art n="reeds" />
      </span>
      <span className="on-water fly-by">
        <Art n="dragonfly" />
      </span>
      {/* The chat has come out to watch. */}
      {stream &&
        (['a', 'b', 'c', 'd'] as const).map((spot) => (
          <span key={spot} className={`on-water wade t-${spot}`} data-depth="16">
            <span className="wd-f">
              <Art
                n="peek"
                mood={spot === 'b' ? 'happy' : undefined}
                wear={spot === 'd' ? 'glasses' : undefined}
              />
            </span>
          </span>
        ))}
      <span className="on-water star-pad" data-depth="12">
        <span className="sit" data-float="7">
          {stream ? (
            <Art n="frog" className="star-frog" />
          ) : (
            <>
              <Art n="frog" mood="sleep" wear="nightcap" className="star-frog" />
              <span className="star-zzz">
                <Art n="zzz" w={58} />
              </span>
            </>
          )}
          <Art n="pad" />
        </span>
      </span>
      <span className="on-water near-l" data-depth="22">
        <span className="block" data-float="5">
          <Art n="pad" tone="dark" />
        </span>
      </span>
      <span className="on-water near-r" data-depth="24">
        <span className="block" data-float="6">
          <Art n="lotus" />
        </span>
      </span>

      <div className="d-wrap hero-in">
        {homepage.eyebrow && (
          <span className="d-chip d-chip-sage" data-in="pop">
            <Leaf aria-hidden className="i" size={17} />
            {homepage.eyebrow}
          </span>
        )}
        <BigName
          t={view.displayName}
          className="name"
          style={{ '--len': nameLength(view.displayName) } as CSSProperties}
        />
        <div className="hero-row">
          <div className="hero-say">
            {homepage.tagline && (
              <p className="d-lead" data-in="rise" style={{ '--d': '0.15s' } as CSSProperties}>
                {homepage.tagline}
              </p>
            )}
            {stream ? (
              <div className="hero-live" data-in="rise" style={{ '--d': '0.2s' } as CSSProperties}>
                <span className="d-chip d-chip-live">
                  <span className="d-dot" />
                  Live now
                </span>
                <span>
                  {stream.game ? (
                    <>
                      Playing <b>{stream.game}</b>
                    </>
                  ) : (
                    'Streaming on Twitch'
                  )}
                  {stream.viewers > 0 && <> · {stream.viewers.toLocaleString('en-US')} watching</>}
                </span>
              </div>
            ) : (
              next && <NextStreamLine {...next} />
            )}
            <div className="hero-cta" data-in="rise" style={{ '--d': '0.25s' } as CSSProperties}>
              <External href={twitchUrl} className="d-btn">
                {live.status === 'offline' ? (
                  <BellRing aria-hidden className="i" size={20} />
                ) : (
                  <BrandIcon n="twitch" size={21} />
                )}
                {stream
                  ? 'Watch live now'
                  : live.status === 'offline'
                    ? 'Follow on Twitch'
                    : 'Watch on Twitch'}
              </External>
              {homepage.discord.invite && (
                <External href={homepage.discord.invite} className="d-btn d-btn-paper">
                  <BrandIcon n="discord" size={21} />
                  Join the Discord
                </External>
              )}
            </div>
          </div>

          <div className="hero-tv" data-in="rise" style={{ '--d': '0.2s' } as CSSProperties}>
            <svg className="tv-ant" viewBox="0 0 150 62" aria-hidden>
              <path
                d="M75 60 L36 12 M75 60 L118 6"
                stroke="#4a2c24"
                strokeWidth="6"
                strokeLinecap="round"
              />
              <circle cx="35" cy="11" r="8" fill="#f3c969" stroke="#4a2c24" strokeWidth="5" />
              <circle cx="119" cy="9" r="8" fill="#8dbb73" stroke="#4a2c24" strokeWidth="5" />
            </svg>
            <External
              href={live.status === 'offline' ? `${twitchUrl}/videos` : twitchUrl}
              className="tv"
            >
              <span className="tv-screen">
                {stream ? (
                  <>
                    {stream.thumbnail ? (
                      <img
                        className="tv-pic"
                        src={stream.thumbnail}
                        srcSet={
                          stream.thumbnailHd
                            ? `${stream.thumbnail} 640w, ${stream.thumbnailHd} 1280w`
                            : undefined
                        }
                        sizes="(min-width: 821px) 520px, calc(100vw - 80px)"
                        alt=""
                        width={640}
                        height={360}
                        decoding="async"
                        fetchPriority="high"
                      />
                    ) : (
                      <>
                        <Art n="forest" className="tv-pic" />
                        <span className="tv-host">
                          <Art n="frog" wear="headphones" />
                        </span>
                      </>
                    )}
                    <span className="d-chip d-chip-live tv-tag" aria-hidden>
                      <span className="d-dot" />
                      Live
                    </span>
                    <span className="tv-play" aria-hidden>
                      <BrandIcon n="play" size={38} />
                    </span>
                  </>
                ) : (
                  <span className="tv-off">
                    <Bedroom />
                    {next ? (
                      <BackIn {...next} />
                    ) : (
                      <span className="tv-say">
                        <span>Back in the pond soon</span>
                      </span>
                    )}
                  </span>
                )}
              </span>
              <span className="tv-bar">
                <span className="tv-title">
                  {stream
                    ? stream.title || 'Live on Twitch'
                    : live.status === 'offline'
                      ? 'Watch past streams while she naps'
                      : 'Find her streams on Twitch'}
                </span>
                <span className="tv-knobs" aria-hidden>
                  <i />
                  <i />
                </span>
              </span>
              {stream && <span className="sr">Watch the stream on Twitch</span>}
            </External>
            <span className="tv-pad" aria-hidden />
          </div>
        </div>
      </div>
    </HeroScene>
  );
}
