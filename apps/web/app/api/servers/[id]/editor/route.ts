import { answer, editorRoute } from '../../../../../lib/editor/server/access';
import { openImports } from '../../../../../lib/editor/server/imports';
import { library } from '../../../../../lib/editor/server/store';

export const dynamic = 'force-dynamic';

/** The projects and files of this server, and how much room is left. */
export const GET = editorRoute(async ({ guildId }) => {
  const [all, imports] = await Promise.all([library(guildId), openImports(guildId)]);
  return answer({ ...all, imports });
});
