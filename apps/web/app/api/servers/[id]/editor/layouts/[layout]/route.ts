import { answer, editorRoute, readJson } from '../../../../../../../lib/editor/server/access';
import {
  deleteLayout,
  saveLayout,
  setMainLayout,
} from '../../../../../../../lib/editor/server/store';

export const dynamic = 'force-dynamic';

/** `{ name, shape, layout }`: makes it, or changes the one with this id. */
export const PUT = editorRoute<{ layout: string }>(async ({ request, guildId, userId, params }) =>
  answer(await saveLayout(guildId, userId, params.layout, await readJson(request))),
);

/** `{ main }`: whether new projects start with it. */
export const PATCH = editorRoute<{ layout: string }>(async ({ request, guildId, params }) =>
  answer(await setMainLayout(guildId, params.layout, await readJson(request))),
);

/** Projects that use it keep it. */
export const DELETE = editorRoute<{ layout: string }>(async ({ guildId, params }) => {
  await deleteLayout(guildId, params.layout);
  return answer({ ok: true });
});
