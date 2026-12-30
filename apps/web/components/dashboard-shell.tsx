import type { ReactNode } from 'react';
import { BRAND } from '@refx/shared';
import type { DashStatus } from '../lib/dash-status';
import { homeGuildId } from '../lib/dashboard-paths';
import type { ManageableGuild } from '../lib/discord';
import { SignOutButton } from './auth-buttons';
import { PageTabs } from './dash/page-tabs';
import { Sidebar } from './dash/sidebar';
import { DashStatusProvider } from './dash/status';
import { Topbar } from './dash/topbar';
import { nightFonts } from './pond/night-fonts';
import { Pond, SkipLink } from './pond/pond';
import { LeaveGuard } from './ui/unsaved';
import './dash/dash.css';

/**
 * The guild dashboard frame: the pond after dark, with the sidebar beside the
 * page and the top bar over it. Presentation only; the guild layout does the
 * access checks and data loading and hands the results in (the dev preview
 * passes mock data).
 */
export function DashboardShell({
  guildId,
  current,
  guilds,
  globallyOff,
  editor,
  user,
  mode,
  activeHref,
  status,
  children,
}: {
  guildId: string;
  current: { name: string; icon: string | null };
  /** Guilds the switcher may offer (the user manages them and the bot is in them). */
  guilds: ManageableGuild[];
  /** Modules the owner has globally disabled; hidden from the nav entirely. */
  globallyOff: ReadonlySet<string>;
  /** The video editor is for whoever is signed in. */
  editor?: boolean;
  /** Who is signed in. */
  user?: { name: string; image: string | null };
  /** Force a sidebar side instead of reading it from the path (dev preview). */
  mode?: 'discord' | 'twitch';
  /** Force which page is open instead of matching the path (dev preview). */
  activeHref?: string;
  /** Show this instead of asking the server how the stream is doing (dev preview). */
  status?: DashStatus;
  children: ReactNode;
}) {
  const off = [...globallyOff];
  const preview = mode && { mode, path: activeHref?.replace(/^\/(servers\/[^/]+|dashboard)/, '') };
  return (
    <DashStatusProvider guildId={guildId} fixed={status}>
      <Pond className={`night n-app ${nightFonts}`}>
        <SkipLink />
        <Sidebar
          guildId={guildId}
          brand={BRAND.name}
          current={current}
          guilds={guilds}
          off={off}
          editor={editor}
          preview={preview}
          user={user}
          signOut={<SignOutButton compact />}
        />
        <div className="n-main">
          <Topbar
            guildId={guildId}
            off={off}
            editor={editor}
            site={homeGuildId() === guildId ? '/' : null}
            preview={preview}
          />
          <main className="n-page n-old">
            <PageTabs guildId={guildId} preview={preview} />
            {children}
          </main>
        </div>
        <LeaveGuard />
      </Pond>
    </DashStatusProvider>
  );
}
