import { randomInt } from 'node:crypto';
import { isUniqueViolation, type PrismaClient } from '@refx/database';
import { inTime } from './minecraft-control-state';
import { LINK_CODE_SECONDS, type LinkCode, type LinkedPlayer } from './minecraft-link';

/**
 * Link codes (Redis) and links (the MinecraftLink table) for watch rewards.
 *
 * A viewer's code is two keys: the code says whose it is, and the viewer says
 * which code is theirs now. A code only counts when both agree, so a new code,
 * an unlink and a finished link each end the old one with a single write.
 *
 * Nothing here logs or returns a code that isn't the viewer's own. Every Redis
 * call gives up after a second: the web app's client waits forever while Redis
 * is down.
 */

/** No I, O, 0 or 1: they look like each other. */
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 6;
const CODE = /^[A-HJ-NP-Z2-9]{6}$/;
/** Different wrong codes per player, counted from the first, for an hour. */
export const WRONG_CODES_MAX = 10;
const WRONG_SECONDS = 60 * 60;
const REDIS_TIMEOUT_MS = 1_000;

const codeKey = (code: string) => `mc:link:code:${code}`;
const viewerKey = (guildId: string, twitchUserId: string) =>
  `mc:link:viewer:${guildId}:${twitchUserId}`;
const doneKey = (uuid: string, code: string) => `mc:link:done:${uuid}:${code}`;
const wrongKey = (uuid: string) => `mc:link:wrong:${uuid}`;

export interface LinkStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, mode: 'EX', seconds: number): Promise<unknown>;
  /** Null when the key was there already. */
  set(key: string, value: string, mode: 'EX', seconds: number, nx: 'NX'): Promise<unknown>;
  del(...keys: string[]): Promise<number>;
  sadd(key: string, member: string): Promise<number>;
  scard(key: string): Promise<number>;
  expire(key: string, seconds: number, nx: 'NX'): Promise<number>;
}

export interface LinkDeps {
  db: PrismaClient;
  store: LinkStore;
  guildId: string;
}

const redis = <T>(work: Promise<T>): Promise<T> =>
  inTime(work, REDIS_TIMEOUT_MS, () => new Error('Redis did not answer'));

