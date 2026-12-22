'use client';

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { Art, type ArtName } from '../art';
import { pond, useScene } from '../pond';
import './songs.css';

/**
 * A record player by the pond: what plays now, and the queue as a crate of
 * sleeves and as a list. When the queue moves on, the next record comes out of
 * the crate and the rows glide up. The sleeves are drawings picked from the
 * video's id (there are no cover pictures), so a song keeps its own.
 */

export interface PondSong {
  id: string;
  videoId: string;
  title: string;
  seconds: number;
  who: string;
}

interface Board {
  playing: PondSong | null;
  queue: PondSong[];
}

/** How many sleeves fit in the crate. */
const SLEEVES_SHOWN = 7;

interface Sleeve {
  art: ArtName;
  tone?: string;
  c: string;
  c2: string;
}

const FIRST_SLEEVE: Sleeve = { art: 'lotus', c: '#b9a3d6', c2: '#e2d6f0' };
const SLEEVES: Sleeve[] = [
  FIRST_SLEEVE,
  { art: 'cloud', c: '#9cc6d4', c2: '#d9ecf1' },
  { art: 'star', tone: 'gold', c: '#e9a595', c2: '#f9e3dc' },
  { art: 'duck', c: '#f3c969', c2: '#fbeabb' },
  { art: 'blossom', c: '#8dbb73', c2: '#dcebcb' },
  { art: 'fish', c: '#e0a9b8', c2: '#f8e1e7' },
  { art: 'dragonfly', c: '#6f9e5d', c2: '#cfe3bf' },
  { art: 'boot', c: '#d98f7e', c2: '#f9e3dc' },
  { art: 'pillow', c: '#9cc6d4', c2: '#d9ecf1' },
  { art: 'mushroom', c: '#f3c969', c2: '#fbeabb' },
  { art: 'leaf', c: '#8dbb73', c2: '#dcebcb' },
];

function sleeveOf(videoId: string): Sleeve {
  let n = 0;
  for (const c of videoId) n = (n * 31 + c.charCodeAt(0)) % 9973;
  return SLEEVES[n % SLEEVES.length] ?? FIRST_SLEEVE;
}

function clock(seconds: number): string {
  const m = Math.floor(seconds / 60);
  return `${m}:${String(seconds % 60).padStart(2, '0')}`;
}

const order = (board: Board) => [board.playing?.id, ...board.queue.map((s) => s.id)].join();

function Cover({ videoId }: { videoId: string }) {
  const sleeve = sleeveOf(videoId);
  return (
    <span
      className="cover"
      style={{ '--c': sleeve.c, '--c2': sleeve.c2 } as CSSProperties}
      aria-hidden="true"
    >
      <i>
        <Art n={sleeve.art} tone={sleeve.tone} />
      </i>
    </span>
  );
}

function SongLink({ song, className }: { song: PondSong; className: string }) {
  return (
    <a
      className={className}
      href={`https://www.youtube.com/watch?v=${encodeURIComponent(song.videoId)}`}
      target="_blank"
      rel="noopener noreferrer"
    >
      {song.title}
      <span className="sr"> (opens on YouTube in a new tab)</span>
    </a>
  );
}

