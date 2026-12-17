import type { ReactNode } from 'react';
import Link from 'next/link';
import { BRAND, publicPagePath, viewerSiteOpen, viewerTtsOpen, type TwitchChatConfig } from '@refx/shared';
import { guildIconUrl } from '../../lib/discord';
import { BrandMark } from '../ui/brand-mark';
import { channelTabs, pondHomeHref, pondModsHref, type ChannelPage } from './channel-tabs';
import { PondShell } from './pond-shell';
import { nunito, publicTheme } from './public-theme';

type Page = Exclude<ChannelPage, 'leaderboard'>;

/**
 * Frame of the public channel pages (/commands, /emotes, the viewer site at
 * /c/<channel> and its TTS page, or their short addresses on the homepage
 * channel's site, see lib/public-pages.ts): the leaderboard's
 * themed backdrop, header, a hero with the server icon and links between the
 * channel's public pages, then the page itself. Needs leaderboard.css and
 * commands.css loaded by the page. On the froggo theme it is the homepage's
 * cream frame instead (PondShell, pond-shell.tsx), whose top bar also has
 * the Mods button on the homepage channel's pages.
 */
export function PublicChannelShell({
  page,
  guild,
  channel,
  config,
  home,
  eyebrow,
  children,
}: {
  page: Page;
  guild: { id: string; name: string | null; icon: string | null };
  channel: string;
  config: TwitchChatConfig;
  /** The homepage channel when this server owns it (linkHome): links use the short addresses. */
  home: string | null;
  eyebrow: ReactNode;
  children: ReactNode;
}) {
  const theme = publicTheme(channel);
  const iconUrl = guildIconUrl(guild.id, guild.icon, 128);
  const guildName = guild.name ?? channel;

  if (theme === 'froggo') {
    const modsHref = pondModsHref(channel, config);
    return (
      <PondShell
        channel={channel}
        community={guildName}
        homeHref={pondHomeHref(channel)}
        tabs={channelTabs(page, guild.id, channel, config, true, home)}
        mods={modsHref ? { href: modsHref, current: page === 'mods' } : null}
        hero={{ eyebrow, title: guildName, iconUrl }}
      >
        {children}
      </PondShell>
    );
  }

  const path = (key: ChannelPage) => publicPagePath(key, guild.id, channel, home);
  const links = [
    page !== 'rewards' && viewerSiteOpen(config) && { href: path('rewards'), label: 'Rewards' },
    page !== 'tts' && viewerTtsOpen(config) && { href: path('tts'), label: 'TTS' },
    page !== 'commands' && { href: path('commands'), label: 'Commands' },
    page !== 'emotes' && config.defaults.emotes.enabled && { href: path('emotes'), label: 'Emotes' },
    config.points.enabled &&
      config.points.publicLeaderboard && { href: path('leaderboard'), label: 'Leaderboard' },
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
