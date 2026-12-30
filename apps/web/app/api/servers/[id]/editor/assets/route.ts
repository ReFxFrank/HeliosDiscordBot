import { answer, editorRoute, readJson } from '../../../../../../lib/editor/server/access';
import { createAsset } from '../../../../../../lib/editor/server/store';

export const dynamic = 'force-dynamic';

/** Announces a file; its bytes follow at files/<id>. */
export const POST = editorRoute(async ({ request, guildId, userId }) =>
  answer(await createAsset(guildId, userId, await readJson(request)), 201),
);