export function SongBoard({
  playing,
  queue,
  heading,
  ask,
  emptyText,
}: Board & {
  /** The page's name and how to ask for a song, above the card. */
  heading: ReactNode;
  /** Beside the list; left out while requests are off. */
  ask?: ReactNode;
  emptyText: string;
}) {
  // What is on screen. It follows the props a moment later, so the rows' old
  // places can be measured before they change.
  const [shown, setShown] = useState<Board>({ playing, queue });
  const [up, setUp] = useState<string | null>(null);
  const [canScratch, setCanScratch] = useState(false);
  const spin = useRef<gsap.core.Tween | null>(null);
  const playingId = shown.playing?.id ?? null;
  const last = useRef(playingId);

  const root = useScene(
    (s, m) => {
      setCanScratch(s.moving);
      const player = s.q('.player');
      const record = s.q<SVGSVGElement>('.spin');
      const card = s.q('.now');
      if (!s.moving || !player || !record || !card) return;
      const turning = m.gsap.to(record, {
        rotation: 360,
        transformOrigin: '50% 50%',
        duration: 3.4,
        ease: 'none',
        repeat: -1,
      });
      s.loop(player, turning);
      turning.timeScale(0);
      m.gsap.to(turning, { timeScale: 1, duration: 0.7, delay: 1.1, ease: 'power2.in' });
      spin.current = turning;
      s.off(() => (spin.current = null));

      // The frog in headphones nods along.
      const nod = s.q('.bob');
      const beat = m.gsap.timeline({ repeat: -1 });
      for (const rotation of [-3, 3]) {
        beat
          .to(nod, {
            y: 7,
            rotation,
            transformOrigin: '50% 100%',
            duration: 0.28,
            ease: 'power2.in',
          })
          .to(nod, { y: 0, rotation: 0, duration: 0.42, ease: 'back.out(2)' });
      }
      s.loop(card, beat);

      s.qa('.note').forEach((note, i) => {
        const x = i * 26;
        s.loop(
          note,
          m.gsap.fromTo(
            note,
            { x, y: 2, opacity: 0, rotation: -14, scale: 0.6 },
            {
              keyframes: [
                { opacity: 1, scale: 1, y: -14, x: x + 12, rotation: 8, duration: 0.6 },
                { y: -40, x: x - 8, rotation: -10, duration: 0.9 },
                { opacity: 0, y: -70, x: x + 10, duration: 0.7 },
              ],
              ease: 'none',
              repeat: -1,
              repeatDelay: 1.4,
              delay: 1.2 + i * 1.7,
            },
          ),
        );
      });
    },
    [playingId],
  );

  useEffect(() => {
    const next = { playing, queue };
    if (order(next) === order(shown)) return;
    queueMicrotask(() => pond.resort(root.current, '.song', () => setShown(next)));
  }, [playing, queue, shown, root]);

  // Another song: its record flies out of the crate onto the platter.
  useLayoutEffect(() => {
    if (last.current === playingId) return;
    last.current = playingId;
    const gsap = pond.gsap;
    const el = root.current;
    const disc = el?.querySelector('.disc');
    const crate = el?.querySelector('.crate');
    if (!gsap || pond.still() || !el || !disc || !crate) return;
    const to = disc.getBoundingClientRect();
    const from = crate.getBoundingClientRect();
    const tl = gsap
      .timeline()
      .fromTo(
        disc,
        {
          x: from.left + from.width / 2 - to.left - to.width / 2,
          y: from.top - to.top - to.height / 2,
          scale: 0.4,
        },
        { x: 0, y: 0, scale: 1, duration: 0.75, ease: 'power2.inOut', clearProps: 'transform' },
        0,
      )
      .fromTo(
        el.querySelector('.arm-swing'),
        { rotation: -29, svgOrigin: '440 80' },
        { rotation: 0, svgOrigin: '440 80', duration: 0.6, ease: 'power2.inOut' },
        0.6,
      )
      .fromTo(
        el.querySelectorAll('.now .cover, .now-words'),
        { y: 16, opacity: 0 },
        { y: 0, opacity: 1, duration: 0.4, ease: 'power2.out', clearProps: 'transform,opacity' },
        0.5,
      )
      .fromTo(
        el.querySelectorAll('.slv-in'),
        { y: -15 },
        { y: 0, duration: 0.5, ease: 'back.out(1.6)', stagger: 0.03, clearProps: 'transform' },
        0.3,
      );
    return () => void tl.progress(1);
  }, [playingId, root]);

  const scratch = () => {
    const gsap = pond.gsap;
    const record = spin.current;
    if (!gsap || !record) return;
    gsap.killTweensOf(record, 'timeScale');
    gsap
      .timeline()
      .to(record, { timeScale: -3.6, duration: 0.13 })
      .to(record, { timeScale: 5, duration: 0.12 })
      .to(record, { timeScale: -3, duration: 0.13 })
      .to(record, { timeScale: 1, duration: 0.5, ease: 'power2.out' });
  };

  const now = shown.playing;
  const lift = (id: string) => ({
    onPointerEnter: () => setUp(id),
    onPointerLeave: () => setUp(null),
  });

  return (
    <div ref={root}>
      <section className="scene gingham" data-water-zone aria-label="Now playing">
        <svg className="far" viewBox="0 0 1440 170" preserveAspectRatio="none" aria-hidden="true">
          <path
            d="M0 74 C150 10 300 24 450 72 C600 14 780 2 940 64 C1080 14 1260 8 1440 66 V170 H0 Z"
            fill="#dbe7c9"
          />
          <path
            d="M0 128 C180 74 360 88 540 128 C720 76 900 82 1060 126 C1200 80 1340 80 1440 112 V170 H0 Z"
            fill="#c4d9ae"
          />
        </svg>
        <div className="lake">
          <canvas data-water="day" aria-hidden="true" />
        </div>
        <span className="bank bank-l" aria-hidden="true">
          <Art n="reeds" />
        </span>
        <span className="bank bank-r" aria-hidden="true">
          <Art n="reeds" />
        </span>
        <div className="deck" aria-hidden="true" />
        <div className="d-wrap set">
          <div className="say">
            {heading}
            <div className="now">
              <span className="now-frog" aria-hidden="true">
                <span className="bob">
                  <Art n="peek" mood={now ? 'happy' : 'sleep'} wear="headphones" />
                </span>
              </span>
              <div className="d-card">
                {now && <Cover videoId={now.videoId} />}
                <div className="now-t" role="status">
                  <h2>Now playing</h2>
                  {now ? (
                    <div className="now-words">
                      <b title={now.title}>
                        <SongLink song={now} className="now-link" />
                      </b>
                      <p>Asked for by {now.who}</p>
                    </div>
                  ) : (
                    <p className="now-none">Nothing right now.</p>
                  )}
                </div>
              </div>
            </div>
          </div>

          <div className="player">
            <Turntable />
            {now && (
              <div className="disc-box">
                <Disc label={sleeveOf(now.videoId).c} />
                {canScratch && (
                  <button
                    type="button"
                    className="disc-btn"
                    aria-label="Give the record a little scratch"
                    onClick={scratch}
                  />
                )}
              </div>
            )}
            <Arm on={Boolean(now)} />
            {now && (
              <>
                <Note />
                <Note />
              </>
            )}
          </div>

          <div className="crate" aria-hidden="true">
            <span className="crate-b" />
            {shown.queue.slice(0, SLEEVES_SHOWN).map((song, i) => (
              <span
                key={song.id}
                className="slv"
                style={
                  {
                    '--x': `${26 + (i % 2) * 5}px`,
                    '--y': `${64 + i * 14}px`,
                    '--z': 20 - i,
                  } as CSSProperties
                }
                data-up={up === song.id}
                {...lift(song.id)}
              >
                <span className="slv-in">
                  <Cover videoId={song.videoId} />
                </span>
              </span>
            ))}
            {shown.queue.length === 0 && (
              <span className="crate-nap" data-float="3">
                <Art n="frog" mood="sleep" wear="nightcap" />
              </span>
            )}
            <CrateFront />
          </div>
        </div>
      </section>

      <div className={ask ? 'd-wrap below' : 'd-wrap below below-alone'}>
        <section aria-labelledby="q-t">
          <h2 className="d-h2 q-h" id="q-t">
            In the crate
          </h2>
          {shown.queue.length > 0 ? (
            <ol className="songs">
              {shown.queue.map((song, i) => (
                <li
                  key={song.id}
                  className="song"
                  data-flip-id={song.id}
                  onFocus={() => setUp(song.id)}
                  onBlur={() => setUp(null)}
                  {...lift(song.id)}
                >
                  <span className="song-n num">{i + 1}</span>
                  <Cover videoId={song.videoId} />
                  <SongLink song={song} className="song-t" />
                  <span className="song-by">{song.who}</span>
                  <span className="song-l num">{clock(song.seconds)}</span>
                </li>
              ))}
            </ol>
          ) : (
            <div className="d-card void">
              <p>{emptyText}</p>
            </div>
          )}
        </section>
        {ask}
      </div>
    </div>
  );
}

