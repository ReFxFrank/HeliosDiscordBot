import { answer, editorRoute, EditorError } from '../../../../../../../lib/editor/server/access';
import { serveFile } from '../../../../../../../lib/editor/server/disk';
import { fileOf, receive } from '../../../../../../../lib/editor/server/store';

export const dynamic = 'force-dynamic';

export const GET = editorRoute<{ file: string }>(async ({ request, guildId, params }) => {
  const file = await fileOf(guildId, params.file);
  if (file.received < file.size || !file.contentType) {
    throw new EditorError(409, 'That file isn’t all here yet.', {
      received: Number(file.received),
    });
  }
  return serveFile(request, {
    id: file.id,
    size: Number(file.size),
    contentType: file.contentType,
  });
});

/**
 * The next stretch of the file as the plain body: `?size=` bytes from byte
 * `?at=` on. In the address, because a proxy may leave out content-length.
 */
export const PUT = editorRoute<{ file: string }>(async ({ request, guildId, params }) => {
  const query = new URL(request.url).searchParams;
  const at = Number(query.get('at') ?? NaN);
  const size = Number(query.get('size') ?? NaN);
  if (!Number.isSafeInteger(at) || at < 0) throw new EditorError(400, 'That couldn’t be read.');
  return answer(await receive(guildId, params.file, at, size, request));
});
