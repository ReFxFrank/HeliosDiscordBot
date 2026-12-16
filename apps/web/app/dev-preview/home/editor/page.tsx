import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { twitchChatConfigSchema } from '@refx/shared';
import { DashboardShell } from '../../../../components/dashboard-shell';
import { HomepageEditor } from '../../../../components/twitch/homepage-editor';
import { PageHeader } from '../../../../components/twitch/ui';

/**
 * DEV ONLY: the dashboard's Twitch → Homepage editor with default settings,
 * for checking its look without sign-in or a database (saving fails here).
 * Same gate as /dev-preview.
 */
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Homepage editor preview' };

const GUILD_ID = '100000000000000001';

export default function HomepageEditorPreview() {
  if (process.env.DASHBOARD_PREVIEW !== '1' || process.env.NODE_ENV === 'production') notFound();
  const config = twitchChatConfigSchema.parse({ channel: 'thesleepyfroggo' });
  return (
    <DashboardShell
      guildId={GUILD_ID}
      current={{ name: 'Ribbit Retreat', icon: null }}
      guilds={[{ id: GUILD_ID, name: 'Ribbit Retreat', icon: null }]}
      globallyOff={new Set()}
      mode="twitch"
      activeHref={`/servers/${GUILD_ID}/twitch/homepage`}
    >
      <div className="flex flex-col gap-5">
        <PageHeader title="Homepage">
          Your public website: the welcome, schedule, socials, Discord and rules visitors see. No
          sign-in needed to view it.
        </PageHeader>
        <HomepageEditor guildId={GUILD_ID} config={config} status="live" url="http://localhost:3117/" />
      </div>
    </DashboardShell>
  );
}