function Turntable() {
  return (
    <svg viewBox="0 0 520 432" aria-hidden="true">
      <path
        d="M46 406 v20 h46 v-20 M428 406 v20 h46 v-20"
        fill="#8a5a3c"
        stroke="#4a2c24"
        strokeWidth="6"
        strokeLinejoin="round"
      />
      <rect
        x="4"
        y="4"
        width="512"
        height="408"
        rx="34"
        fill="#b97f56"
        stroke="#4a2c24"
        strokeWidth="7"
      />
      <path
        d="M7.500 38 A30.500 30.500 0 0 1 38 7.500 H482 A30.500 30.500 0 0 1 512.500 38 V346 A30.500 30.500 0 0 1 482 376.500 H38 A30.500 30.500 0 0 1 7.500 346 Z"
        fill="#dca87b"
        stroke="#4a2c24"
        strokeWidth="5"
      />
      <path d="M30 24 H470" stroke="#efc9a2" strokeWidth="7" strokeLinecap="round" />
      <g fill="none" stroke="#c78f63" strokeWidth="4" strokeLinecap="round">
        <path d="M396 352 q40 -8 84 0" />
        <path d="M24 356 q30 -8 60 0" />
      </g>
      <circle cx="205" cy="205" r="184" fill="#8a5a3c" stroke="#4a2c24" strokeWidth="5" />
      <circle cx="205" cy="205" r="170" fill="#e9a595" stroke="#4a2c24" strokeWidth="4" />
      <circle
        cx="205"
        cy="205"
        r="120"
        fill="none"
        stroke="#f7d7cc"
        strokeWidth="7"
        strokeDasharray="4 15"
        strokeLinecap="round"
      />
      <circle cx="205" cy="205" r="7" fill="#f3c969" stroke="#4a2c24" strokeWidth="4" />
      <circle cx="482" cy="346" r="16" fill="#fffaf0" stroke="#4a2c24" strokeWidth="5" />
      <path d="M482 346 L490 337" stroke="#4a2c24" strokeWidth="5" strokeLinecap="round" />
    </svg>
  );
}

