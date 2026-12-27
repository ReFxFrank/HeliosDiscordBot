'use server';

import { randomInt, randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { frogHoldings, frogOwnersByLogin, frogStore, prisma } from '@refx/database';
import {
  FROGS,
  clearFrogEvents,
  editFrogs,
  frogById,
  frogRedisCall,
  frogTotal,
  pushFrogEvent,
  readFrogProgress,
  twitchFrogBoxSchema,
  type FrogHolding,
  type FrogOverlaySettings,
  type FrogViewer,
} from '@refx/shared';
import { assertCanManage, requireSession } from './auth-guards';
import { writeAuditLog } from './audit';
import type { ActionResult } from './config-core';
import { getRedis } from './redis';
import { twitchAppGet } from './twitch-avatars';
import { frogEditText, frogHeldText, frogLabel, type FrogViewerMatch } from './twitch-frogs';

/**
 * The Frogs page's buttons: send a test box to the overlay in OBS, clear the
 * screen, look a viewer up, and give or remove a frog. Every action checks
 * the session and that the user can manage the server. (The settings are
 * saved like every other section, with saveTwitchSection.)
 */

const page = (guildId: string) => `/servers/${guildId}/twitch/frogs`;

async function guard(guildId: string): Promise<string> {
  const session = await requireSession();
  await assertCanManage(session, guildId);
  return session.user.id;
}

// ── On stream ───────────────────────────────────────────────────────────────

export interface FrogTestResult extends ActionResult {
  /** The frog in the box, "Stargazer #18". */
  frog?: string;
  /** Sent, but something the streamer should know (e.g. the overlay isn't open). */
  note?: string;
}

/** One test per channel this often, so a held-down button can't fill the overlay's line. */
const TEST_GAP_MS = 1_500;
const testThrottleKey = (guildId: string) => `twitchfrogs:test:${guildId}`;
const TEST_VIEWERS = ['LilyPadLuna', 'TadpoleTim', 'MossyToes', 'PondPal'] as const;

const testSchema = z.object({
  /** Null: any frog. */
  frogId: z.number().int().positive().nullable(),
  settings: twitchFrogBoxSchema.removeDefault().pick({ volume: true, position: true, size: true }),
});

/**
 * "Send test box": a made-up viewer opens a box on the overlay, with the
 * volume, place and size as they are on the page, saved or not. Never in the
 * database or in chat, and it works while the frog box is off, so OBS can be
 * set up first.
 */
export async function frogBoxTest(
  guildId: string,
  input: { frogId: number | null; settings: FrogOverlaySettings },
): Promise<FrogTestResult> {
  await guard(guildId);
  const parsed = testSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: 'Check the volume and the size first: one of them is out of range.',
    };
  }
  const { frogId, settings } = parsed.data;
  const pool = FROGS.filter((frog) => !frog.retired);
  const frog = frogId === null ? pool[randomInt(pool.length)] : frogById(frogId);
  if (!frog) return { ok: false, error: 'There’s no such frog.' };

  const redis = getRedis();
  try {
    const free = await frogRedisCall(
      redis.set(testThrottleKey(guildId), '1', 'PX', TEST_GAP_MS, 'NX'),
    );
    if (free !== 'OK') return { ok: false, error: 'One test at a time. Try again in a moment.' };
    const total = frogTotal([frog.id]);
    await pushFrogEvent(redis, guildId, {
      type: 'box',
      id: `test-${randomUUID()}`,
      source: 'test',
      viewer: TEST_VIEWERS[randomInt(TEST_VIEWERS.length)] ?? TEST_VIEWERS[0],
      frog: { id: frog.id, name: frog.name, rarity: frog.rarity },
      isNew: true,
      copies: 1,
      shinies: 0,
      merged: false,
      owned: Math.min(12, total),
      total,
      settings,
    });
  } catch {
    return { ok: false, error: 'Couldn’t send the test. Try again in a moment.' };
  }
  const open = await readFrogProgress(redis, guildId).then(
    (progress) => progress.open,
    // It was sent; only this check didn't work.
    () => true,
  );
  return {
    ok: true,
    frog: frogLabel(frog),
    ...(open
      ? {}
      : { note: 'Sent, but the frog box overlay isn’t open in OBS, so nothing will show.' }),
  };
}

export interface FrogClearResult extends ActionResult {
  /** False when nothing had played for a while, so there was nothing to clear. */
  cleared?: boolean;
}

/** "Clear screen": what's playing and everything waiting goes. Nobody loses a frog. */
export async function frogBoxClear(guildId: string): Promise<FrogClearResult> {
  const userId = await guard(guildId);
  let upTo: number | null;
  try {
    upTo = await clearFrogEvents(getRedis(), guildId);
  } catch {
    return { ok: false, error: 'Couldn’t reach the overlay. Try again in a moment.' };
  }
  if (upTo === null) return { ok: true, cleared: false };
  await prisma.twitchModLog
    .create({
      data: {
        guildId,
        kind: 'frog',
        action: 'clear',
        detail: 'Cleared the frog box overlay',
        actor: `dashboard:${userId}`,
      },
    })
    .catch((err: unknown) => console.error('Frog clear mod log write failed', { guildId, err }));
  return { ok: true, cleared: true };
}

