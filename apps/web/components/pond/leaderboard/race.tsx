'use client';

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type ReactNode,
} from 'react';
import Link from 'next/link';
import { Crown, ExternalLink, Footprints, TrendingUp } from 'lucide-react';
import { formatWatchTime } from '../../../lib/twitch-points';
import { Art } from '../art';
import { pond, useScene } from '../pond';
import { Face } from './face';
import type { Board, Racer } from './model';
import { PACK, positions } from './positions';

/**
 * The board as a race across the pond: the top three on lily pads (how far
 * each has got is how much they have), the next few swimming behind, everyone
 * from fourth in the table, and a box to find yourself in it.
 */

const PACK_LANES = [252, 191, 130, 69, 8];
/** The first place nobody holds yet, while there are three or fewer. */
const OPEN = ['Second', 'Third', 'Fourth'];

const small = () => window.matchMedia('(max-width: 820px)').matches;
const vars = (values: Record<string, string | number>) => values as CSSProperties;

/** A pad takes a frog's weight and the water answers. */
function plop(frog: Element): void {
  const gsap = pond.gsap;
  const racer = frog.closest('.racer');
  const pad = racer?.querySelector('.r-pad');
  const water = frog.closest('.pond-top')?.querySelector('canvas');
  if (!gsap || pond.still() || !pad) return;
  gsap.fromTo(
    pad,
    { y: 0 },
    { y: 8, duration: 0.11, yoyo: true, repeat: 1, ease: 'power2.out', clearProps: 'transform' },
  );
  const crown = frog.querySelector('.f-crown');
  if (crown) {
    // The patch under the crown hides the dip between the eyes; without it the brow shows while the crown is up.
    const brow = frog.querySelector('.f-brow');
    gsap
      .timeline()
      .set(brow, { autoAlpha: 0 })
      .fromTo(crown, { y: 0 }, { y: -22, duration: 0.22, yoyo: true, repeat: 1 })
      .set(brow, { clearProps: 'opacity,visibility' });
  }
  const box = pad.getBoundingClientRect();
  // The water draws its own rings wherever it is pressed.
  water?.dispatchEvent(
    new PointerEvent('pointerdown', {
      bubbles: true,
      clientX: box.left + box.width / 2,
      clientY: box.top + box.height * 0.6,
    }),
  );
}

function jump(frog: Element | null, height: number, dur = 0.46): void {
  if (frog) pond.hop(frog, { h: small() ? height * 0.4 : height, dur, land: () => plop(frog) });
}

/** Where everyone is drawn now, measured from the board's corner (so scrolling changes nothing). */
function measure(root: HTMLElement): Map<string, { x: number; y: number }> {
  const base = root.getBoundingClientRect();
  return new Map(
    [...root.querySelectorAll<HTMLElement>('[data-who], [data-row]')].map((el) => {
      const box = el.getBoundingClientRect();
      const key = el.dataset.who ? `who:${el.dataset.who}` : `row:${el.dataset.row}`;
      return [key, { x: box.left - base.left, y: box.top - base.top }];
    }),
  );
}