/** The record, with a little frog on its label and the light lying still across it. */
function Disc({ label }: { label: string }) {
  return (
    <span className="disc" aria-hidden="true">
      <svg className="spin" viewBox="0 0 350 350">
        <circle cx="175" cy="175" r="172" fill="#3a2620" stroke="#2b1a15" strokeWidth="5" />
        <g fill="none" stroke="#5a4038" strokeWidth="2.5">
          {[156, 141, 126, 111, 96, 82].map((r) => (
            <circle key={r} cx="175" cy="175" r={r} />
          ))}
        </g>
        <circle cx="175" cy="175" r="64" fill={label} stroke="#2b1a15" strokeWidth="5" />
        <svg x="123" y="119" width="104" height="104" viewBox="0 0 120 120">
          <path
            d="M22 74 C22 54 38 44 60 44 C82 44 98 54 98 74 C98 92 82 101 60 101 C38 101 22 92 22 74 Z"
            fill="#8dbb73"
            stroke="#4a2c24"
            strokeWidth="5"
          />
          <circle cx="40" cy="42" r="16" fill="#8dbb73" stroke="#4a2c24" strokeWidth="5" />
          <circle cx="80" cy="42" r="16" fill="#8dbb73" stroke="#4a2c24" strokeWidth="5" />
          <path d="M30 56 q30 -14 60 0 v10 h-60 Z" fill="#8dbb73" />
          <circle cx="40" cy="43" r="7" fill="#2b1a15" />
          <circle cx="80" cy="43" r="7" fill="#2b1a15" />
          <circle cx="42.5" cy="40" r="2.5" fill="#fff" />
          <circle cx="82.5" cy="40" r="2.5" fill="#fff" />
          <path
            d="M46 77 q14 12 28 0"
            fill="none"
            stroke="#4a2c24"
            strokeWidth="4.5"
            strokeLinecap="round"
          />
          <g fill="#e9a595">
            <ellipse cx="32" cy="72" rx="6" ry="4" />
            <ellipse cx="88" cy="72" rx="6" ry="4" />
          </g>
        </svg>
        <circle cx="175" cy="175" r="5" fill="#fffaf0" stroke="#2b1a15" strokeWidth="3" />
      </svg>
      <svg viewBox="0 0 350 350">
        <g fill="#fffaf0" opacity=".13">
          <path d="M175 175 L64 45 A171 171 0 0 1 116 15 Z" />
          <path d="M175 175 L286 305 A171 171 0 0 1 234 335 Z" />
        </g>
      </svg>
    </span>
  );
}

