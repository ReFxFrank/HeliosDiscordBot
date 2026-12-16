import type { ReactNode } from 'react';
import Link from 'next/link';
import { BRAND, viewerSiteOpen, viewerTtsOpen, type TwitchChatConfig } from '@refx/shared';
import { guildIconUrl } from '../../lib/discord';
import { BrandMark } from '../ui/brand-mark';
import { channelTabs, pondHomeHref, type ChannelPage } from './channel-tabs';
import { PondShell } from './pond-shell';
import { nunito, publicTheme } from './public-theme';

type Page = Exclude<ChannelPage, 'leaderboard'>;

/**
 * Frame of the public channel pages (/commands, /emotes, the viewer site at
 * /c/<channel> and its TTS page): the leaderboard's
 * themed backdrop, header, a hero with the server icon and links between the
 * channel's public pages, then the page itself. Needs leaderboard.css and
 * commands.css loaded by the page. On the froggo theme it is the homepage's
 * cream frame instead (PondShell, pond-shell.tsx).
 */
export function PublicChannelShell({
  page,
  guild,
  channel,
  config,
  eyebrow,
  children,
}: {
  page: Page;
  guild: { id: string; name: string | null; icon: string | null };
  channel: string;
  config: TwitchChatConfig;
  eyebrow: ReactNode;
  children: ReactNode;
}) {
  const theme = publicTheme(channel);
  const iconUrl = guildIconUrl(guild.id, guild.icon, 128);
  const guildName = guild.name ?? channel;

  if (theme === 'froggo') {
    return (
      <PondShell
        channel={channel}
        community={guildName}
        homeHref={pondHomeHref(channel)}
        tabs={channelTabs(page, guild.id, channel, config)}
        hero={{ eyebrow, title: guildName, iconUrl }}
      >
        {children}
      </PondShell>
    );
  }

  const links = [
    page !== 'rewards' &&
      viewerSiteOpen(config) && { href: `/c/${encodeURIComponent(channel)}`, label: 'Rewards' },
    page !== 'tts' &&
      viewerTtsOpen(config) && { href: `/c/${encodeURIComponent(channel)}/tts`, label: 'TTS' },
    page !== 'commands' && { href: `/commands/${guild.id}`, label: 'Commands' },
    page !== 'emotes' &&
      config.defaults.emotes.enabled && { href: `/emotes/${guild.id}`, label: 'Emotes' },
    config.points.enabled &&
      config.points.publicLeaderboard && {
        href: `/leaderboard/${guild.id}/twitch`,
        label: 'Leaderboard',
      },
  ].filter((l): l is { href: string; label: string } => Boolean(l));

  return (
    <div className={`tlb ${nunito.variable}`} data-theme={theme}>
      <div className="tlb-backdrop" aria-hidden />

      <div className="tlb-shell">
        <header className="tlb-topbar">
          <span className="tlb-brand">
            <BrandMark size={26} />
            <span className="truncate">{BRAND.name}</span>
          </span>
          <span className="tlb-community">{BRAND.community}</span>
        </header>

        <main className="tlb-main">
          <div className="tlb-panel tlb-hero">
            {iconUrl ? (
              <img src={iconUrl} alt="" aria-hidden className="tlb-hero-icon" />
            ) : (
              <span aria-hidden className="tlb-hero-icon tlb-hero-icon-fallback">
                {guildName.slice(0, 2).toUpperCase()}
              </span>
            )}
            <div className="min-w-0">
              <p className="tlb-eyebrow">{eyebrow}</p>
              <h1 className="tlb-title">{guildName}</h1>
              <p className="tlb-sub">
                <a
                  href={`https://twitch.tv/${encodeURIComponent(channel)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  twitch.tv/{channel}
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
                {links.map((link) => (
                  <span key={link.href}>
                    {' · '}
                    <Link href={link.href} prefetch={false}>
                      {link.label}
                    </Link>
                  </span>
                ))}
              </p>
            </div>
          </div>

          {children}
        </main>

        <footer className="tlb-footer">
          Powered by <strong>{BRAND.name}</strong>
        </footer>
      </div>
    </div>
  );
}
