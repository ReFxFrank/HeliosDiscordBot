import { answer, editorRoute } from '../../../../../../../../lib/editor/server/access';
import { noteExported } from '../../../../../../../../lib/editor/server/store';

export const dynamic = 'force-dynamic';

/** A video was made of this project. */
export const POST = editorRoute<{ project: string }>(async ({ guildId, params }) =>
  answer(await noteExported(guildId, params.project)),
);
