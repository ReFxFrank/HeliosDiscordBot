import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { DashboardShell } from '../../../components/dashboard-shell';
import { VideoEditor } from '../../../components/editor/editor';
import { EDITOR_TABS } from '../../../components/editor/tabs';

/**
 * DEV ONLY: the video editor without a sign-in or a database: it works, but
 * keeps everything in the open tab. The same gate as /dev-preview. Option:
 * ?tab=layout (start with that tab open).
 */
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Video editor preview', robots: { index: false } };

const GUILD_ID = '100000000000000001';

export default async function EditorPreview({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (process.env.DASHBOARD_PREVIEW !== '1' || process.env.NODE_ENV === 'production') notFound();
  const query = await searchParams;
  return (
    <DashboardShell
      guildId={GUILD_ID}
      current={{ name: 'Ribbit Retreat', icon: null }}
      guilds={[{ id: GUILD_ID, name: 'Ribbit Retreat', icon: null }]}
      globallyOff={new Set()}
      editor
      mode="twitch"
      activeHref={`/servers/${GUILD_ID}/twitch/editor`}
    >
      <VideoEditor
        guildId={null}
        start={EDITOR_TABS.find((tab) => tab.id === query.tab)?.id ?? null}
      />
    </DashboardShell>
  );
}
