import { answer, editorRoute, readJson } from '../../../../../../../lib/editor/server/access';
import { deleteCollection, saveCollection } from '../../../../../../../lib/editor/server/store';

export const dynamic = 'force-dynamic';

/** `{ name, items }`: what it is called and what is in it from now on. */
export const PUT = editorRoute<{ collection: string }>(async ({ request, guildId, params }) =>
  answer(await saveCollection(guildId, params.collection, await readJson(request))),
);

/** Only the collection: what is in it stays. */
export const DELETE = editorRoute<{ collection: string }>(async ({ guildId, params }) => {
  await deleteCollection(guildId, params.collection);
  return answer({ ok: true });
});