// ── Give and remove ─────────────────────────────────────────────────────────

const TWITCH_LOGIN = /^[a-z0-9_]{1,25}$/;
/** How many viewers a lookup lists. */
const MATCHES_SHOWN = 8;

interface TwitchUser {
  id?: string;
  login?: string;
  display_name?: string;
}

/** A Twitch account by login or id: null when there's none, undefined when Twitch didn't answer. */
async function twitchUser(
  by: { login: string } | { id: string },
): Promise<FrogViewer | null | undefined> {
  const answer = await twitchAppGet<{ data?: TwitchUser[] }>('/users', { ...by }).catch(() => null);
  if (!Array.isArray(answer?.data)) return undefined;
  const user = answer.data[0];
  if (!user?.id || !user.login) return null;
  return { userId: user.id, login: user.login, displayName: user.display_name || user.login };
}

export interface FrogViewerSearch extends ActionResult {
  viewers?: FrogViewerMatch[];
  /** What Twitch said about this exact name. */
  twitch?: 'found' | 'none' | 'no-answer';
}

const searchSchema = z
  .string()
  .max(60)
  .transform((text) => text.trim().replace(/^@/, '').toLowerCase())
  .pipe(z.string().regex(TWITCH_LOGIN));

/**
 * Find a viewer to give a frog to or take one from: who has this name on
 * Twitch now, then viewers the bot knows (part of a name is enough) and frog
 * owners who used it before. Names get reused, so the page goes on with the
 * Twitch id picked here, never with the name.
 */
export async function findFrogViewers(guildId: string, query: string): Promise<FrogViewerSearch> {
  await guard(guildId);
  const parsed = searchSchema.safeParse(query);
  if (!parsed.success) {
    return { ok: false, error: 'Type a Twitch name: letters, numbers and _ only.' };
  }
  const name = parsed.data;
  try {
    const known = { userId: true, login: true, displayName: true } as const;
    const [now, exact, similar, owners] = await Promise.all([
      twitchUser({ login: name }),
      prisma.twitchViewer.findMany({ where: { guildId, login: name }, select: known, take: 5 }),
      prisma.twitchViewer.findMany({
        where: { guildId, login: { contains: name, mode: 'insensitive' } },
        orderBy: { lastSeen: 'desc' },
        select: known,
        take: MATCHES_SHOWN,
      }),
      frogOwnersByLogin(guildId, name),
    ]);
    const used = new Set([...exact, ...owners].map((viewer) => viewer.userId));
    const matches = new Map<string, FrogViewer>();
    for (const viewer of [...(now ? [now] : []), ...exact, ...owners, ...similar]) {
      if (!matches.has(viewer.userId)) matches.set(viewer.userId, viewer);
    }
    const noteFor = (viewer: FrogViewer): FrogViewerMatch['note'] => {
      if (viewer.userId === now?.userId || !used.has(viewer.userId)) return null;
      // They go by another name now, or somebody else took this one.
      if (now || viewer.login !== name) return 'old-name';
      return now === null ? 'gone' : null;
    };
    const viewers = await Promise.all(
      [...matches.values()]
        .slice(0, MATCHES_SHOWN)
        .map(async (viewer): Promise<FrogViewerMatch> => ({
          userId: viewer.userId,
          login: viewer.login,
          displayName: viewer.displayName || viewer.login,
          note: noteFor(viewer),
          held: await frogHoldings(guildId, viewer.userId),
        })),
    );
    return {
      ok: true,
      viewers,
      twitch: now ? 'found' : now === null ? 'none' : 'no-answer',
    };
  } catch (err) {
    console.error('Frog viewer lookup failed', { guildId, err });
    return { ok: false, error: 'Couldn’t look that name up. Try again in a moment.' };
  }
}

/** What a viewer has right now: it may have changed since they were looked up. */
export async function frogViewerHeld(
  guildId: string,
  userId: string,
): Promise<ActionResult & { held?: FrogHolding[] }> {
  await guard(guildId);
  if (typeof userId !== 'string' || !/^\d{1,20}$/.test(userId)) return { ok: false };
  try {
    return { ok: true, held: await frogHoldings(guildId, userId) };
  } catch (err) {
    console.error('Frog holdings read failed', { guildId, userId, err });
    return { ok: false };
  }
}

