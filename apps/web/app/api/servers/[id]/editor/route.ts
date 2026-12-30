import { answer, editorRoute } from '../../../../../lib/editor/server/access';
import { library } from '../../../../../lib/editor/server/store';

export const dynamic = 'force-dynamic';

/** The projects and files of this server, and how much room is left. */
export const GET = editorRoute(async ({ guildId }) => answer(await library(guildId)));
