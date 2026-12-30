import { answer, editorRoute, readJson } from '../../../../../../../lib/editor/server/access';
import { startImport } from '../../../../../../../lib/editor/server/imports';

export const dynamic = 'force-dynamic';

/** Brings in a part of a past stream. This makes a public clip on the channel. */
export const POST = editorRoute(async ({ request, guildId, userId }) =>
  answer(await startImport(guildId, userId, await readJson(request)), 201),
);