/** Their names as of now, by id: from Twitch, or as the bot last saw them. */
async function viewerById(
  guildId: string,
  userId: string,
): Promise<{ viewer: FrogViewer } | { error: string }> {
  const now = await twitchUser({ id: userId });
  if (now?.userId === userId) return { viewer: now };
  const names = { login: true, displayName: true } as const;
  const known =
    (await prisma.twitchViewer.findUnique({
      where: { guildId_userId: { guildId, userId } },
      select: names,
    })) ??
    (await prisma.twitchFrogChange.findFirst({
      where: { guildId, userId },
      orderBy: { createdAt: 'desc' },
      select: names,
    }));
  if (known) return { viewer: { userId, ...known, displayName: known.displayName || known.login } };
  return {
    error:
      now === undefined
        ? 'Twitch didn’t answer, so nothing changed. Try again in a moment.'
        : 'That viewer isn’t on Twitch any more, so nothing changed.',
  };
}

const editSchema = z.object({
  kind: z.enum(['give', 'remove']),
  userId: z.string().regex(/^\d{1,20}$/),
  frogId: z.number().int().positive(),
  requestId: z.string().regex(/^[A-Za-z0-9-]{8,64}$/),
});
export type FrogEditInput = z.input<typeof editSchema>;

export interface FrogEditAnswer extends ActionResult {
  /** What changed, exactly. */
  message?: string;
  /** What they have of that frog now. */
  held?: { copies: number; shinies: number };
  /** The form's id was used for something else: it needs a new one. */
  newRequest?: boolean;
}

/**
 * Give a viewer one copy of a frog, or take one away. `requestId` is made by
 * the form and kept until this answers, so a second click changes nothing.
 */
export async function editViewerFrogs(
  guildId: string,
  input: FrogEditInput,
): Promise<FrogEditAnswer> {
  const managerId = await guard(guildId);
  const parsed = editSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Pick a viewer and a frog first.' };
  const { kind, userId, frogId, requestId } = parsed.data;

  let viewer: FrogViewer;
  try {
    const found = await viewerById(guildId, userId);
    if ('error' in found) return { ok: false, error: found.error };
    viewer = found.viewer;
  } catch (err) {
    console.error('Frog edit viewer check failed', { guildId, userId, err });
    return { ok: false, error: 'That didn’t work. Nothing changed. Try again in a moment.' };
  }

  const by = `dashboard:${managerId}`;
  const result = await editFrogs(frogStore(), {
    guildId,
    kind,
    viewer,
    frogId,
    by,
    requestKey: `dash:${requestId}`,
  });
  if (!result.ok) {
    if (result.reason === 'failed' || result.reason === 'unsure') {
      console.error('Frog edit failed', {
        guildId,
        kind,
        reason: result.reason,
        err: result.error,
      });
    }
    switch (result.reason) {
      case 'unknown_frog':
        return { ok: false, error: 'There’s no such frog. Nothing changed.' };
      case 'not_owned':
        return {
          ok: false,
          error: `${viewer.displayName} doesn’t have that frog. Nothing changed.`,
          held: { copies: 0, shinies: 0 },
        };
      case 'key_used':
        return {
          ok: false,
          error: 'Nothing changed: this form was already used for something else. Press it again.',
          newRequest: true,
        };
      case 'failed':
        return { ok: false, error: 'That didn’t work. Nothing changed. Try again in a moment.' };
      case 'unsure':
        return {
          ok: false,
          error:
            'I couldn’t confirm that, so it may have been saved. Press the same button again to check: it can’t count twice.',
        };
    }
  }

  const { change, repeat } = result;
  const after = { copies: change.copies, shinies: change.shinies };
  // The row's id comes from the change, so it is logged once, and still logged
  // when the first answer got lost and this is the repeat that found out.
  const fresh = await prisma.twitchModLog
    .createMany({
      data: [
        {
          id: `frog-${change.id}`,
          guildId,
          kind: 'frog',
          action: kind,
          detail: `${kind === 'give' ? 'Gave' : 'Removed'} ${frogLabel(change.frog)}. Now: ${frogHeldText(after)}`,
          userLogin: change.viewer.login,
          userId,
          actor: by,
          data: { frogId, changeId: change.id },
        },
      ],
      skipDuplicates: true,
    })
    .then(
      ({ count }) => count > 0,
      (err: unknown) => {
        console.error('Frog mod log write failed', { guildId, changeId: change.id, err });
        return !repeat;
      },
    );
  if (fresh) {
    await writeAuditLog({
      guildId,
      userId: managerId,
      action: `twitch.frogs.${kind}`,
      module: 'TWITCH_CHAT',
      after: {
        changeId: change.id,
        userId,
        login: change.viewer.login,
        frogId,
        frog: change.frog.name,
        ...after,
      },
    }).catch((err: unknown) =>
      console.error('Frog audit log write failed', { guildId, changeId: change.id, err }),
    );
  }
  revalidatePath(page(guildId));
  // A repeat tells what it was like back then: read what they have today.
  const held = repeat
    ? await frogHoldings(guildId, userId).then(
        (all) => all.find((entry) => entry.frogId === frogId) ?? { copies: 0, shinies: 0 },
        () => after,
      )
    : after;
  return {
    ok: true,
    message: frogEditText(change, repeat),
    held: { copies: held.copies, shinies: held.shinies },
  };
}
