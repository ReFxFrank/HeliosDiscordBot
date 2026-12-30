import { answer, editorRoute } from '../../../../../../../lib/editor/server/access';
import { listVods } from '../../../../../../../lib/editor/server/twitch';

export const dynamic = 'force-dynamic';

/** The channel's past streams, newest first; `?after=` goes on from `next`. */
export const GET = editorRoute(async ({ request, guildId }) =>
  answer(await listVods(guildId, new URL(request.url).searchParams.get('after'))),
);