export function Race({
  board,
  head,
  shop,
}: {
  board: Board;
  /** The page's heading and tabs, above the water. */
  head: ReactNode;
  /** Where points are spent, while the channel's shop is open. */
  shop: { href: string; label: string } | null;
}) {
  const { kind, currency, racers } = board;
  const { x, buoys } = positions(racers, kind === 'watch');
  const rest = racers.slice(3);

  const [typed, setTyped] = useState('');
  const [found, setFound] = useState<string | null>(null);
  const [lit, setLit] = useState<string | null>(null);
  const [lost, setLost] = useState<string | null>(null);
  // The podium arrives once. After a change of order its frogs hop to their places instead.
  const [shown, setShown] = useState(kind);
  const [arrived, setArrived] = useState(false);
  if (shown !== kind) {
    setShown(kind);
    setArrived(true);
    setLit(null);
    setLost(null);
  }

  const dim = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(dim.current), []);

  const ref = useScene((s, { gsap }) => {
    if (!s.moving) return;
    // The race is run once: third, second, first, one leap each out of the water.
    [3, 2, 1].forEach((rank, i) => {
      gsap.delayedCall(0.55 + i * 0.14, () => jump(s.q(`.rk${rank} .r-frog`), 90, 0.5));
    });
    s.qa('.pack .tad')
      .filter((_, i) => i % 4 === 1)
      .slice(0, 2)
      .forEach((tad, i) =>
        s.loop(
          tad,
          gsap.fromTo(
            tad,
            { y: -3 },
            { y: 5, duration: 1.4 + i * 0.3, ease: 'sine.inOut', yoyo: true, repeat: -1 },
          ),
        ),
      );
    const race = s.q('.race');
    if (race) {
      s.every(race, [3.5, 7], () => jump(s.q(`.rk${gsap.utils.random([2, 3])} .r-frog`), 34, 0.36));
    }
  });

  // A new order: everyone who was on screen travels from their old place to the new one.
  const spots = useRef<{ kind: Board['kind']; at: ReturnType<typeof measure> }>(null);
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    const now = measure(root);
    const was = spots.current;
    spots.current = { kind, at: now };
    const gsap = pond.gsap;
    if (!was || was.kind === kind || !gsap || pond.still()) return;
    for (const [key, to] of now) {
      const from = was.at.get(key);
      const el = root.querySelector<HTMLElement>(
        `[data-${key.startsWith('who:') ? 'who' : 'row'}="${key.slice(4)}"]`,
      );
      if (!el) continue;
      const dx = from ? from.x - to.x : 0;
      const dy = from ? from.y - to.y : 22;
      if (from && !dx && !dy) continue;
      const frog = el.querySelector('.r-frog');
      if (frog) {
        gsap.killTweensOf(frog);
        gsap.set(frog, { x: dx, y: dy });
        pond.hop(frog, {
          x: -dx,
          y: -dy,
          h: (Math.abs(dx) > 40 ? 96 : 46) * (small() ? 0.4 : 1),
          dur: 0.55,
          land: () => plop(frog),
        });
        // The pad and the card slide along under it.
        el.querySelectorAll('.r-pad, .plate').forEach((part, i) =>
          part.animate(
            [
              { transform: `translateX(${dx}px)`, opacity: from ? 1 : 0 },
              { transform: 'none', opacity: 1 },
            ],
            {
              duration: 600,
              delay: i * 50,
              easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
              fill: 'backwards',
            },
          ),
        );
      } else {
        gsap.fromTo(
          el,
          { x: el.dataset.who ? dx : 0, y: dy, opacity: from ? 1 : 0 },
          { x: 0, y: 0, opacity: 1, duration: 0.7, ease: 'water', clearProps: 'transform,opacity' },
        );
      }
    }
  });
  useEffect(() => {
    const again = () => {
      if (ref.current && spots.current) spots.current.at = measure(ref.current);
    };
    window.addEventListener('resize', again);
    return () => window.removeEventListener('resize', again);
  }, [ref]);

  const find = (event: FormEvent) => {
    event.preventDefault();
    const name = typed.trim();
    const wanted = name.replace(/^@/, '').toLowerCase();
    const is = (r: Racer) => r.name.toLowerCase() === wanted || r.login?.toLowerCase() === wanted;
    const match = wanted
      ? (racers.find(is) ?? racers.find((r) => r.name.toLowerCase().includes(wanted)))
      : undefined;
    clearTimeout(dim.current);
    if (!match) {
      setFound(null);
      setLit(null);
      setLost(
        wanted
          ? `Nobody called ${name} is in the top 100 yet. Keep hanging out.`
          : 'Type your name first.',
      );
      return;
    }
    setFound(match.id);
    setLit(match.id);
    setLost(null);
    dim.current = setTimeout(() => setLit(null), 6000);

    const root = ref.current;
    if (!root) return;
    const row = root.querySelector(`[data-row="${match.id}"]`);
    const racer = root.querySelector(`.podium [data-who="${match.id}"]`);
    const to = row ?? racer?.querySelector('.plate');
    if (!to) return;
    const box = to.getBoundingClientRect();
    if (box.top < 60 || box.bottom > window.innerHeight - 40) {
      to.scrollIntoView({ block: 'center', behavior: pond.still() ? 'auto' : 'smooth' });
    }
    if (row) pond.snap(root, root.querySelector('.scout'), row.querySelector('.face'));
    jump(racer?.querySelector('.r-frog') ?? null, 80);
  };

  const say = (amount: number) =>
    kind === 'watch' ? formatWatchTime(amount) : `${amount.toLocaleString('en-US')} ${currency}`;
  const rankedBy = kind === 'watch' ? 'watch time' : currency;
  const mine = racers.find((r) => r.id === found);
  const up = mine ? racers[mine.rank - 2] : undefined;
  const down = mine ? racers[mine.rank] : undefined;
  const gap = (ahead: Racer, behind: Racer) => {
    const amount = ahead.score - behind.score;
    return (kind === 'watch' ? amount < 60 : amount === 0) ? null : say(amount);
  };
  // Where you sit between the one behind (left) and the one ahead (right).
  let youAt = up ? 12 : 88;
  if (mine && up && down) {
    const span = up.score - down.score || 1;
    youAt = 12 + Math.min(0.8, Math.max(0.2, (mine.score - down.score) / span)) * 76;
  }

  const max = racers[0]?.score ?? 0;
  const otherLabel = kind === 'watch' ? currency : 'Watch time';
  const valueLabel = kind === 'xp' ? 'XP' : kind === 'watch' ? 'Watch time' : currency;

  const name = (r: Racer) =>
    r.href ? (
      <a className="who" href={r.href} target="_blank" rel="noopener noreferrer" title={r.name}>
        <span className="cut">{r.name}</span>
        <ExternalLink aria-hidden className="i" size={14} />
        <span className="sr"> (Twitch profile, opens in a new tab)</span>
      </a>
    ) : (
      <span className="who" title={r.name}>
        <span className="cut">{r.name}</span>
      </span>
    );

  const lane = (r: Racer, className: string) => {
    const done = r.level ? r.level.done : max > 0 ? r.score / max : 0;
    const percent = Math.round(done * 100);
    const label =
      r.level?.label ?? `${percent < 1 ? 'Less than 1' : percent}% of the leader’s ${rankedBy}`;
    return (
      <span className={`lane ${className}`} role="img" aria-label={label}>
        <i style={{ width: `${percent}%` }} />
      </span>
    );
  };

  const side = (racers.length > 0 || shop) && (
    <aside className="side" aria-label={racers.length > 0 ? 'Find yourself' : 'The shop'}>
      {racers.length > 0 && (
        <div className="seek">
          <span className="side-frog" aria-hidden>
            <Art n="peek" className="scout" />
          </span>
          <div className="d-card seek-card">
            <form onSubmit={find}>
              <label className="d-label" htmlFor="find-me">
                Find yourself
              </label>
              <div className="find">
                <input
                  className="d-input"
                  id="find-me"
                  type="text"
                  value={typed}
                  onChange={(event) => setTyped(event.target.value)}
                  placeholder="Your name"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={40}
                />
                <button type="submit" className="d-btn d-btn-sage">
                  Find
                </button>
              </div>
            </form>
            <div className="answer" role="status">
              {lost && <p>{lost}</p>}
              {mine && (
                <>
                  <div className="spot-h">
                    <Face src={mine.avatar} name={mine.name} rank={mine.rank} size={52} />
                    <div>
                      <b>{mine.name}</b>
                      <span>
                        Number {mine.rank} of {racers.length} by {rankedBy}
                      </span>
                    </div>
                  </div>
                  <div className="between" aria-hidden>
                    {[
                      down && { r: down, className: 'g-b', at: 12 },
                      { r: mine, className: 'you-pad', at: youAt },
                      up && { r: up, className: 'g-a', at: 88 },
                    ].map(
                      (pad) =>
                        pad && (
                          <span
                            key={pad.r.id}
                            className={pad.className}
                            style={{ left: `${pad.at}%` }}
                          >
                            <Art
                              n="pad-top"
                              tone={
                                pad.r.rank === 1 ? 'gold' : pad.r.rank === 3 ? 'blush' : undefined
                              }
                            />
                            <b data-r={pad.r.rank}>{pad.r.rank}</b>
                          </span>
                        ),
                    )}
                  </div>
                  <ul className="says">
                    <li>
                      {up ? (
                        <TrendingUp aria-hidden className="i" size={19} />
                      ) : (
                        <Crown aria-hidden className="i" size={19} />
                      )}
                      <span>
                        {!up
                          ? down
                            ? 'Out in front. Everyone is chasing.'
                            : 'The only one on the board so far.'
                          : gap(up, mine)
                            ? `${gap(up, mine)} behind ${up.name}`
                            : `Neck and neck with ${up.name}`}
                      </span>
                    </li>
                    {down && (
                      <li>
                        <Footprints aria-hidden className="i" size={19} />
                        <span>
                          {gap(mine, down)
                            ? `${gap(mine, down)} ahead of ${down.name}`
                            : `Neck and neck with ${down.name}`}
                        </span>
                      </li>
                    )}
                  </ul>
                </>
              )}
            </div>
          </div>
        </div>
      )}
      {shop && (
        <Link className="d-btn d-btn-paper d-btn-wide" href={shop.href} prefetch={false}>
          <Art n="ribbit" w={26} />
          {shop.label}
        </Link>
      )}
    </aside>
  );

  return (
    <div className="board" data-board={kind} data-places={Math.min(3, racers.length)} ref={ref}>
      <section className="pond-top gingham" data-water-zone aria-label="Top three">
        <svg className="far" viewBox="0 0 1440 190" preserveAspectRatio="none" aria-hidden>
          <path
            d="M0 84 C130 14 280 24 420 78 C560 16 760 0 900 70 C1040 14 1220 6 1440 76 V190 H0 Z"
            fill="#dbe7c9"
          />
          <path
            d="M0 142 C180 84 350 96 520 140 C700 82 880 90 1040 138 C1190 90 1330 88 1440 126 V190 H0 Z"
            fill="#c4d9ae"
          />
        </svg>
        <div className="lake">
          <canvas data-water="day" aria-hidden />
        </div>
        <span className="bank" style={{ left: '-30px' }} aria-hidden>
          <Art n="reeds" />
        </span>
        <span className="bank" style={{ right: '-46px' }} aria-hidden>
          <Art n="reeds" />
        </span>
        <div className="d-wrap">
          {head}
          <div className="race">
            {buoys.length > 0 && (
              <div className="rope" aria-hidden>
                {buoys.map((buoy) => (
                  <span
                    key={buoy.label}
                    className="buoy"
                    style={{ left: `${buoy.x}%` }}
                    data-far={buoy.far}
                    data-near={buoy.near}
                  >
                    {buoy.label}
                  </span>
                ))}
              </div>
            )}
            <div className="pack" aria-hidden>
              {rest.slice(0, PACK).map((r, k) => (
                <div
                  key={r.id}
                  className="racer swim"
                  data-who={r.id}
                  style={vars({
                    '--left': `${x[k + 3]}%`,
                    '--b': `${PACK_LANES[k % PACK_LANES.length]}px`,
                    '--px': k % 2 ? '6%' : '20%',
                    '--row': Math.floor(k / 2),
                  })}
                >
                  <span className="tad wade" data-lit={lit === r.id}>
                    <span className="wd-f">
                      <Art n="peek" />
                    </span>
                    <b className="tad-n">{r.rank}</b>
                  </span>
                </div>
              ))}
            </div>
            {racers.length > 0 && (
              <ol className="podium">
                {racers.slice(0, 3).map((r, i) => (
                  <li
                    key={r.id}
                    className={`racer rk${r.rank}`}
                    data-who={r.id}
                    style={vars({ left: `${x[i]}%`, '--x': (x[i] ?? 0).toFixed(2) })}
                  >
                    <div className="spot">
                      <div
                        className="drift"
                        data-in={arrived ? undefined : 'left'}
                        style={vars({ '--d': `${0.05 + (2 - i) * 0.09}s` })}
                      >
                        <span className="r-frog" aria-hidden>
                          <Art n="frog" wear={r.rank === 1 ? 'crown' : ''} />
                        </span>
                        <span className="r-pad" aria-hidden>
                          <Art n="pad" />
                        </span>
                        <div className="plate" data-lit={lit === r.id}>
                          <span className="medal">
                            <Art
                              n="pad-top"
                              tone={r.rank === 1 ? 'gold' : r.rank === 3 ? 'blush' : undefined}
                            />
                            <b>
                              <span className="sr">Rank </span>
                              {r.rank}
                            </b>
                          </span>
                          <span className="plate-name">
                            <Face src={r.avatar} name={r.name} rank={r.rank} size={28} eager />
                            {name(r)}
                          </span>
                          <span className="num">
                            {r.value} <small>{r.unit}</small>
                          </span>
                          {r.notes.map((note) => (
                            <span key={note} className="plate-c">
                              {note}
                            </span>
                          ))}
                          {r.level && lane(r, 'plate-lane')}
                        </div>
                      </div>
                    </div>
                  </li>
                ))}
              </ol>
            )}
            {racers.length === 0 && (
              <div className="nap" aria-hidden>
                <div data-float="7">
                  <Art n="frog" mood="sleep" wear="nightcap" />
                  <Art n="pad" />
                  <Art n="zzz" w={50} />
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      <div className={racers.length > 0 ? 'd-wrap below' : 'd-wrap below alone'}>
        {racers.length > 0 && side}
        <section className="rest" aria-labelledby="rest-title">
          {racers.length === 0 ? (
            <div className="d-card note">
              <h2 id="rest-title" className="d-h2">
                {kind === 'xp' ? 'No XP earned yet' : 'Nobody on the board yet'}
              </h2>
              <p>
                {kind === 'xp'
                  ? 'The leaderboard fills up as members chat and join voice.'
                  : 'It fills up as viewers watch the stream.'}
              </p>
            </div>
          ) : (
            <>
              <div className="count">
                <h2 id="rest-title" className="d-h2">
                  {rest.length > 0 ? 'Hot on their heels' : 'Room on the pond'}
                </h2>
                <span>
                  {racers.length}{' '}
                  {kind === 'xp'
                    ? racers.length === 1
                      ? 'member'
                      : 'members'
                    : racers.length === 1
                      ? 'viewer'
                      : 'viewers'}{' '}
                  ranked
                </span>
              </div>
              {rest.length === 0 ? (
                <div className="d-card note">
                  <p>
                    {OPEN[racers.length - 1]} place is still open.{' '}
                    {kind === 'xp'
                      ? 'Chat and join voice to get on the board.'
                      : 'Watch the stream to get on the board.'}
                  </p>
                </div>
              ) : (
                <div className="d-card list">
                  <table className="d-table">
                    <caption className="sr">Ranks 4 and below</caption>
                    <thead>
                      <tr>
                        <th scope="col" className="rank">
                          <span aria-hidden>#</span>
                          <span className="sr">Rank</span>
                        </th>
                        <th scope="col">{kind === 'xp' ? 'Member' : 'Viewer'}</th>
                        <th scope="col" className="wide way">
                          {kind === 'xp' ? 'To the next level' : 'Across the pond'}
                        </th>
                        <th scope="col" className="r">
                          {valueLabel}
                        </th>
                        {kind === 'xp' ? (
                          <>
                            <th scope="col" className="r wide">
                              Messages
                            </th>
                            <th scope="col" className="r wide">
                              Voice
                            </th>
                          </>
                        ) : (
                          <th scope="col" className="r wide">
                            {otherLabel}
                          </th>
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {rest.map((r) => (
                        <tr key={r.id} className="row" data-row={r.id} data-lit={lit === r.id}>
                          <td className="rank num">{r.rank}</td>
                          <td className="person">
                            <div className="v">
                              <Face src={r.avatar} name={r.name} rank={r.rank} />
                              <div className="x-grow">
                                {name(r)}
                                {r.login && <span className="login">{r.login}</span>}
                                {r.notes.map((note) => (
                                  <span key={note} className="cap">
                                    {note}
                                  </span>
                                ))}
                                {r.level && lane(r, 'narrow')}
                              </div>
                            </div>
                          </td>
                          <td className="wide way">
                            {r.level ? (
                              <div className="v">
                                <span className="lv">{r.level.name}</span>
                                {lane(r, 'x-grow')}
                              </div>
                            ) : (
                              lane(r, '')
                            )}
                          </td>
                          <td className="r big num">{r.value}</td>
                          {r.level ? (
                            <>
                              <td className="r small num wide">{r.level.msgs}</td>
                              <td className="r small num wide">{r.level.minutes}</td>
                            </>
                          ) : (
                            <td className="r small num wide">{r.other}</td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </section>

        {/* An empty board has nothing to look for, so its note comes first. */}
        {racers.length === 0 && side}
      </div>
    </div>
  );
}
