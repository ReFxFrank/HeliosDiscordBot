import { notFound } from 'next/navigation';
import { VideoEditor } from '../../../../../components/editor/editor';
import { guardGuildAccess } from '../../../../../lib/auth-guards';
import { canOpenEditor } from '../../../../../lib/editor-access';

export const dynamic = 'force-dynamic';

/** How connecting Twitch went (app/api/twitch/callback). */
const NEWS: Record<string, string> = {
  connected: 'Twitch is connected.',
  cancelled: 'The Twitch sign-in was cancelled.',
  expired: 'That Twitch sign-in took too long or was opened twice. Try again.',
  forbidden: 'You need Manage Server on this server to connect Twitch.',
  'wrong-account':
    'That isn’t the channel this dashboard is for. Sign in to Twitch as the streamer and try again.',
  'missing-scopes': 'Some permissions weren’t granted. Connect again and approve everything.',
  'not-configured': 'This bot has no Twitch app set up on the server.',
  taken: 'That Twitch channel belongs to another server on this bot.',
  failed: 'Twitch didn’t accept the sign-in. Try again.',
};

export default async function VideoEditorPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ twitch?: string | string[] }>;
}) {
  const { id } = await params;
  const { session } = await guardGuildAccess(id);
  if (!canOpenEditor(session)) notFound();
  const { twitch } = await searchParams;
  const result = typeof twitch === 'string' ? twitch.replace(/^broadcaster-/, '') : null;
  const text = result && Object.hasOwn(NEWS, result) ? NEWS[result] : null;
  return (
    <VideoEditor
      guildId={id}
      start={text ? 'videos' : null}
      news={text ? { ok: result === 'connected', text } : null}
    />
  );
}
