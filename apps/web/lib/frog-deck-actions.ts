'use server';

import { twitchDeckActionSchema, type TwitchBonkOverlayStatus } from '@refx/shared';
import { assertCanManage, getManageableGuilds, requireSession } from './auth-guards';
import type { DeckPressResult } from './frog-deck';
import { loadDeckConfig, prismaDeckDeps, runDeckPress } from './frog-deck-press';
import { RateLimitError } from './rate-limit';

/**
 * The dashboard's Frog Deck: press a saved button, test a button that isn't
 * saved yet, and the Bonk overlay's live status for the buttons. Dashboard
 * users only (Manage Server, checked on every press); the mods' deck has its
 * own actions (viewer-deck-actions.ts).
 */

const SLOW_DOWN: DeckPressResult = {
  ok: false,
  reason: 'rate_limited',
  message: 'That’s a lot of presses. Wait a few seconds.',
};

/**
 * Signed in, Manage Server, the dashboard's mutation limit and the bot in the
 * server. Each refusal is answered with its own reason, so the deck's toast
 * says what's wrong instead of "couldn't reach the dashboard".
 */
async function canPress(guildId: string): Promise<{ userId: string } | DeckPressResult> {
  let session: Awaited<ReturnType<typeof requireSession>>;
  try {
    session = await requireSession();
  } catch {
    return {
      ok: false,
      reason: 'signin',
      message: 'You’re signed out of the dashboard. Sign in again to use the deck.',
    };
  }
  try {
    await assertCanManage(session, guildId);
  } catch (error) {
    if (error instanceof RateLimitError) return SLOW_DOWN;
    const text = error instanceof Error ? error.message : '';
    if (text.includes('bot isn’t in this server')) {
      return {
        ok: false,
        reason: 'unavailable',
        message: 'The bot isn’t in this server any more. Invite it again to use the deck.',
      };
    }
    if (text.startsWith('Forbidden')) {
      return {
        ok: false,
        reason: 'forbidden',
        message: 'You need Manage Server on this server to use the deck.',
      };
    }
    console.error('Frog Deck access check failed', { guildId, error });
    return { ok: false, reason: 'error', message: 'Something went wrong. Try again in a moment.' };
  }
  return { userId: session.user.id };
}

/**
 * Press a saved button. Only the button's id comes from the page: what it
 * does is read from the saved deck, the same as for mods. `confirm`: the
 * second tap of Go Live / End Stream.
 */
export async function deckPress(
  guildId: string,
  buttonId: string,
  options: { confirm?: boolean } = {},
): Promise<DeckPressResult> {
  const who = await canPress(guildId);
  if ('ok' in who) return who;
  const config = await loadDeckConfig(guildId);
  const button = config?.deck.buttons.find((entry) => entry.id === buttonId);
  if (!config || !button) {
    return {
      ok: false,
      reason: 'gone',
      message: 'That button isn’t saved yet. Save the deck, then press it.',
    };
  }
  return runDeckPress(
    {
      guildId,
      action: button.action,
      label: button.label,
      buttonId: button.id,
      confirm: options.confirm === true,
      config,
      who: { kind: 'dashboard', userId: who.userId },
    },
    prismaDeckDeps,
  );
}

/**
 * The editor's Test: run a button's action as it is on screen, saved or not
 * (checked with the same rules as a saved one).
 */
export async function deckTest(
  guildId: string,
  action: unknown,
  options: { confirm?: boolean } = {},
): Promise<DeckPressResult> {
  const who = await canPress(guildId);
  if ('ok' in who) return who;
  const parsed = twitchDeckActionSchema.safeParse(action);
  if (!parsed.success) {
    return {
      ok: false,
      reason: 'invalid',
      message: parsed.error.issues[0]?.message ?? 'Finish the button first.',
    };
  }
  const config = await loadDeckConfig(guildId);
  return runDeckPress(
    {
      guildId,
      action: parsed.data,
      label: 'Test',
      buttonId: null,
      confirm: options.confirm === true,
      config: config ?? {
        modelActions: { enabled: false, liveOnly: true, globalCooldown: 3, actions: [] },
      },
      who: { kind: 'dashboard', userId: who.userId },
    },
    prismaDeckDeps,
  );
}

/**
 * The overlay's live status (OBS, VTube Studio, the model's hotkeys). Polled
 * every two seconds while the deck is open, so it checks access without
 * spending the mutation limit.
 */
export async function deckStatus(
  guildId: string,
): Promise<{ status: TwitchBonkOverlayStatus | null }> {
  const session = await requireSession();
  if (!getManageableGuilds(session).some((guild) => guild.id === guildId)) return { status: null };
  return { status: await prismaDeckDeps.readStatus(guildId) };
}
