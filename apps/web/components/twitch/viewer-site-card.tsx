'use client';

import { useState, useTransition } from 'react';
import Link from 'next/link';
import { ExternalLink, LogOut } from 'lucide-react';
import type { TwitchChatConfig } from '@refx/shared';
import { signOutAllViewersAction } from '../../lib/twitch-rewards-actions';
import type { ViewerSiteAccess } from '../../lib/viewer-site';
import { Card } from '../ui/glass-card';
import { Badge } from '../ui/badge';
import { buttonClass } from '../ui/button';
import { CopyField, ToggleRow } from './ui';
import { viewerSiteStatus, webRewardCount, type Rewards } from './rewards-form';
import { useDashboardPath } from '../dashboard-links';

/**
 * The Rewards page's "Viewer site" card: the on/off switch (saved with the
 * rest of the rewards), the public link with Copy, what still keeps the site
 * closed, a reconnect hint when the broadcaster's token can't do role
 * pricing and ban checks, and "Sign every viewer out" (immediate, not part
 * of Save).
 */
export function ViewerSiteCard({
  guildId,
  config,
  value,
  siteUrl,
  siteAccess,
  onToggle,
}: {
  guildId: string;
  config: TwitchChatConfig;
  /** The rewards section as edited (not saved yet). */
  value: Rewards;
  /** https://…/c/<channel>, or null when no channel is set. */
  siteUrl: string | null;
  siteAccess: ViewerSiteAccess;
  onToggle: (next: boolean) => void;
}) {
  const dash = useDashboardPath();
  const status = viewerSiteStatus(config, value);
  const count = webRewardCount(value);
  const savedOn = config.rewards.viewerSite;
  const dirty = savedOn !== value.viewerSite;
  const overview = dash(guildId, '/twitch');
  const [busy, start] = useTransition();
  const [signedOut, setSignedOut] = useState<string | null>(null);

  const signOutAll = () => {
    if (
      !window.confirm(
        'Sign every viewer out of the site? They stay signed in on other channels’ sites and just sign in with Twitch again here.',
      )
    )
      return;
    setSignedOut(null);
    start(async () => {
      try {
        const result = await signOutAllViewersAction(guildId);
        setSignedOut(result.ok ? 'Everyone was signed out.' : (result.error ?? 'Something went wrong.'));
      } catch {
        setSignedOut('Something went wrong.');
      }
    });
  };

  return (
    <Card className="flex flex-col gap-3 p-5">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold text-[var(--color-fg)]">Viewer site</h3>
        {value.viewerSite &&
          (status.open ? (
            <Badge tone="success" dot>
              {dirty ? 'Opens when you save' : 'Open'}
            </Badge>
          ) : (
            <Badge tone="warning" dot>
              Closed
            </Badge>
          ))}
      </div>
      <ToggleRow
        title="Rewards on the web"
        description="Anyone can browse the rewards you allow on the website. Viewers sign in with Twitch to see their balance and redeem, and every web redeem is announced in chat, like one from chat."
        checked={value.viewerSite}
        onChange={onToggle}
      />

      {value.viewerSite && status.problem && (
        <p className="rounded-lg border border-[var(--color-warning)]/30 bg-[var(--color-warning)]/10 px-3 py-2 text-sm text-[var(--color-warning)]">
          {status.problem}
        </p>
      )}

      {value.viewerSite && (
        <>
          <p className="text-xs text-[var(--color-fg-muted)]">
            {count.shown.toLocaleString('en-US')} of {count.total.toLocaleString('en-US')} switched-on{' '}
            {count.total === 1 ? 'reward is' : 'rewards are'} on the website. Each reward has its own
            “Allow on the website” switch.
          </p>
          {siteUrl && (
            <div className="flex flex-col gap-2">
              <CopyField
                label="Public link"
                value={siteUrl}
                hint="Put it in your Twitch panels. While the site is open, !rewards adds it to its reply."
              />
              {status.open && !dirty && (
                <a
                  href={siteUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`${buttonClass('ghost', 'sm')} self-start`}
                >
                  <ExternalLink className="h-4 w-4" aria-hidden /> Open the site
                </a>
              )}
            </div>
          )}
        </>
      )}

      {value.viewerSite && siteAccess !== 'ok' && (
        <p className="rounded-lg border border-[var(--color-line)] bg-[var(--color-surface-sunken)] px-3 py-2 text-xs text-[var(--color-fg-muted)]">
          {siteAccess === 'reconnect' ? 'Reconnect' : 'Connect'} the broadcaster on the{' '}
          <Link href={overview} className="underline">
            Overview page
          </Link>{' '}
          for VIP and mod prices and the ban and AutoMod checks on the website. Until then everyone
          pays the base price there (you stay free), and because the bot can’t check bans or
          AutoMod, it gives back web redeems instead of announcing them.
        </p>
      )}

      {/* Always here: switching the site off doesn't end sessions, and this is how to. */}
      <div className="flex flex-wrap items-center gap-3 border-t border-[var(--color-line)] pt-3">
        <button
          type="button"
          disabled={busy}
          onClick={signOutAll}
          className={buttonClass('secondary', 'sm')}
        >
          <LogOut className="h-4 w-4" aria-hidden /> {busy ? 'Signing out…' : 'Sign every viewer out'}
        </button>
        <span className="text-xs text-[var(--color-fg-muted)]" role="status">
          {signedOut ??
            (savedOn
              ? 'Sessions last 14 days. This ends every one on this site now.'
              : 'Sessions last 14 days, also while the site is off. This ends every one now.')}
        </span>
      </div>
    </Card>
  );
}
