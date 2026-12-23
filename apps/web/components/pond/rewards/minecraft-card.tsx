'use client';

import { useCallback, useEffect, useRef, useState, useTransition, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import {
  LINK_POLL_MS,
  LINK_STATE_HREF,
  WATCH_REWARDS,
  codeLeftMs,
  linkCommand,
  timeLeft,
  type LinkCard,
  type LinkCode,
  type LinkCodeResult,
  type LinkedPlayer,
  type UnlinkResult,
} from '../../../lib/minecraft-link';
import { formatWatchTime } from '../../../lib/twitch-points';
import { copyText } from '../copy-text';
import { PlayerHead } from '../minecraft/player-head';

/**
 * Watch rewards on My rewards: link a Minecraft player with a code typed in the
 * game, see who is linked, or unlink. While a code is shown it asks every 3
 * seconds whether it was used.
 */
export function MinecraftCard({
  card,
  watchSeconds,
  link,
  unlink,
  stateHref = LINK_STATE_HREF,
}: {
  card: LinkCard;
  watchSeconds: number;
  link: () => Promise<LinkCodeResult>;
  unlink: () => Promise<UnlinkResult>;
  stateHref?: string;
}) {
  const [player, setPlayer] = useState<LinkedPlayer | null>(card.player);
  const [code, setCode] = useState<LinkCode | null>(card.code);
  const [justLinked, setJustLinked] = useState(false);
  const [asking, setAsking] = useState(false);
  const [trouble, setTrouble] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const title = useRef<HTMLHeadingElement>(null);
  const router = useRouter();

  // The page refreshed itself and knows better: linked or unlinked somewhere else.
  const known = card.player?.uuid ?? null;
  const [was, setWas] = useState(known);
  if (was !== known) {
    setWas(known);
    setPlayer(card.player);
    if (card.player) setCode(null);
  }

  const linked = useCallback(
    (who: LinkedPlayer) => {
      setPlayer(who);
      setCode(null);
      setTrouble(null);
      setJustLinked(true);
      // So the page knows it too, and notices when it's gone again.
      router.refresh();
    },
    [router],
  );

  const getCode = () =>
    start(async () => {
      const result = await link().catch(() => null);
      if (!result) return setTrouble('That didn’t work. Check your connection and try again.');
      if (!result.ok) {
        setCode(null);
        return setTrouble(result.message);
      }
      setTrouble(null);
      if ('player' in result) linked(result.player);
      else setCode(result.code);
    });

  const letGo = () =>
    start(async () => {
      const result = await unlink().catch(() => null);
      if (!result?.ok) {
        return setTrouble(
          result?.message ?? 'That didn’t work. Check your connection and try again.',
        );
      }
      setPlayer(null);
      setJustLinked(false);
      setAsking(false);
      setTrouble(null);
      // The button that had the focus is gone.
      title.current?.focus();
    });

  let body: ReactNode;
  if (player) {
    body = (
      <>
        <div className="mcl-who">
          <PlayerHead uuid={player.uuid} size={56} />
          <p>
            Linked to <b>{player.name}</b>
            <small>{formatWatchTime(watchSeconds)} watched</small>
          </p>
          {!asking && (
            <button
              type="button"
              className="d-btn d-btn-paper d-btn-sm"
              onClick={() => setAsking(true)}
            >
              Unlink
            </button>
          )}
        </div>
        {asking && (
          <div className="mcl-ask" role="group" aria-label="Unlink Minecraft">
            <p>
              Unlink {player.name}? Your extras in the game switch off. Linking again later gives
              nothing twice. If you’re not in the game right now, you stay on the Top Viewers wall
              until you next join.
            </p>
            <div className="mcl-row">
              <button
                type="button"
                className="d-btn d-btn-salmon d-btn-sm"
                disabled={busy}
                onClick={letGo}
              >
                {busy ? 'Unlinking…' : 'Yes, unlink'}
              </button>
              <button
                type="button"
                className="d-btn d-btn-paper d-btn-sm"
                disabled={busy}
                autoFocus
                onClick={() => setAsking(false)}
              >
                Keep it
              </button>
            </div>
          </div>
        )}
      </>
    );
  } else if (card.unreadable) {
    body = <p className="mcl-oops">We can’t see your link right now. Look again in a minute.</p>;
  } else if (code) {
    body = (
      <CodeBox
        key={code.code}
        code={code}
        busy={busy}
        again={getCode}
        stateHref={stateHref}
        onLinked={linked}
      />
    );
  } else {
    body = (
      <>
        <p>
          Link your Minecraft player and the time you watch gets you small rewards on the Ribbit
          Retreat server.
        </p>
        <p className="mcl-note">
          People on the server see your Minecraft name and your watch time: rewards are announced in
          the game chat.
        </p>
        <button type="button" className="d-btn" disabled={busy} onClick={getCode}>
          {busy ? 'One moment…' : 'Link Minecraft'}
        </button>
      </>
    );
  }

  return (
    <section className="d-card mcl" aria-labelledby="mcl-t">
      <div className="mcl-main">
        <h2 id="mcl-t" className="d-h3" ref={title} tabIndex={-1}>
          Minecraft
        </h2>
        {body}
        <p className={trouble ? 'mcl-oops' : 'sr'} role="status">
          {trouble ?? (justLinked && player ? `Linked to ${player.name}.` : '')}
        </p>
      </div>
      <Tiers watchSeconds={watchSeconds} />
    </section>
  );
}

/** What there is to get, and how far along this viewer is. Whether they have it, only the game knows. */
function Tiers({ watchSeconds }: { watchSeconds: number }) {
  return (
    <div className="mcl-tiers">
      <h3>Watch live and get</h3>
      <ol>
        {WATCH_REWARDS.map(({ hours, reward, note }) => {
          const there = watchSeconds >= hours * 3600;
          return (
            <li key={hours} data-there={there ? '' : undefined}>
              <b className="num">
                {hours} h{there && <span className="sr"> (reached)</span>}
              </b>
              <span>
                {reward}
                {note && <small>{note}</small>}
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** When each code shown here ends (codeLeftMs). Only filled in the browser, and gone on a reload. */
const codeEnds = new Map<string, number>();

function CodeBox({
  code,
  busy,
  again,
  stateHref,
  onLinked,
}: {
  code: LinkCode;
  busy: boolean;
  again: () => void;
  stateHref: string;
  onLinked: (player: LinkedPlayer) => void;
}) {
  const [left, setLeft] = useState(() =>
    codeLeftMs(code, codeEnds.get(code.code), performance.now()),
  );
  const [copied, setCopied] = useState<'copied' | 'failed' | null>(null);
  const over = left <= 0;

  useEffect(() => {
    const now = performance.now();
    const until = now + codeLeftMs(code, codeEnds.get(code.code), now);
    codeEnds.set(code.code, until);
    const timer = setInterval(() => setLeft(until - performance.now()), 1000);
    return () => clearInterval(timer);
  }, [code]);

  // Looks once more after the time is up: it may have been used in the last seconds.
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function look() {
      if (document.visibilityState === 'visible') {
        try {
          const res = await fetch(stateHref, { cache: 'no-store', credentials: 'same-origin' });
          const state = res.ok ? ((await res.json()) as { player: LinkedPlayer | null }) : null;
          if (stopped) return;
          if (state?.player) return onLinked(state.player);
        } catch {
          // The next one may get through.
        }
      }
      if (!stopped && !over) timer = setTimeout(look, LINK_POLL_MS);
    }
    timer = setTimeout(look, over ? 0 : LINK_POLL_MS);
    // Back from the game: look right away.
    const back = () => {
      if (document.visibilityState !== 'visible' || stopped) return;
      clearTimeout(timer);
      void look();
    };
    document.addEventListener('visibilitychange', back);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', back);
    };
  }, [over, stateHref, onLinked]);

  if (over) {
    return (
      <>
        <p>That code ran out. Get a new one and type it in the game.</p>
        <button type="button" className="d-btn" disabled={busy} onClick={again}>
          {busy ? 'One moment…' : 'New code'}
        </button>
      </>
    );
  }
  return (
    <>
      <p>
        Type <code className="mcl-cmd">{linkCommand(code.code)}</code> in Minecraft.
      </p>
      <div className="mcl-code">
        <output aria-label="Your code">{code.code}</output>
        <button
          type="button"
          className="d-btn d-btn-sm"
          onClick={async () =>
            setCopied((await copyText(linkCommand(code.code))) ? 'copied' : 'failed')
          }
        >
          {copied === 'copied' ? 'Copied!' : 'Copy command'}
        </button>
      </div>
      <p className="mcl-note">
        <b>Don’t show this code to anyone.</b> Whoever types it first gets the link.
      </p>
      <p className="mcl-left">
        Works for another <span className="num">{timeLeft(left)}</span>. This card changes by itself
        once you’re linked.
      </p>
      <p className="sr" role="status">
        {copied === 'copied' ? 'Copied!' : ''}
      </p>
      {copied === 'failed' && (
        <p className="mcl-note">Couldn’t copy. Select the command and copy it yourself.</p>
      )}
    </>
  );
}
