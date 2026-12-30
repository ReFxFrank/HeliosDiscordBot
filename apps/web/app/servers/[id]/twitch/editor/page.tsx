import { notFound } from 'next/navigation';
import { VideoEditor } from '../../../../../components/editor/editor';
import { guardGuildAccess } from '../../../../../lib/auth-guards';
import { canOpenEditor } from '../../../../../lib/editor-access';

export const dynamic = 'force-dynamic';

export default async function VideoEditorPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { session } = await guardGuildAccess(id);
  if (!canOpenEditor(session)) notFound();
  return <VideoEditor guildId={id} />;
}
