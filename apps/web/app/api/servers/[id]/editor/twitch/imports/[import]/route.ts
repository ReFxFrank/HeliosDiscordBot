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

/** Tries again, without making another clip. */
export const POST = editorRoute<{ import: string }>(async ({ guildId, params }) =>
  answer(await retryImport(guildId, params.import)),
);

export const DELETE = editorRoute<{ import: string }>(async ({ guildId, params }) => {
  await dropImport(guildId, params.import);
  return answer({ ok: true });
});
