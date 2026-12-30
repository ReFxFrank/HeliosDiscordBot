import { getManageableGuilds, requireSession } from '../../auth-guards';
import { isBotInGuild } from '../../bot-presence';
import { canOpenEditor } from '../../editor-access';

/** Thrown with what to tell the person, and the status that goes with it. */
export class EditorError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly more: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

const GONE = 'That isn’t here any more.';
export const notFound = (message = GONE) => new EditorError(404, message);

/**
 * The editor's own guard, checked on every request: signed in, manages this
 * server, and one of the people the editor is for. It leaves the dashboard's
 * 60-changes-a-minute limit alone, because an upload is many requests.
 */
async function requireEditor(request: Request, guildId: string): Promise<string> {
  // The sign-in cookie isn't sent along from other sites; this is a second lock.
  const site = request.headers.get('sec-fetch-site');
  if (request.method !== 'GET' && site && site !== 'same-origin') {
    throw new EditorError(403, 'That didn’t come from the dashboard.');
  }
  const session = await requireSession().catch(() => {
    throw new EditorError(401, 'Your session ended. Sign in again.');
  });
  const manages = getManageableGuilds(session).some((guild) => guild.id === guildId);
  if (!manages || !canOpenEditor(session) || !(await isBotInGuild(guildId))) throw notFound();
  return session.user.id;
}

type Params = Record<string, string>;
export interface EditorRequest<P extends Params> {
  request: Request;
  params: P & { id: string };
  guildId: string;
  userId: string;
}

/** Wraps a route: checks who is asking, and turns an EditorError into an answer. */
export function editorRoute<P extends Params = Params>(
  handle: (context: EditorRequest<P>) => Promise<Response>,
) {
  return async (
    request: Request,
    context: { params: Promise<P & { id: string }> },
  ): Promise<Response> => {
    try {
      const params = await context.params;
      const userId = await requireEditor(request, params.id);
      return await handle({ request, params, guildId: params.id, userId });
    } catch (err) {
      if (err instanceof EditorError) {
        return Response.json(
          { error: err.message, ...err.more },
          { status: err.status, headers: { 'Cache-Control': 'no-store' } },
        );
      }
      console.error('[editor]', err instanceof Error ? err.message : 'failed');
      return Response.json(
        { error: 'Something went wrong. Try again in a moment.' },
        { status: 500, headers: { 'Cache-Control': 'no-store' } },
      );
    }
  };
}

export const answer = (body: unknown, status = 200): Response =>
  Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });

/** The biggest JSON body: a project with thousands of clips stays well under it. */
const MAX_JSON = 2 * 1024 ** 2;

export async function readBytes(request: Request, most: number): Promise<Uint8Array<ArrayBuffer>> {
  if (Number(request.headers.get('content-length') ?? 0) > most) {
    throw new EditorError(413, 'That is too much at once.');
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (request.body) {
    for await (const chunk of request.body as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.length;
      if (size > most) throw new EditorError(413, 'That is too much at once.');
      chunks.push(chunk);
    }
  }
  return new Uint8Array(Buffer.concat(chunks));
}

export async function readJson(request: Request): Promise<unknown> {
  const bytes = await readBytes(request, MAX_JSON);
  try {
    return JSON.parse(Buffer.from(bytes).toString('utf8'));
  } catch {
    throw new EditorError(400, 'That couldn’t be read.');
  }
}
