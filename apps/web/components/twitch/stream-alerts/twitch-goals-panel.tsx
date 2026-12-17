'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { Badge } from '../../ui/badge';

/** Whether the bot may read the streamer's Twitch goals. */
export type GoalsScope = 'ok' | 'reconnect' | 'not-connected';

/**
 * Goals set on Twitch's Creator Dashboard: what they are, whether the bot can
 * read them (a reconnect is needed once for the new permission), and the
 * alerts that play when one is reached.
 */
export function TwitchGoalsPanel({
  goalsScope,
  overviewHref,
  children,
}: {
  goalsScope: GoalsScope;
  /** The Twitch Overview page, where the broadcaster connects. */
  overviewHref: string;
  /** The Twitch goal alerts and the add button. */
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl">
          <h3 className="text-sm font-semibold text-[var(--color-fg)]">Goals on Twitch</h3>
          <p className="text-xs text-[var(--color-fg-muted)]">
            Make a goal on your Twitch Creator Dashboard (Stream Manager, Goals). When Twitch says
            it’s reached, your alert plays. Twitch counts while the bot is down, so these are always
            exact.
          </p>
        </div>
        {goalsScope === 'ok' ? (
          <Badge tone="success" dot>
            Can read your goals
          </Badge>
        ) : (
          <Badge tone="warning" dot>
            {goalsScope === 'reconnect' ? 'Reconnect needed' : 'Not connected'}
          </Badge>
        )}
      </div>
      {goalsScope !== 'ok' && (
        <p className="rounded-lg border border-[var(--color-warning)]/30 bg-[var(--color-warning)]/10 px-3 py-2 text-sm text-[var(--color-warning)]">
          {goalsScope === 'reconnect' ? (
            <>
              Reconnect Twitch to use your Twitch goals. Click Reconnect for the broadcaster on the{' '}
              <Link href={overviewHref} className="underline">
                Overview page
              </Link>
              ; the bot picks it up within a couple of minutes.
            </>
          ) : (
            <>
              Connect your own Twitch account as the broadcaster on the{' '}
              <Link href={overviewHref} className="underline">
                Overview page
              </Link>{' '}
              to use your Twitch goals.
            </>
          )}
        </p>
      )}
      {children}
    </div>
  );
}
