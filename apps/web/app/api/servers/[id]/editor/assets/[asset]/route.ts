import { answer, editorRoute, readJson } from '../../../../../../../lib/editor/server/access';
import { addPart, changeAsset, deleteAsset } from '../../../../../../../lib/editor/server/store';

export const dynamic = 'force-dynamic';

/** Announces a piece of a recording that is too big to save whole. */
export const POST = editorRoute<{ asset: string }>(async ({ request, guildId, params }) =>
  answer(await addPart(guildId, params.asset, await readJson(request)), 201),
);

/** `{ name }`, or `{ vod }`: the past stream this file is the recording of. */
export const PUT = editorRoute<{ asset: string }>(async ({ request, guildId, params }) =>
  answer(await changeAsset(guildId, params.asset, await readJson(request))),
);

/** `?sure=1` deletes it even when projects use it; without, a 409 names them. */
export const DELETE = editorRoute<{ asset: string }>(async ({ request, guildId, params }) => {
  const sure = new URL(request.url).searchParams.get('sure') === '1';
  await deleteAsset(guildId, params.asset, sure);
  return answer({ ok: true });
});
