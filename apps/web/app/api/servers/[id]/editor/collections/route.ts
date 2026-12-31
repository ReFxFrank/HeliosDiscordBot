import { answer, editorRoute, readJson } from '../../../../../../lib/editor/server/access';
import { createCollection } from '../../../../../../lib/editor/server/store';

export const dynamic = 'force-dynamic';

/** Makes a collection: `{ id, tab, name, items }`. */
export const POST = editorRoute(async ({ request, guildId, userId }) =>
  answer(await createCollection(guildId, userId, await readJson(request)), 201),
);
