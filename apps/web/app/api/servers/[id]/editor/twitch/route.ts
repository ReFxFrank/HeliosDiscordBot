import { z } from 'zod';
import { answer, editorRoute, readJson } from '../../../../../../lib/editor/server/access';
import { setEditorTwitch } from '../../../../../../lib/editor/server/settings';
import { parse } from '../../../../../../lib/editor/server/store';
import { twitchState } from '../../../../../../lib/editor/server/twitch';

export const dynamic = 'force-dynamic';

export const GET = editorRoute(async ({ guildId }) => answer(await twitchState(guildId)));

const schema = z.object({ on: z.boolean() }).strict();

/** `{ on }`: use the channel's Twitch connection in the editor, or don't. */
export const PUT = editorRoute(async ({ request, guildId }) => {
  await setEditorTwitch(guildId, parse(schema, await readJson(request)).on);
  return answer(await twitchState(guildId));
});
