import { answer, editorRoute, readBytes } from '../../../../../../../../lib/editor/server/access';
import { getPicture, setPicture } from '../../../../../../../../lib/editor/server/store';

export const dynamic = 'force-dynamic';

const MOST_BYTES = 128 * 1024;

/** The small picture in the list of projects. A new one gets a new address. */
export const GET = editorRoute<{ project: string }>(
  async ({ guildId, params }) =>
    new Response(await getPicture(guildId, params.project), {
      headers: {
        'Content-Type': 'image/jpeg',
        'Cache-Control': 'private, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
        'Cross-Origin-Resource-Policy': 'same-origin',
      },
    }),
);

export const PUT = editorRoute<{ project: string }>(async ({ request, guildId, params }) =>
  answer(await setPicture(guildId, params.project, await readBytes(request, MOST_BYTES))),
);
