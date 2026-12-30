import { answer, editorRoute, readJson } from '../../../../../../lib/editor/server/access';
import { createProject } from '../../../../../../lib/editor/server/store';

export const dynamic = 'force-dynamic';

export const POST = editorRoute(async ({ request, guildId, userId }) =>
  answer(await createProject(guildId, userId, await readJson(request)), 201),
);
