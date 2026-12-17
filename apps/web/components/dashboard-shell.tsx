import type { ReactNode } from 'react';
import {
  AudioLines,
  Ban,
  BarChart3,
  BellRing,
  Calculator,
  Coins,
  Gift,
  Globe,
  Hammer,
  Hash,
  KeyRound,
  LayoutDashboard,
  LayoutGrid,
  LineChart as LineChartIcon,
  ListChecks,
  Music,
  PanelTop,
  PartyPopper,
  Plug,
  Quote,
  Radiation,
  ScrollText,
  Settings2,
  ShieldAlert,
  Sparkles,
  SquareSlash,
  TerminalSquare,
  Timer,
  Trophy,
  Wand2,
} from 'lucide-react';
import { BRAND } from '@refx/shared';
import { groupedModuleMeta } from '../lib/modules';
import { dashboardPath, dashboardRoutePath, homeGuildId } from '../lib/dashboard-paths';
import type { ManageableGuild } from '../lib/discord';
import { NavLink } from './nav-link';
import { MobileSidebar } from './mobile-sidebar';
import { SidebarModes } from './sidebar-modes';
import { ServerSwitcher } from './server-switcher';
import { SignOutButton } from './auth-buttons';
import { LilyPadMark } from './ui/brand-mark';

/**
 * The guild dashboard frame: a full-height sidebar (brand, server switcher,
 * Discord | Twitch switch, nav) and the page beside it at full width.
 * Presentation only; the guild layout does the access checks and data
 * loading and hands the results in (the dev preview passes mock data).
 */