function parse<T>(raw: string | null): T | null {
  if (!raw) return null;
  try {
    // Only this file writes these.
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

// ── Codes ───────────────────────────────────────────────────────────────────

interface CodeOwner {
  id: string;
  login: string;
}
interface OwnCode {
  code: string;
  until: number;
}

export function drawLinkCode(): string {
  return Array.from({ length: CODE_LENGTH }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
}

/** A new code for this viewer; any older one of theirs stops working. */
export async function makeLinkCode(
  { store, guildId }: Omit<LinkDeps, 'db'>,
  viewer: CodeOwner,
  now: number,
  draw: () => string = drawLinkCode,
): Promise<LinkCode> {
  const owner = JSON.stringify({ id: viewer.id, login: viewer.login } satisfies CodeOwner);
  for (let tries = 0; tries < 5; tries++) {
    const code = draw();
    // Never over somebody else's code, however unlikely.
    if (!(await redis(store.set(codeKey(code), owner, 'EX', LINK_CODE_SECONDS, 'NX')))) continue;
    const own: OwnCode = { code, until: now + LINK_CODE_SECONDS * 1000 };
    await redis(
      store.set(viewerKey(guildId, viewer.id), JSON.stringify(own), 'EX', LINK_CODE_SECONDS),
    );
    return { code, leftMs: LINK_CODE_SECONDS * 1000 };
  }
  throw new Error('no free link code');
}

/** The viewer's code that still works, or null. */
export async function readLinkCode(
  { store, guildId }: Omit<LinkDeps, 'db'>,
  twitchUserId: string,
  now: number,
): Promise<LinkCode | null> {
  const own = parse<OwnCode>(await redis(store.get(viewerKey(guildId, twitchUserId))));
  return own && own.until > now ? { code: own.code, leftMs: own.until - now } : null;
}

// ── Links ───────────────────────────────────────────────────────────────────

export async function readLink(
  { db, guildId }: Omit<LinkDeps, 'store'>,
  twitchUserId: string,
): Promise<LinkedPlayer | null> {
  const row = await db.minecraftLink.findUnique({
    where: { guildId_twitchUserId: { guildId, twitchUserId } },
    select: { minecraftUuid: true, minecraftName: true },
  });
  return row && { uuid: row.minecraftUuid, name: row.minecraftName };
}

export interface LinkClaim {
  /** With dashes, in small letters. The game's own login proves it. */
  uuid: string;
  name: string;
  code: string;
}
export type ClaimStatus = 'linked' | 'wrong' | 'taken';

/**
 * A player typed a code in the game. Throws when Redis or the database can't
 * say, and then nobody may be told "wrong": the game asks again.
 */
export async function claimLink(
  { db, store, guildId }: LinkDeps,
  claim: LinkClaim,
): Promise<ClaimStatus> {
  const { uuid } = claim;
  const code = claim.code.toUpperCase();
  if ((await redis(store.scard(wrongKey(uuid)))) >= WRONG_CODES_MAX) return 'wrong';

  // The same claim after it worked: its answer got lost. Never linked a second
  // time, because the viewer may have unlinked in between.
  const doneBefore = async (): Promise<ClaimStatus | null> => {
    const doneFor = await redis(store.get(doneKey(uuid, code)));
    if (!doneFor) return null;
    const link = await readLink({ db, guildId }, doneFor);
    return link?.uuid === uuid ? 'linked' : 'wrong';
  };
  const done = await doneBefore();
  if (done) return done;

  const owner = CODE.test(code) ? parse<CodeOwner>(await redis(store.get(codeKey(code)))) : null;
  const own = owner && parse<OwnCode>(await redis(store.get(viewerKey(guildId, owner.id))));
  if (!owner || own?.code !== code) {
    // An earlier run of this same claim, held up by a slow database, may have
    // finished since the look above. It notes that before it ends the code.
    const doneSince = await doneBefore();
    if (doneSince) return doneSince;
    await redis(store.sadd(wrongKey(uuid), code));
    // NX: the hour runs from the first wrong one.
    await redis(store.expire(wrongKey(uuid), WRONG_SECONDS, 'NX'));
    return 'wrong';
  }

  try {
    await db.minecraftLink.create({
      data: {
        guildId,
        twitchUserId: owner.id,
        twitchLogin: owner.login,
        minecraftUuid: uuid,
        minecraftName: claim.name,
      },
    });
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    const rows = await db.minecraftLink.findMany({
      where: { guildId, OR: [{ twitchUserId: owner.id }, { minecraftUuid: uuid }] },
      select: { twitchUserId: true, minecraftUuid: true },
    });
    // Gone again in the meantime: the next try finds out.
    if (rows.length === 0) throw new Error('the link changed while it was read', { cause: error });
    const same = rows.some((row) => row.twitchUserId === owner.id && row.minecraftUuid === uuid);
    // The code stays good, so after an unlink the same one still works.
    if (!same) return 'taken';
  }

  // Linked, whatever happens to these. Until they're written the code still
  // fits, and claiming it again finds the row above.
  try {
    await redis(store.set(doneKey(uuid, code), owner.id, 'EX', LINK_CODE_SECONDS));
    await redis(store.del(viewerKey(guildId, owner.id), codeKey(code)));
  } catch {
    // See above.
  }
  return 'linked';
}

/**
 * The viewer's own link, gone. Their code goes first and must, or a repeated
 * claim could link them again.
 */
export async function unlinkViewer(
  { db, store, guildId }: LinkDeps,
  twitchUserId: string,
): Promise<void> {
  await dropLinkCode({ store, guildId }, twitchUserId);
  await db.minecraftLink.deleteMany({ where: { guildId, twitchUserId } });
}

export async function dropLinkCode(
  { store, guildId }: Omit<LinkDeps, 'db'>,
  twitchUserId: string,
): Promise<void> {
  await redis(store.del(viewerKey(guildId, twitchUserId)));
}