/** Over the record while something plays, on its rest otherwise. */
function Arm({ on }: { on: boolean }) {
  return (
    <svg className="arm" viewBox="0 0 520 432" aria-hidden="true">
      <circle cx="440" cy="80" r="35" fill="#fffaf0" stroke="#4a2c24" strokeWidth="6" />
      <g className="arm-pose" data-on={on}>
        <g className="arm-in">
          <g className="arm-swing">
            {[
              ['#4a2c24', 17],
              ['#fffaf0', 7],
            ].map(([stroke, width]) => (
              <path
                key={stroke}
                d="M440 80 V272 L432 300"
                fill="none"
                stroke={String(stroke)}
                strokeWidth={width}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ))}
            <rect
              x="417"
              y="292"
              width="28"
              height="44"
              rx="8"
              fill="#9b4a3c"
              stroke="#4a2c24"
              strokeWidth="5"
              transform="rotate(16 431 314)"
            />
            <rect
              x="425"
              y="34"
              width="30"
              height="30"
              rx="7"
              fill="#9b4a3c"
              stroke="#4a2c24"
              strokeWidth="5"
            />
          </g>
        </g>
      </g>
      <circle cx="440" cy="80" r="13" fill="#f3c969" stroke="#4a2c24" strokeWidth="5" />
    </svg>
  );
}

function Note() {
  return (
    <span className="note" aria-hidden="true">
      <svg viewBox="0 0 40 46">
        <path
          d="M14 36 V8 L34 4 V31"
          fill="none"
          stroke="#4a2c24"
          strokeWidth="5"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        <ellipse cx="9.5" cy="37" rx="7.5" ry="6" fill="#4a2c24" />
        <ellipse cx="29.5" cy="32" rx="7.5" ry="6" fill="#4a2c24" />
      </svg>
    </span>
  );
}

function CrateFront() {
  return (
    <span className="crate-f">
      <svg viewBox="0 0 236 122">
        <path
          d="M22 112 v9 h26 v-9 M188 112 v9 h26 v-9"
          fill="#8a5a3c"
          stroke="#4a2c24"
          strokeWidth="4"
        />
        <rect
          x="3"
          y="6"
          width="230"
          height="48"
          rx="7"
          fill="#dca87b"
          stroke="#4a2c24"
          strokeWidth="5"
        />
        <rect
          x="3"
          y="62"
          width="230"
          height="50"
          rx="7"
          fill="#cf9a6b"
          stroke="#4a2c24"
          strokeWidth="5"
        />
        <path d="M16 17 H214 M16 73 H214" stroke="#efc9a2" strokeWidth="5" strokeLinecap="round" />
        <g fill="#4a2c24">
          <circle cx="17" cy="38" r="4" />
          <circle cx="219" cy="38" r="4" />
          <circle cx="17" cy="95" r="4" />
          <circle cx="219" cy="95" r="4" />
        </g>
        <rect
          x="62"
          y="28"
          width="112"
          height="56"
          rx="9"
          fill="#fffaf0"
          stroke="#4a2c24"
          strokeWidth="4"
        />
        <text className="crate-word" x="118" y="64" textAnchor="middle">
          Next up
        </text>
      </svg>
    </span>
  );
}