export function DashboardShell({
  guildId,
  current,
  guilds,
  globallyOff,
  mode,
  activeHref,
  children,
}: {
  guildId: string;
  current: { name: string; icon: string | null };
  /** Guilds the switcher may offer (the user manages them and the bot is in them). */
  guilds: ManageableGuild[];
  /** Modules the owner has globally disabled; hidden from the nav entirely. */
  globallyOff: ReadonlySet<string>;
  /** Force a sidebar side instead of reading it from the path (dev preview). */
  mode?: 'discord' | 'twitch';
  /** Force which link reads as active instead of matching the path (dev preview). */
  activeHref?: string;
  children: ReactNode;
}) {
  const id = guildId;
  // The homepage server's links use its short /dashboard/… addresses.
  const home = homeGuildId();
  const dash = (rest: string) => dashboardPath(id, rest, home);
  const forced = (href: string) =>
    activeHref === undefined
      ? undefined
      : dashboardRoutePath(href, home) === dashboardRoutePath(activeHref, home);

  // Icons are rendered to elements here (server-side). NavLink is a client
  // component and React cannot serialize a component/function across that
  // boundary, so we must pass `<Icon />`, never `Icon`.
  const icon = (Icon: typeof Hash) => <Icon className="h-4 w-4 shrink-0" />;

  const serverNav = [
    { href: dash(''), label: 'Overview', icon: icon(LayoutDashboard) },
    { href: dash('/setup'), label: 'Server Setup', icon: icon(Wand2) },
    { href: dash('/insights'), label: 'Insights', icon: icon(BarChart3) },
    { href: dash('/settings'), label: 'Settings', icon: icon(Settings2) },
    { href: dash('/slash-commands'), label: 'Slash Commands', icon: icon(SquareSlash) },
    { href: dash('/channels'), label: 'Channels', icon: icon(Hash) },
    { href: dash('/embeds'), label: 'Embeds', icon: icon(PanelTop) },
  ];

  // The Twitch chat bot has its own sidebar side (SidebarModes picks which
  // side to show from the current path, on the client).
  const t = (path: string) => dash(`/twitch${path}`);
  const twitchNav: { label: string; items: { href: string; label: string; icon: ReactNode }[] }[] =
    [
      {
        label: 'Twitch',
        items: [
          { href: t(''), label: 'Overview', icon: icon(LayoutDashboard) },
          { href: t('/analytics'), label: 'Analytics', icon: icon(LineChartIcon) },
          { href: t('/controls'), label: 'Bot Controls', icon: icon(Radiation) },
          { href: t('/logs'), label: 'Logs', icon: icon(ScrollText) },
        ],
      },
      {
        label: 'Chat',
        items: [
          { href: t('/commands'), label: 'Commands', icon: icon(TerminalSquare) },
          { href: t('/defaults'), label: 'Default Commands', icon: icon(ListChecks) },
          { href: t('/keywords'), label: 'Keywords', icon: icon(KeyRound) },
          { href: t('/timers'), label: 'Timers', icon: icon(Timer) },
        ],
      },
      {
        label: 'Moderation',
        items: [
          { href: t('/filters'), label: 'Spam Filters', icon: icon(ShieldAlert) },
          { href: t('/blocked-terms'), label: 'Blocked Terms', icon: icon(Ban) },
        ],
      },
      {
        label: 'Community',
        items: [
          { href: t('/alerts'), label: 'Chat Alerts', icon: icon(BellRing) },
          { href: t('/stream-alerts'), label: 'Stream Alerts', icon: icon(PartyPopper) },
          { href: t('/quotes'), label: 'Quotes', icon: icon(Quote) },
          { href: t('/counters'), label: 'Counters', icon: icon(Calculator) },
          { href: t('/songs'), label: 'Song Requests', icon: icon(Music) },
          { href: t('/tts'), label: 'Text to Speech', icon: icon(AudioLines) },
          { href: t('/bonk'), label: 'Bonk', icon: icon(Hammer) },
          { href: t('/model'), label: 'Model', icon: icon(Sparkles) },
          { href: t('/deck'), label: 'Frog Deck', icon: icon(LayoutGrid) },
        ],
      },
      {
        label: 'Loyalty',
        items: [
          { href: t('/points'), label: 'Points', icon: icon(Coins) },
          { href: t('/rewards'), label: 'Rewards', icon: icon(Gift) },
          { href: t('/points/viewers'), label: 'Viewers', icon: icon(Trophy) },
        ],
      },
      {
        label: 'Setup',
        items: [
          { href: t('/integrations'), label: 'Integrations', icon: icon(Plug) },
          { href: t('/homepage'), label: 'Homepage', icon: icon(Globe) },
        ],
      },
    ];

  // Modules are grouped MEE6-style: one sidebar section per group, each listing
  // its config-page modules. The Twitch module lives on the Twitch side.
  const moduleGroups = groupedModuleMeta().filter((entry) => entry.group !== 'Twitch');
  const cityGroups = moduleGroups.filter((entry) => entry.group === 'ReFx City');
  const otherGroups = moduleGroups.filter((entry) => entry.group !== 'ReFx City');

  const renderGroup = ({ group, modules }: (typeof moduleGroups)[number]) => {
    // Globally-disabled modules are hidden entirely (not just dimmed), so
    // a user never sees or reaches a feature the owner turned off.
    const visible = modules.filter((m) => !globallyOff.has(m.module));
    if (visible.length === 0) return null;
    return (
      <NavGroup key={group} label={group}>
        {visible.map((m) => {
          const Icon = m.icon;
          return (
            <NavLink
              key={m.module}
              href={dash(`/${m.configSlug}`)}
              label={m.name}
              icon={<Icon className="h-4 w-4 shrink-0" />}
              active={forced(dash(`/${m.configSlug}`))}
            />
          );
        })}
      </NavGroup>
    );
  };

  return (
    <div className="min-h-screen md:grid md:grid-cols-[264px_minmax(0,1fr)]">
      {/* Sidebar — collapses behind a Menu button on phones (MobileSidebar).
          On md+ it is full height and sticky, its nav scrolling on its own so
          the lower links can always be reached. */}
      <aside className="flex flex-col border-b border-[var(--color-line)] bg-[var(--color-base-elevated)] md:sticky md:top-0 md:h-screen md:border-b-0 md:border-r">
        <div className="flex h-14 shrink-0 items-center gap-2.5 border-b border-[var(--color-line-soft)] px-4">
          <LilyPadMark size={22} />
          <span className="min-w-0 truncate text-sm font-semibold text-[var(--color-fg)]">
            {BRAND.name}
          </span>
          <div className="ml-auto md:hidden">
            <SignOutButton compact />
          </div>
        </div>

        <div className="shrink-0 px-3 pt-3">
          <ServerSwitcher currentId={id} current={current} guilds={guilds} />
        </div>

        <nav
          aria-label="Dashboard"
          className="flex min-h-0 flex-1 flex-col p-3 md:overflow-y-auto md:overscroll-contain md:[scrollbar-width:thin]"
        >
          <MobileSidebar>
            <SidebarModes
              guildId={id}
              mode={mode}
              twitch={twitchNav.map((group) => (
                <NavGroup key={group.label} label={group.label}>
                  {group.items.map((item) => (
                    <NavLink
                      key={item.href}
                      href={item.href}
                      label={item.label}
                      icon={item.icon}
                      active={forced(item.href)}
                    />
                  ))}
                </NavGroup>
              ))}
              discord={
                <>
                  {/* The city group (FiveM) sits above everything else. */}
                  {cityGroups.map(renderGroup)}

                  <NavGroup label="Server">
                    {serverNav.map((item) => (
                      <NavLink
                        key={item.href}
                        href={item.href}
                        label={item.label}
                        icon={item.icon}
                        active={forced(item.href)}
                      />
                    ))}
                  </NavGroup>

                  {otherGroups.map(renderGroup)}
                </>
              }
            />
          </MobileSidebar>
        </nav>

        <div className="relative hidden shrink-0 items-center justify-between gap-2 overflow-hidden border-t border-[var(--color-line-soft)] py-2 pl-4 pr-2 md:flex">
          <SidebarPond />
          <span className="relative min-w-0 truncate text-xs text-[var(--color-fg-subtle)]">
            {BRAND.community}
          </span>
          <div className="relative">
            <SignOutButton />
          </div>
        </div>
      </aside>

      <main className="min-w-0">
        <div className="px-4 py-6 sm:px-6 lg:px-10 lg:py-8">{children}</div>
      </main>
    </div>
  );
}

function NavGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-px">
      <p className="px-2.5 pb-1.5 text-xs font-medium text-[var(--color-fg-subtle)]">{label}</p>
      {children}
    </div>
  );
}

/** Two faint lily pads drifting behind the sidebar footer. Decorative. */
function SidebarPond() {
  return (
    <svg
      viewBox="0 0 120 48"
      aria-hidden
      className="pointer-events-none absolute -bottom-3 left-24 h-12 w-[120px]"
      fill="none"
    >
      <g stroke="var(--color-accent)" strokeOpacity="0.14" strokeWidth="1.25">
        <path d="M30 30 L33.7 18.6 A12 12 0 1 0 38.3 21.4 Z" />
        <path d="M74 38 L76.2 31.3 A7 7 0 1 0 78.9 33 Z" />
      </g>
    </svg>
  );
}
