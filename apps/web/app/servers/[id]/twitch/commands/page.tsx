import { publicPagePath } from '@refx/shared';
import { linkHome } from '../../../../../lib/public-pages';
import { loadTwitchPage } from '../../../../../lib/twitch-page';
import { CommandsEditor } from '../../../../../components/twitch/commands-editor';
import { PageHeader } from '../../../../../components/ui/page-header';
import { buttonClass } from '../../../../../components/ui/button';

export const dynamic = 'force-dynamic';

export default async function TwitchCommandsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { config } = await loadTwitchPage(id);
  // The homepage channel's server links to its short /commands.
  const publicHref = publicPagePath('commands', id, config.channel ?? '', await linkHome(id));
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Commands"
        description="Your own !commands. Pick one to change what it says and who can use it."
        actions={
          <a
            href={publicHref}
            target="_blank"
            rel="noreferrer"
            className={buttonClass('secondary')}
          >
            Public command list ↗<span className="sr"> (opens in a new tab)</span>
          </a>
        }
      />
      <CommandsEditor guildId={id} config={config} />
    </div>
  );
}
