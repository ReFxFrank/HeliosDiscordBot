import { answer, editorRoute } from '../../../../../../../../lib/editor/server/access';
import {
  dropImport,
  getImport,
  retryImport,
} from '../../../../../../../../lib/editor/server/imports';

export const dynamic = 'force-dynamic';

export const GET = editorRoute<{ import: string }>(async ({ guildId, params }) =>
  answer(await getImport(guildId, params.import)),
);

/** Tries again. */
export const POST = editorRoute<{ import: string }>(async ({ guildId, params }) =>
  answer(await retryImport(guildId, params.import)),
);

/** `there`: the import, when it was in already. */
export const DELETE = editorRoute<{ import: string }>(async ({ guildId, params }) =>
  answer({ there: await dropImport(guildId, params.import) }),
);
