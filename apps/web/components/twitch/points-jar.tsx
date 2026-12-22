'use client';

import { useState, type CSSProperties } from 'react';
import { TWITCH_POINTS_MAX, twitchCheckInReward, type TwitchChatConfig } from '@refx/shared';
import { Art } from '../pond/art';

type Points = TwitchChatConfig['points'];
type CheckIn = TwitchChatConfig['checkIn'];

/** How many coins the jar holds before each one has to be worth more. */
const MOST_COINS = 50;

const num = (n: number) => (Number.isFinite(n) && n > 0 ? Math.min(n, TWITCH_POINTS_MAX) : 0);

/** 1, 2, 5, 10, 20, 50… : the smallest that keeps the jar from overflowing. */
function coinWorth(total: number): number {
  for (let base = 1; ; base *= 10) {
    for (const step of [1, 2, 5]) {
      if (total / (base * step) <= MOST_COINS) return base * step;
    }
  }
}

/**
 * What one evening is worth with the rates as edited, poured into a jar. The
 * slider and the picks only change this sum, never the settings.
 */
export function PointsJar({
  points,
  checkIn,
  currency,
  command,
}: {
  points: Points;
  checkIn: CheckIn;
  currency: string;
  /** The check-in command's name, without the !. */
  command: string;
}) {
  const [hours, setHours] = useState(3);
  const [chats, setChats] = useState(true);
  const [sub, setSub] = useState(false);
  const [checks, setChecks] = useState(true);

  const times = points.intervalMinutes >= 1 ? Math.floor((hours * 60) / points.intervalMinutes) : 0;
  const mult = sub ? Math.max(1, num(points.subMultiplier)) : 1;
  const watching = times * Math.floor(num(points.perInterval) * mult);
  // Like the bot: the chatter bonus isn't multiplied for subs.
  const chatting = chats ? times * Math.floor(num(points.activeBonus)) : 0;
  const checkedIn =
    checks && checkIn.enabled && Number.isFinite(checkIn.reward + checkIn.streakBonus)
      ? twitchCheckInReward(checkIn, 3)
      : 0;
  const total = points.enabled ? watching + chatting + checkedIn : 0;
  const worth = coinWorth(total);
  const coins = total > 0 ? Math.max(1, Math.round(total / worth)) : 0;
  const fmt = (n: number) => n.toLocaleString('en-US');
  const sums = [
    { what: `Watching${sub ? ', as a sub' : ''}`, amount: watching },
    ...(chats ? [{ what: 'Extra for chatting', amount: chatting }] : []),
    ...(checkedIn > 0 ? [{ what: 'Checked in, 3rd stream in a row', amount: checkedIn }] : []),
  ];
  const picks = [
    { name: 'Chats', on: chats, flip: () => setChats(!chats) },
    { name: 'Is a sub', on: sub, flip: () => setSub(!sub) },
    ...(checkIn.enabled
      ? [{ name: `Types !${command}`, on: checks, flip: () => setChecks(!checks) }]
      : []),
  ];

  return (
    <section className="n-card pts-jarbox" aria-label="What an evening is worth">
      <div className="pts-jar-say">
        <b>{fmt(total)}</b>
        <p>
          {points.enabled
            ? `${currency} for someone who stays ${hours} ${hours === 1 ? 'hour' : 'hours'}.`
            : `${currency} are off, so the jar stays empty.`}
        </p>
        {total > 0 && (
          <span className="n-hint">
            <Art n="ribbit" w={20} /> Each coin is {fmt(worth)}
          </span>
        )}
      </div>
      <div className="pts-jar">
        <span className="pts-tad" aria-hidden="true">
          <Art n="frog" mood={total > 0 ? 'happy' : 'sleep'} w={104} />
        </span>
        <svg className="pts-glass" viewBox="0 0 346 366" aria-hidden="true">
          <ellipse cx="173" cy="340" rx="160" ry="20" fill="#0d1a13" />
          <path
            d="M70 74C70 92 32 96 32 134V300C32 326 48 340 74 340H272C298 340 314 326 314 300V134C314 96 276 92 276 74Z"
            fill="#1d3027"
            stroke="#4a2c24"
            strokeWidth="13"
            strokeLinejoin="round"
          />
          {Array.from({ length: Math.min(coins, 60) }, (_, i) => {
            // Rows of nine, nudged left and right so the pile looks poured.
            const row = Math.floor(i / 9);
            const x = 56 + (i % 9) * 29 + (row % 2 ? 5 : -3);
            const y = 320 - row * 25 - ((i * 7) % 5);
            return (
              <g key={i} className="pts-coin" style={{ '--i': i % 12 } as CSSProperties}>
                <circle cx={x} cy={y} r="13" fill="#f5c451" stroke="#4a2c24" strokeWidth="3" />
                <circle cx={x} cy={y} r="7" fill="none" stroke="#c98f2b" strokeWidth="2.5" />
              </g>
            );
          })}
          <path
            d="M70 74C70 92 32 96 32 134V300C32 326 48 340 74 340H272C298 340 314 326 314 300V134C314 96 276 92 276 74"
            fill="none"
            stroke="#d6e6da"
            strokeWidth="4.5"
            strokeLinejoin="round"
          />
          <path
            d="M54 150V252M54 272V282"
            stroke="#d6e6da"
            strokeWidth="7"
            strokeLinecap="round"
            opacity=".32"
          />
          <rect
            x="58"
            y="54"
            width="230"
            height="24"
            rx="12"
            fill="#e9a595"
            stroke="#4a2c24"
            strokeWidth="5"
          />
        </svg>
      </div>
      <div className="pts-jar-try">
        <label className="pts-jar-row">
          <span>Stays {hours}h</span>
          <input
            className="n-range"
            type="range"
            aria-label="Hours watched"
            min={1}
            max={8}
            step={0.5}
            value={hours}
            onChange={(e) => setHours(Number(e.target.value))}
            style={{ '--v': `${((hours - 1) / 7) * 100}%` } as CSSProperties}
          />
        </label>
        <div className="n-picks" role="group" aria-label="This viewer">
          {picks.map((pick) => (
            <button
              key={pick.name}
              type="button"
              className="n-pick"
              aria-pressed={pick.on}
              onClick={pick.flip}
            >
              {pick.name}
            </button>
          ))}
        </div>
        <dl className="pts-sums">
          {sums.map((sum) => (
            <div key={sum.what}>
              <dt>{sum.what}</dt>
              <dd>{fmt(points.enabled ? sum.amount : 0)}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}
