'use client';

import Link from 'next/link';

/** Whether the bot may read the streamer's Twitch goals. */
export type GoalsScope = 'ok' | 'reconnect' | 'not-connected';

/**
 * About goals set on Twitch's Creator Dashboard: where they are made and,
 * when the bot can't read them yet (it needs one reconnect for the
 * permission), what to do about it.
 */
export function TwitchGoalsPanel({
  goalsScope,
  overviewHref,
}: {
  goalsScope: GoalsScope;
  /** The Twitch Overview page, where the broadcaster connects. */
  overviewHref: string;
}) {
  if (goalsScope === 'ok')
    return (
      <p className="n-hint pick-note">
        Make goals on your Twitch Creator Dashboard (Stream Manager, Goals). The bot can read them,
        and Twitch counts even while the bot is down.
      </p>
    );
  return (
    <p className="n-sunk pick-note past">
      {goalsScope === 'reconnect' ? (
        <>
          Reconnect Twitch to use your Twitch goals. Click Reconnect for the broadcaster on the{' '}
          <Link href={overviewHref} className="link">
            Overview page
          </Link>
          ; the bot picks it up within a couple of minutes.
        </>
      ) : (
        <>
          Connect your own Twitch account as the broadcaster on the{' '}
          <Link href={overviewHref} className="link">
            Overview page
          </Link>{' '}
          to use your Twitch goals.
        </>
      )}
    </p>
  );
}
