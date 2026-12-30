import { answer, editorRoute, readJson } from '../../../../../../../lib/editor/server/access';
import {
  deleteProject,
  getProject,
  saveProject,
} from '../../../../../../../lib/editor/server/store';

export const dynamic = 'force-dynamic';

export const GET = editorRoute<{ project: string }>(async ({ guildId, params }) =>
  answer(await getProject(guildId, params.project)),
);

/** Autosave: `{ rev, name?, doc? }`. A 409 carries the newer project. */
export const PUT = editorRoute<{ project: string }>(async ({ request, guildId, params }) =>
  answer(await saveProject(guildId, params.project, await readJson(request))),
);

export const DELETE = editorRoute<{ project: string }>(async ({ guildId, params }) => {
  await deleteProject(guildId, params.project);
  return answer({ ok: true });
});
