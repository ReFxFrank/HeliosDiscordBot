import { loadTwitchPage } from '../../../../../lib/twitch-page';
import { homepageChannel, siteOrigin } from '../../../../../lib/homepage-env';
import { HomepageEditor } from '../../../../../components/twitch/homepage-editor';
import { PageHeader } from '../../../../../components/twitch/ui';

export const dynamic = 'force-dynamic';

export default async function TwitchHomepagePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { config, enabled } = await loadTwitchPage(id);
  const channel = homepageChannel();
  const origin = siteOrigin();
  // Shown at "/" only on the instance whose HOMEPAGE_CHANNEL is this server's channel.
  const status =
    !channel || !config.channel || channel !== config.channel
      ? ('elsewhere' as const)
      : enabled
        ? ('live' as const)
        : ('twitch-off' as const);
  return (
    <div className="flex flex-col gap-5">
      <PageHeader title="Homepage">
        Your public website: the welcome, schedule, socials, Discord and rules visitors see. No
        sign-in needed to view it.
      </PageHeader>
      <HomepageEditor
        guildId={id}
        config={config}
        status={status}
        url={origin ? `${origin}/` : '/'}
      />
    </div>
  );
}
